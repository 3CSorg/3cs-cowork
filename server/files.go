package main

import (
	"context"
	"errors"
	"io"
	"mime"
	"net/http"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
)

const (
	maxFile         = 10 << 20 // bytes
	maxFilesPerPost = 10
	maxProjectFiles = 100000
	maxUploadBytes  = 5 << 30
)

// Other types are only ever downloaded: SVG and HTML can carry scripts.
var shownTypes = []string{"image/png", "image/jpeg", "image/gif", "image/webp"}

// Each upload holds its file in memory too. A slow phone can take a while to send one, so the others wait longer.
var (
	uploadSlots = make(chan struct{}, 24)
	uploadWait  = 90 * time.Second
)

// upload keeps a file until its sender posts the message it goes with.
func (s *Server) upload(w http.ResponseWriter, r *http.Request) error {
	h, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	allowed := func(t *tx) (Member, error) {
		me, err := enter(t)
		if err == nil {
			_, err = t.room(me, pathNumber(r, "id"))
		}
		return me, err
	}
	// Check before reading the file, and again after, as reading can take a while.
	if _, err := ask(h, allowed); err != nil {
		return err
	}
	if newLine.MatchString(r.URL.Query().Get("name")) {
		return fail("bad_request", 400)
	}
	// Reserve a slot before reading the file and keep it until the file is stored.
	free, err := uploadSlot(r.Context())
	if err != nil {
		return err
	}
	defer free()
	body, err := readUpload(w, r)
	if err != nil {
		return err
	}
	file := File{Name: fileName(r.URL.Query().Get("name")), Kind: http.DetectContentType(body), Size: int64(len(body))}
	if !slices.Contains(shownTypes, file.Kind) {
		file.Kind = "application/octet-stream"
	}
	file, err = ask(h, func(t *tx) (File, error) {
		me, err := allowed(t)
		if err != nil {
			return file, err
		}
		return t.keepFile(me, pathNumber(r, "id"), file, body)
	})
	if err == nil {
		reply(w, file, nil)
	}
	return err
}

func uploadSlot(ctx context.Context) (free func(), err error) {
	select {
	case uploadSlots <- struct{}{}:
		return func() { <-uploadSlots }, nil
	case <-ctx.Done():
	case <-time.After(uploadWait):
	}
	return nil, fail("busy", 503)
}

func readUpload(w http.ResponseWriter, r *http.Request) ([]byte, error) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxFile))
	if tooBig := new(http.MaxBytesError); errors.As(err, &tooBig) {
		return nil, fail("file_too_big", 413)
	}
	if err != nil {
		return nil, fail("bad_request", 400)
	}
	if len(body) == 0 {
		return nil, fail("empty", 400, "The file is empty.")
	}
	return body, nil
}

// keepFile stores a file its owner has not sent yet. Agents prepare theirs before choosing a room: that is room 0.
func (t *tx) keepFile(me Member, roomID int64, file File, body []byte) (File, error) {
	t.exec("DELETE FROM files WHERE message_id IS NULL AND created_at < ?", now()-day) // Never sent.
	if err := t.checkRoom(file.Size); err != nil {
		return file, err
	}
	file.ID = t.insert("INSERT INTO files (room_id, owner_id, name, kind, size, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
		roomID, me.ID, file.Name, file.Kind, file.Size, body, now())
	return file, nil
}

// checkRoom refuses files past the project's limit, which messages and mockups share.
func (t *tx) checkRoom(size int64) error {
	full, _ := value[bool](t, `SELECT count(*) >= ? OR coalesce(sum(size), 0) + ? > ? FROM
		(SELECT size FROM files UNION ALL SELECT size FROM mockup_pictures)`, maxProjectFiles, size, int64(maxUploadBytes))
	if full {
		return fail("upload_limit", 413, "This project has reached its upload limit (5 GiB or 100,000 files).")
	}
	return nil
}

func fileName(raw string) string {
	name := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) {
			return -1 // Some of these can disguise an extension.
		}
		return r
	}, strings.ToValidUTF8(raw, ""))
	name = strings.TrimSpace(path.Base(strings.ReplaceAll(name, `\`, "/")))
	if name == "" || name == "." || name == "/" {
		return "file"
	}
	if extension := path.Ext(name); len(name) > 200 && len(extension) < 20 {
		return clip(strings.TrimSuffix(name, extension), 150) + extension
	}
	return clip(name, 150)
}

// attach adds uploaded files to a message. They must be the sender's own, for this room, and not sent yet.
func (t *tx) attach(me Member, roomID, messageID int64, files []int64) error {
	if len(files) > maxFilesPerPost {
		return fail("too_many_files", 400)
	}
	for position, id := range files {
		if t.exec("UPDATE files SET message_id = ?1, position = ?2, room_id = ?5 WHERE id = ?3 AND owner_id = ?4 AND room_id IN (?5, 0) AND message_id IS NULL",
			messageID, position, id, me.ID, roomID) == 0 {
			return fail("not_found", 404, sprintf("There is no file %d to send.", id))
		}
	}
	return nil
}

func (t *tx) filesOf(messageID int64) []File {
	return list(t, func(scan scanner) (f File) {
		scan(&f.ID, &f.Name, &f.Kind, &f.Size)
		return f
	}, "SELECT id, name, kind, size FROM files WHERE message_id = ? ORDER BY position", messageID)
}

// Each download holds its file in memory, up to 10 MB. A chat full of pictures asks for many at once, so they
// wait for their turn.
var (
	downloadSlots = make(chan struct{}, 24)
	downloadWait  = 20 * time.Second
)

const downloadTime = 5 * time.Minute

// file serves a file to the people who can read its message.
func (s *Server) file(w http.ResponseWriter, r *http.Request) error {
	h, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	sent, err := downloadSlot(r)
	if err != nil {
		return err
	}
	defer sent()
	type stored struct {
		name, kind string
		body       []byte
		room       int64
	}
	file, err := ask(h, func(t *tx) (stored, error) {
		me, err := enter(t)
		if err != nil {
			return stored{}, err
		}
		f, ok := first(t, func(scan scanner) (f stored) {
			scan(&f.name, &f.kind, &f.body, &f.room)
			return f
		}, "SELECT name, kind, body, room_id FROM files WHERE id = ? AND (message_id IS NOT NULL OR owner_id = ?)",
			pathNumber(r, "id"), me.ID)
		if !ok || !t.canSee(f.room, me.ID) {
			return stored{}, fail("not_found", 404)
		}
		return f, nil
	})
	if err != nil {
		return err
	}
	serveFile(w, file.name, file.kind, file.body)
	return nil
}

// downloadSlot is reserved before loading a file from SQLite, and kept through the write.
func downloadSlot(r *http.Request) (sent func(), err error) {
	select {
	case downloadSlots <- struct{}{}:
		return func() { <-downloadSlots }, nil
	case <-r.Context().Done():
	case <-time.After(downloadWait):
	}
	return nil, fail("busy", 503)
}

func serveFile(w http.ResponseWriter, name, kind string, body []byte) {
	how := "attachment"
	policy := "default-src 'none'; sandbox"
	if slices.Contains(shownTypes, kind) {
		how = "inline"
	} else if kind == svgType {
		// Its own colors can be in a style sheet inside it.
		how, policy = "inline", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.Header().Set("Content-Disposition", mime.FormatMediaType(how, map[string]string{"filename": name}))
	w.Header().Set("Content-Security-Policy", policy)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// A file never changes, so browsers can keep it. Shared caches must not.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(downloadTime))
	w.Write(body)
}
