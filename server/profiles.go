package main

import (
	"bytes"
	"encoding/base64"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"slices"
	"strconv"

	_ "golang.org/x/image/webp"
)

// pictureKind is a picture people can put on a profile, with the table that holds it.
type pictureKind struct {
	table                string
	bytes, width, height int
}

var (
	avatars = pictureKind{"avatars", 300_000, 512, 512}
	banners = pictureKind{"banners", 800_000, 1200, 480}
	icons   = pictureKind{"icons", 300_000, 512, 512} // The project's own, as member 0.
	// A channel's own, by the channel's ID.
	roomPictures    = pictureKind{"room_pictures", 300_000, 512, 512}
	roomBackgrounds = pictureKind{"room_backgrounds", 1_400_000, 1600, 1000}
)

type picture struct {
	kind string
	body []byte
}

// parse accepts small WebP, PNG and JPEG images only: SVG can carry scripts. The app shrinks and crops
// pictures before sending them.
func (k pictureKind) parse(v any) (picture, error) {
	bad := fail("bad_image", 400,
		sprintf("Expected a base64 WebP, PNG or JPEG, at most %d pixels wide and %d high.", k.width, k.height))
	encoded, _ := v.(string)
	body, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(body) > k.bytes {
		return picture{}, bad
	}
	// Check the size before decoding: a tiny file can announce a huge image.
	config, _, err := image.DecodeConfig(bytes.NewReader(body))
	if err != nil || config.Width > k.width || config.Height > k.height {
		return picture{}, bad
	}
	_, format, err := image.Decode(bytes.NewReader(body))
	if err != nil || format == "gif" {
		return picture{}, bad
	}
	return picture{"image/" + format, body}, nil
}

// checkProfileOwner: you change your own profile and your agents'.
func (t *tx) checkProfileOwner(me Member, id int64) error {
	target, err := t.member(id)
	if err != nil {
		return err
	}
	if target.Removed || (target.ID != me.ID && !target.ownedBy(me.ID)) {
		return fail("forbidden", 403)
	}
	return nil
}

func (t *tx) setPicture(me Member, id int64, k pictureKind, v any) error {
	if err := t.checkProfileOwner(me, id); err != nil {
		return err
	}
	if err := t.storePicture(id, k, v); err != nil {
		return err
	}
	t.announceMembers()
	return nil
}

func (t *tx) storePicture(id int64, k pictureKind, v any) error {
	p, err := k.parse(v)
	if err != nil {
		return err
	}
	t.savePicture(id, k, p)
	return nil
}

func (t *tx) savePicture(id int64, k pictureKind, p picture) {
	t.exec("INSERT OR REPLACE INTO "+k.table+" (member_id, version, kind, body) VALUES (?, ?, ?, ?)",
		id, randomID(12), p.kind, p.body)
}

func (t *tx) icon() *string {
	version, ok := value[string](t, "SELECT version FROM icons WHERE member_id = 0")
	if !ok {
		return nil
	}
	return &version
}

// setIcon changes the project's picture, or removes it when v is nil. Only the admin can.
func (t *tx) setIcon(me Member, v any) error {
	if !me.IsAdmin {
		return fail("forbidden", 403)
	}
	if v == nil {
		t.exec("DELETE FROM icons WHERE member_id = 0")
	} else if err := t.storePicture(0, icons, v); err != nil {
		return err
	}
	t.broadcast(event{"type": "space", "space": t.space()})
	return nil
}

func (t *tx) removePicture(me Member, id int64, k pictureKind) error {
	if err := t.checkProfileOwner(me, id); err != nil {
		return err
	}
	t.exec("DELETE FROM "+k.table+" WHERE member_id = ?", id)
	t.announceMembers()
	return nil
}

func (t *tx) setBio(me Member, id int64, v any) error {
	if err := t.checkProfileOwner(me, id); err != nil {
		return err
	}
	bio, err := text(v, maxBio, false)
	if err != nil {
		return err
	}
	t.exec("INSERT OR REPLACE INTO bios (member_id, body) VALUES (?, ?)", id, bio)
	t.announceMembers()
	return nil
}

// agentColors are the only ones accepted: the app has a light and a dark shade of each. COLORS in web/shared.ts
// is the same list.
var agentColors = []string{"red", "orange", "gold", "lime", "green", "teal", "sky", "indigo", "violet", "pink"}

// setColor changes an agent's color. An empty name goes back to the automatic one.
func (t *tx) setColor(me Member, agentID int64, v any) error {
	agent, err := t.member(agentID)
	if err != nil {
		return err
	}
	if agent.Removed || !agent.ownedBy(me.ID) {
		return fail("forbidden", 403)
	}
	color, ok := v.(string)
	switch {
	case ok && color == "":
		t.exec("DELETE FROM colors WHERE member_id = ?", agentID)
	case ok && slices.Contains(agentColors, color):
		t.exec("INSERT OR REPLACE INTO colors (member_id, name) VALUES (?, ?)", agentID, color)
	default:
		return fail("bad_request", 400, "Unknown color.")
	}
	t.announceMembers()
	return nil
}

// picture serves one to the members of its project.
func (s *Server) picture(k pictureKind) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		h, enter, err := s.enter(r)
		if err != nil {
			return err
		}
		found, err := ask(h, func(t *tx) (picture, error) {
			if _, err := enter(t); err != nil {
				return picture{}, err
			}
			p, ok := first(t, func(scan scanner) (p picture) {
				scan(&p.kind, &p.body)
				return p
			}, "SELECT kind, body FROM "+k.table+" WHERE member_id = ?", pathNumber(r, "id"))
			if !ok {
				return p, fail("not_found", 404)
			}
			return p, nil
		})
		if err != nil {
			return err
		}
		w.Header().Set("Content-Type", found.kind)
		w.Header().Set("Content-Length", strconv.Itoa(len(found.body)))
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// Each picture has its own address, so browsers can keep it. Shared caches must not.
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
		w.Write(found.body)
		return nil
	}
}
