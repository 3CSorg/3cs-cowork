package main

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"
	"sync"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schema string

var sprintf = fmt.Sprintf

// Hub is one project: its members, chat, docs and push feed, in one SQLite file.
type Hub struct {
	notifications *notifications
	id            string
	db            *sql.DB

	// mu makes requests to a project take turns, so a rule checked at the start of one still holds at its end.
	mu      sync.Mutex
	waiters map[int64]chan struct{} // agents waiting for a reply right now
	sockets map[*socket]struct{}
}

func openHub(dir, id string) (*Hub, error) {
	path, err := filepath.Abs(filepath.Join(dir, id+".db"))
	if err != nil {
		return nil, err
	}
	dsn := url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(path), RawQuery: url.Values{
		"_pragma": {"busy_timeout(5000)", "journal_mode(WAL)"},
	}.Encode()}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	h := &Hub{id: id, db: db, waiters: map[int64]chan struct{}{}, sockets: map[*socket]struct{}{}}
	if err := h.do(migrate); err != nil {
		db.Close()
		return nil, fmt.Errorf("open project %s: %w", id, err)
	}
	return h, nil
}

func migrate(t *tx) error {
	_, searchable := value[int64](t, "SELECT 1 FROM sqlite_master WHERE name = 'messages_fts'")
	t.exec(schema)
	if !searchable {
		t.exec("INSERT INTO messages_fts (messages_fts) VALUES ('rebuild')") // Messages from before search existed.
	}
	has := func(table, column string) bool {
		_, ok := value[int64](t, "SELECT 1 FROM pragma_table_info(?) WHERE name = ?", table, column)
		return ok
	}
	for _, column := range []string{"edited_at", "deleted_at"} { // Messages from before they could change.
		if !has("messages", column) {
			t.exec("ALTER TABLE messages ADD COLUMN " + column + " INTEGER")
		}
	}
	for _, column := range []string{"github_id", "installation_id"} { // Repos from before the GitHub App.
		if !has("sources", column) {
			t.exec("ALTER TABLE sources ADD COLUMN " + column + " INTEGER")
		}
	}
	for _, column := range []string{"opener_seen", "other_seen", "opener_joined", "other_joined"} { // Before automatic mode.
		if !has("exchanges", column) {
			t.exec("ALTER TABLE exchanges ADD COLUMN " + column + " INTEGER NOT NULL DEFAULT 0")
		}
	}
	if !has("rooms", "opacity") { // Channels from before they had a background.
		t.exec("ALTER TABLE rooms ADD COLUMN opacity INTEGER NOT NULL DEFAULT 30")
	}
	// Spaces made before folders existed: keep their docs and history unclassified.
	for _, table := range []string{"docs", "doc_revisions"} {
		switch {
		case has(table, "folder"):
		case has(table, "project"):
			t.exec("ALTER TABLE " + table + " RENAME COLUMN project TO folder")
		default:
			t.exec("ALTER TABLE " + table + " ADD COLUMN folder TEXT NOT NULL DEFAULT ''")
		}
	}
	t.exec("CREATE INDEX IF NOT EXISTS docs_folder_title ON docs(folder, title COLLATE NOCASE)")
	// Docs from before this was recorded: whoever wrote them last vouched for them.
	t.exec("INSERT OR IGNORE INTO doc_checks (doc_id, member_id, created_at) SELECT id, updated_by, updated_at FROM docs")
	return nil
}

// ---------- transactions ----------

// tx is one request's work on a project. Every rule is enforced by its methods.
//
// Broken rules come back as errors. A failing database is never something a caller can fix, so
// the query helpers panic with dbError instead, and Hub.do turns that into a rollback.
type tx struct {
	hub   *Hub
	sql   *sql.Tx
	after []func()
}

type dbError struct{ err error }

// do runs fn in a transaction. If it returns an error, nothing is saved and nobody is told.
func (h *Hub) do(fn func(*tx) error) (err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	conn, err := h.db.BeginTx(context.Background(), nil)
	if err != nil {
		return err
	}
	t := &tx{hub: h, sql: conn}
	defer func() {
		if p := recover(); p != nil {
			conn.Rollback()
			if failed, ok := p.(dbError); ok {
				slog.Error("database", "project", h.id, "error", failed.err, "stack", string(debug.Stack()))
				err = failed.err
				return
			}
			panic(p)
		}
	}()
	if err := fn(t); err != nil {
		conn.Rollback()
		return err
	}
	if err := conn.Commit(); err != nil {
		return err
	}
	for _, f := range t.after {
		f()
	}
	return nil
}

// ask runs fn in a transaction and returns its result.
func ask[T any](h *Hub, fn func(*tx) (T, error)) (T, error) {
	var result T
	err := h.do(func(t *tx) (err error) {
		result, err = fn(t)
		return err
	})
	return result, err
}

// exec returns how many rows changed.
func (t *tx) exec(query string, args ...any) int64 {
	result, err := t.sql.Exec(query, args...)
	if err != nil {
		panic(dbError{err})
	}
	n, _ := result.RowsAffected()
	return n
}

// insert returns the new row's ID.
func (t *tx) insert(query string, args ...any) int64 {
	result, err := t.sql.Exec(query, args...)
	if err != nil {
		panic(dbError{err})
	}
	id, _ := result.LastInsertId()
	return id
}

type scanner func(into ...any)

