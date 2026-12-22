package main

import (
	"database/sql"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestBodyDeadline(t *testing.T) {
	result := make(chan error, 1)
	server := httpServer("127.0.0.1:0", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, err := io.ReadAll(r.Body)
		result <- err
	}))
	if server.ReadTimeout < 5*time.Minute || server.ReadTimeout > 15*time.Minute {
		t.Fatalf("expected a bounded upload window, got %v", server.ReadTimeout)
	}
	// Use a short version of the production timeout to test a client that stops mid-body.
	server.ReadTimeout = 200 * time.Millisecond
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	go server.Serve(listener)
	conn, err := net.Dial("tcp", listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := io.WriteString(conn, "POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\n\r\nx"); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-result:
		if !os.IsTimeout(err) {
			t.Fatalf("expected a read timeout, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("body read did not end")
	}
}

func TestImportKeepsProjects(t *testing.T) {
	old, data := t.TempDir(), t.TempDir()
	const id = "abcdefghjkmn"
	db, err := sql.Open("sqlite", filepath.Join(old, "hash.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	// The oldest layout: docs had no folder.
	oldSchema := strings.ReplaceAll(schema, "folder TEXT NOT NULL DEFAULT '',", "")
	for _, q := range []string{oldSchema, "CREATE TABLE __miniflare_do_name (id INTEGER PRIMARY KEY, name TEXT)",
		"INSERT INTO __miniflare_do_name VALUES (1, '" + id + "')", "INSERT INTO meta VALUES ('name', 'Ours')",
		"INSERT INTO docs (title, body, rev, updated_by, updated_at) VALUES ('Plan', 'x', 1, 1, 1)"} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()

	for range 2 { // The second time must change nothing.
		if err := importCloudflare(old, data); err != nil {
			t.Fatal(err)
		}
	}
	hubs := &Hubs{dir: data, open: map[string]*Hub{}}
	defer hubs.close()
	h, err := hubs.get(id)
	if err != nil || h == nil {
		t.Fatal("not imported", err)
	}
	h.do(func(t2 *tx) error {
		if t2.name() != "Ours" {
			t.Errorf("name is %q", t2.name())
		}
		if docs := t2.docs("", false, nil); len(docs) != 1 || docs[0].Title != "Plan" {
			t.Errorf("docs are %v", docs)
		}
		return nil
	})
}

func TestFailedRequestsLeaveNoProject(t *testing.T) {
	hubs := &Hubs{dir: t.TempDir(), open: map[string]*Hub{}}
	defer hubs.close()
	if _, err := hubs.create(func(t *tx) error { _, err := t.createSpace(fields{"spaceName": "X"}); return err }); err == nil {
		t.Error("made a project without a person")
	}
	if h, err := hubs.get("abcdefghjkmn"); h != nil || err != nil {
		t.Error("found a project that does not exist", err)
	}
	if left, _ := os.ReadDir(hubs.dir); len(left) > 0 {
		t.Errorf("left %v", left)
	}
}

func TestOlderProjectsCanChangeMessages(t *testing.T) {
	dir := t.TempDir()
	const id = "abcdefghjkmn"
	db, err := sql.Open("sqlite", filepath.Join(dir, id+".db"))
	if err != nil {
		t.Fatal(err)
	}
	// Before messages could change, and before files and colors.
	old, _, _ := strings.Cut(schema, "CREATE INDEX IF NOT EXISTS messages_room")
	old = strings.Replace(old, "CREATE TABLE IF NOT EXISTS colors (\n\tmember_id INTEGER PRIMARY KEY,\n\tname TEXT NOT NULL\n);", "", 1)
	old = strings.Replace(old, "created_at INTEGER NOT NULL,\n\tedited_at INTEGER,", "created_at INTEGER NOT NULL", 1)
	old = strings.Replace(old, "\n\tdeleted_at INTEGER\n", "\n", 1)
	if strings.Contains(old, "edited_at") || strings.Contains(old, "deleted_at") || strings.Contains(old, "colors") {
		t.Fatal("the old schema has the new columns")
	}
	for _, q := range []string{old, "INSERT INTO messages (room_id, author_id, kind, body, created_at) VALUES (1, 1, 'chat', 'before', 1)",
		"INSERT INTO members (id, kind, handle, name, created_at) VALUES (1, 'agent', 'bot', 'Bot', 1)"} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	db.Close()
	for range 2 { // Opening it again must change nothing.
		h, err := openHub(dir, id)
		if err != nil {
			t.Fatal(err)
		}
		h.do(func(t2 *tx) error {
			if all := t2.messages(""); len(all) != 1 || all[0].Body != "before" || all[0].Deleted || all[0].EditedAt != nil {
				t.Errorf("messages are %v", all)
			}
			if all := t2.members(); len(all) != 1 || all[0].Color != "" {
				t.Errorf("members are %v", all)
			}
			return nil
		})
		h.db.Close()
	}
}

func TestSetupCode(t *testing.T) {
	local := func(change func(*http.Request)) *http.Request {
		r := httptest.NewRequest("POST", "http://localhost:3000/api/spaces", nil)
		r.RemoteAddr = "127.0.0.1:5000"
		change(r)
		return r
	}
	home, online := &Server{}, &Server{publicURL: "https://x.example", setupCode: "right"}
	for name, c := range map[string]struct {
		s    *Server
		r    *http.Request
		code string
		ok   bool
	}{
		"this computer":     {home, local(func(*http.Request) {}), "", true},
		"through a tunnel":  {home, local(func(r *http.Request) { r.Header.Set("X-Forwarded-For", "1.2.3.4") }), "", false},
		"another computer":  {home, local(func(r *http.Request) { r.RemoteAddr = "192.168.1.9:5000" }), "", false},
		"online, no code":   {online, local(func(*http.Request) {}), "", false},
		"online, wrong":     {online, local(func(*http.Request) {}), "wrong", false},
		"online, with code": {online, local(func(*http.Request) {}), "right", true},
	} {
		if err := c.s.checkSetupCode(c.r, fields{"setupCode": c.code}); (err == nil) != c.ok {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestPages(t *testing.T) {
	dir := t.TempDir()
	for name, body := range map[string]string{
		"docs.html": `<script>hi()</script><script src="/x.js"></script>`, "404.html": "lost", "x.js": "1", "long.js": strings.Repeat("a", 5000)} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	web, err := loadWeb(dir)
	if err != nil {
		t.Fatal(err)
	}
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		web.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w
	}
	if policy := get("/docs").Header().Get("Content-Security-Policy"); strings.Count(policy, "sha256-") != 1 {
		t.Errorf("policy is %q", policy)
	}
	if kind := get("/x.js").Header().Get("Content-Type"); !strings.HasPrefix(kind, "text/javascript") {
		t.Errorf("script type is %q", kind)
	}
	zipped := func(accept, tag string) *httptest.ResponseRecorder {
		w, r := httptest.NewRecorder(), httptest.NewRequest("GET", "/long.js", nil)
		r.Header.Set("Accept-Encoding", accept)
		r.Header.Set("If-None-Match", tag)
		web.ServeHTTP(w, r)
		return w
	}
	for accept, want := range map[string]string{"gzip, br": "gzip", "br, gzip;q=0.5": "gzip", "gzip;q=0": "", "br": "", "": ""} {
		if w := zipped(accept, ""); w.Header().Get("Content-Encoding") != want || w.Header().Get("Vary") != "Accept-Encoding" {
			t.Errorf("%q got %v", accept, w.Header())
		}
	}
	tag := zipped("gzip", "").Header().Get("ETag")
	if zipped("gzip", tag).Code != 304 || zipped("", tag).Code != 200 {
		t.Error("each encoding needs its own ETag")
	}
	if w := get("/../server/main.go"); w.Code != 404 || w.Body.String() != "lost" {
		t.Errorf("got %d %q", w.Code, w.Body)
	}
}

type beforeRead struct {
	*strings.Reader
	before func()
}

func (r *beforeRead) Read(p []byte) (int, error) {
	if r.before != nil {
		r.before()
		r.before = nil
	}
	return r.Reader.Read(p)
}

func TestCurrentCredentials(t *testing.T) {
	hs := &Hubs{dir: t.TempDir(), open: map[string]*Hub{}}
	defer hs.close()
	var agent string
	h, err := hs.create(func(x *tx) error {
		x.exec("INSERT INTO members(kind,handle,name,owner_id,created_at) VALUES ('human','alice','Alice',NULL,1),('agent','bot','Bot',1,1)")
		session := x.issue(1, "session")
		agent = x.issue(2, "agent")
		x.exec("UPDATE tokens SET created_at=?", now()-181*day)
		if _, err := x.authenticate(session, "session"); err == nil {
			t.Error("old session still accepted")
		}
		if _, err := x.authenticate(agent, "agent"); err != nil {
			return err
		}
		x.issue(1, "session")
		if _, ok := value[int64](x, "SELECT 1 FROM tokens WHERE hash=?", hash(session)); ok {
			t.Error("expired session retained")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"check_messages", "wait_for_reply"} {
		body := sprintf(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":%q,"arguments":{}}}`, name)
		req := httptest.NewRequest("POST", "/mcp", &beforeRead{strings.NewReader(body), func() {
			if err := h.do(func(x *tx) error {
				x.exec("DELETE FROM tokens WHERE kind='agent'")
				agent = x.issue(2, "agent")
				return nil
			}); err != nil {
				t.Fatal(err)
			}
		}})
		req.Header.Set("Authorization", "Bearer "+agent)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
		w := httptest.NewRecorder()
		if err := (&Server{hubs: hs}).mcp(w, req); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(w.Body.String(), "This key is not valid.") {
			t.Errorf("%s: %s", name, w.Body.String())
		}
	}
}