// list reads every row before returning, so rows can trigger further queries.
func list[T any](t *tx, read func(scanner) T, query string, args ...any) []T {
	rows, err := t.sql.Query(query, args...)
	if err != nil {
		panic(dbError{err})
	}
	defer rows.Close()
	all := []T{}
	for rows.Next() {
		all = append(all, read(func(into ...any) {
			if err := rows.Scan(into...); err != nil {
				panic(dbError{err})
			}
		}))
	}
	if err := rows.Err(); err != nil {
		panic(dbError{err})
	}
	return all
}

func first[T any](t *tx, read func(scanner) T, query string, args ...any) (T, bool) {
	if all := list(t, read, query, args...); len(all) > 0 {
		return all[0], true
	}
	var none T
	return none, false
}

func one[T any](scan scanner) (v T) {
	scan(&v)
	return v
}

func values[T any](t *tx, query string, args ...any) []T { return list(t, one[T], query, args...) }

func value[T any](t *tx, query string, args ...any) (T, bool) {
	return first(t, one[T], query, args...)
}

func toJSON(v any) string {
	data, err := json.Marshal(v)
	if err != nil {
		panic(dbError{err})
	}
	return string(data)
}

func fromJSON[T any](data string) (v T) {
	if err := json.Unmarshal([]byte(data), &v); err != nil {
		panic(dbError{err})
	}
	return v
}

// ---------- live updates ----------

// event is a HubEvent of web/shared.ts.
type event map[string]any

// socket is one open browser tab.
type socket struct {
	member  int64
	session string
	events  chan string
	closed  chan closing
}

type closing struct {
	code   int
	reason string
}

func (s *socket) close(code int, reason string) {
	select {
	case s.closed <- closing{code, reason}:
	default: // Already closing.
	}
}

func (h *Hub) drop(s *socket) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.sockets, s)
}

// closeSession closes just this browser session's tabs.
func (h *Hub) closeSession(session string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.sockets {
		if s.session == session {
			s.close(4002, "signed out")
		}
	}
}

func (t *tx) send(memberID int64, e event) {
	data := toJSON(e)
	t.after = append(t.after, func() {
		for s := range t.hub.sockets {
			if s.member != memberID {
				continue
			}
			select {
			case s.events <- data:
			default: // Too slow. It reloads everything when it reconnects.
				s.close(1013, "too slow")
			}
		}
	})
}

func (t *tx) closeSockets(memberID int64) {
	t.after = append(t.after, func() {
		for s := range t.hub.sockets {
			if s.member == memberID {
				s.close(4001, "removed")
			}
		}
	})
}

// broadcast sends to every person.
func (t *tx) broadcast(e event) { t.broadcastIn(0, e) }

// broadcastIn sends to the people who can see the room.
func (t *tx) broadcastIn(roomID int64, e event) {
	for _, m := range t.members() {
		if !m.isAgent() && !m.Removed && (roomID == 0 || t.canSee(roomID, m.ID)) {
			t.send(m.ID, e)
		}
	}
}

// wake tells an agent waiting for a reply that something changed.
func (t *tx) wake(agentID int64) {
	t.after = append(t.after, func() {
		if ch, ok := t.hub.waiters[agentID]; ok {
			close(ch)
			delete(t.hub.waiters, agentID)
		}
	})
}

// ---------- all projects ----------

// Hubs opens projects when they are first needed.
type Hubs struct {
	notifications *notifications
	dir           string
	mu            sync.Mutex
	open          map[string]*Hub
}

// get returns nil when there is no such project.
func (hs *Hubs) get(id string) (*Hub, error) {
	if !spacePattern.MatchString(id) {
		return nil, nil
	}
	hs.mu.Lock()
	defer hs.mu.Unlock()
	if h := hs.open[id]; h != nil {
		return h, nil
	}
	if _, err := os.Stat(filepath.Join(hs.dir, id+".db")); errors.Is(err, os.ErrNotExist) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	return hs.load(id)
}

// all opens every project.
func (hs *Hubs) all() ([]*Hub, error) {
	files, err := filepath.Glob(filepath.Join(hs.dir, "*.db"))
	if err != nil {
		return nil, err
	}
	hubs := []*Hub{}
	for _, file := range files {
		h, err := hs.get(strings.TrimSuffix(filepath.Base(file), ".db"))
		if err != nil {
			return nil, err
		}
		if h != nil {
			hubs = append(hubs, h)
		}
	}
	return hubs, nil
}

func (hs *Hubs) load(id string) (*Hub, error) {
	h, err := openHub(hs.dir, id)
	if err != nil {
		return nil, err
	}
	h.notifications = hs.notifications
	hs.open[id] = h
	return h, nil
}

// create makes a project. If setup fails, no file is left behind.
func (hs *Hubs) create(setup func(*tx) error) (*Hub, error) {
	hs.mu.Lock()
	defer hs.mu.Unlock()
	id := randomID(12)
	h, err := hs.load(id)
	if err != nil {
		return nil, err
	}
	if err := h.do(setup); err != nil {
		delete(hs.open, id)
		h.db.Close()
		os.Remove(filepath.Join(hs.dir, id+".db"))
		return nil, err
	}
	return h, nil
}

func (hs *Hubs) close() {
	hs.mu.Lock()
	defer hs.mu.Unlock()
	for _, h := range hs.open {
		h.mu.Lock() // Let the current request finish.
		h.db.Close()
	}
}
