package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func wantLimit(t *testing.T, err error, code string) {
	t.Helper()
	if e, ok := asError(err); !ok || e.Code != code {
		t.Errorf("wanted %s, got %v", code, err)
	}
}

func TestProjectLimits(t *testing.T) {
	hs := &Hubs{dir: t.TempDir(), open: map[string]*Hub{}}
	defer hs.close()
	var session string
	h, err := hs.create(func(x *tx) error {
		id, err := x.createSpace(fields{"name": "Alice", "spaceName": "Project"})
		if err != nil {
			return err
		}
		session = x.issue(id, "session")
		x.exec("INSERT INTO files(room_id, owner_id, name, kind, size, created_at, body) VALUES(1,1,'file','text/plain',?,?,X'01')", int64(5)<<30, now())
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", "/api/rooms/1/files?name=file", strings.NewReader("x"))
	r.SetPathValue("id", "1")
	r.AddCookie(&http.Cookie{Name: cookieName, Value: session})
	wantLimit(t, (&Server{hubs: hs}).upload(httptest.NewRecorder(), r), "upload_limit")

	me := Member{ID: 1, Kind: "human"}
	design := Design{Screens: []Screen{}}
	if err := h.do(func(x *tx) error {
		if _, err := x.createDoc(me, docEdit{title: "Doc", body: "original"}); err != nil {
			return err
		}
		if _, err := x.createMockup(me, "First", design); err != nil {
			return err
		}
		x.exec(`WITH RECURSIVE n(i) AS (VALUES(2) UNION ALL SELECT i+1 FROM n WHERE i<50000)
			INSERT INTO doc_revisions(doc_id,rev,title,body,author_id,created_at) SELECT 2,i,'Doc','text',1,0 FROM n`)
		x.exec(`WITH RECURSIVE n(i) AS (VALUES(2) UNION ALL SELECT i+1 FROM n WHERE i<20000)
			INSERT INTO mockup_revisions(mockup_id,rev,title,design,author_id,created_at) SELECT 2,i,'Test','{}',1,0 FROM n`)
		x.exec(`WITH RECURSIVE n(i) AS (VALUES(2) UNION ALL SELECT i+1 FROM n WHERE i<1000)
			INSERT INTO mockups(title,design,rev,updated_by,updated_at,archived) SELECT 'Test','{"screens":[]}',1,1,0,1 FROM n`)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	wantLimit(t, h.do(func(x *tx) error { _, err := x.saveDoc(me, 1, 1, docEdit{title: "Doc", body: "changed"}); return err }), "doc_limit")
	wantLimit(t, h.do(func(x *tx) error { _, err := x.createDoc(me, docEdit{title: "New"}); return err }), "doc_limit")
	wantLimit(t, h.do(func(x *tx) error { _, err := x.createMockup(me, "New", design); return err }), "mockup_limit")
	wantLimit(t, h.do(func(x *tx) error { _, err := x.saveMockup(me, 1, 1, "Changed", design, "new version"); return err }), "mockup_history_limit")
	if err := h.do(func(x *tx) error {
		doc, err := x.doc(1)
		if err != nil || doc.Body != "original" {
			t.Errorf("original lost: %v", err)
		}
		_, err = x.saveMockup(me, 1, 1, "Same sitting", design, "")
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

func TestMockupCovers(t *testing.T) {
	h, err := openHub(t.TempDir(), "abcdefghjkmn")
	if err != nil {
		t.Fatal(err)
	}
	defer h.db.Close()
	if err := h.do(func(x *tx) error {
		design := Design{Screens: []Screen{{Name: "Cover", Elements: []Element{{Text: strings.Repeat("x", 500000)}}}, {Name: "Second"}}}
		for i := range 12 {
			x.exec("INSERT INTO mockups(title,design,rev,updated_by,updated_at) VALUES('Test',?,1,1,?)", toJSON(design), i)
		}
		all := x.mockups(false)
		if len(all) != 12 || all[0].ID != 12 || len(all[0].Design.Screens) != 1 || all[11].Screens != 2 || len(toJSON(all)) > 5<<20 {
			t.Error("list should keep metadata and bound cover data")
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestPushLimits(t *testing.T) {
	id := strings.Repeat("a", 40)
	commit := `{"id":"` + id + `"}`
	payload := func(commits, compare string) []byte {
		return []byte(`{"ref":"refs/heads/main","after":"` + id + `","commits":[` + commits + `],"compare":"` + compare + `"}`)
	}
	_, _, err := parseGitHub(payload(strings.Repeat(commit+",", 2048)+commit, ""))
	wantLimit(t, err, "push_commit_limit")
	_, _, err = parseHook([]byte("main\n" + id + "\nAlice\n2049\n" + strings.Repeat(id+"\x1fA\x1fmessage\n", 2049)))
	wantLimit(t, err, "push_commit_limit")
	_, _, err = parseGitHub(payload(commit, "https://"+strings.Repeat("a", 4096)))
	wantLimit(t, err, "push_url_limit")
	many := `{"id":"` + id + `","added":[` + strings.Repeat(`"path",`, 1000) + `"more"]}`
	push, _, err := parseGitHub(payload(many+","+commit, ""))
	if err != nil || len(push.files) != 1000 || push.Total != 2 {
		t.Fatal("unexpected push", err)
	}
	h, err := openHub(t.TempDir(), "abcdefghjkmn")
	if err != nil {
		t.Fatal(err)
	}
	defer h.db.Close()
	if err := h.do(func(x *tx) error {
		wantLimit(t, x.insertFiles(1, []string{strings.Repeat("a", 4097)}), "push_path_limit")
		if n, _ := value[int](x, "SELECT count(*) FROM push_files"); n != 0 {
			t.Error("stored long path")
		}
		for i := range 1001 {
			x.insertFiles(2, []string{sprintf("src/%d", i)})
		}
		if n, _ := value[int](x, "SELECT count(*) FROM push_files WHERE push_id=2"); n != 1000 {
			t.Errorf("stored %d paths", n)
		}
		x.exec("DELETE FROM push_files")
		x.exec("INSERT INTO sources (id, repo, secret, owner_id) VALUES (1, 'a/b', '', 1)")
		for i := range 5 {
			if err := x.savePush(1, &Push{Branch: "main", files: []string{"a"}}, sprintf("%d", i)); err != nil {
				return err
			}
		}
		x.dropOldPushes(5) // Nothing to drop yet.
		x.dropOldPushes(3)
		for _, table := range []string{"pushes", "push_files"} {
			if n, _ := value[int](x, "SELECT count(*) FROM "+table); n != 3 {
				t.Errorf("%s: %d left", table, n)
			}
		}
		if newest, _ := value[string](x, "SELECT head FROM pushes ORDER BY id DESC LIMIT 1"); newest != "4" {
			t.Errorf("newest push: %s", newest)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestSourceRemovedDuringDelivery(t *testing.T) {
	h, err := openHub(t.TempDir(), "abcdefghjkmn")
	if err != nil {
		t.Fatal(err)
	}
	defer h.db.Close()
	if err := h.do(func(x *tx) error {
		x.exec("INSERT INTO sources(repo,secret,owner_id) VALUES('repo','test',1)")
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	id := strings.Repeat("a", 40)
	body := []byte("main\n" + id + "\nAlice\n1\n" + id + "\x1fA\x1fmessage")
	mac := hmac.New(sha256.New, []byte("test"))
	mac.Write(body)
	err = h.receive(1, body, func(key string) string {
		switch key {
		case "X-Hub-Signature-256":
			return sprintf("sha256=%x", mac.Sum(nil))
		case "X-Cowork-Push":
			if !h.mu.TryLock() {
				t.Fatal("project locked during delivery")
			}
			h.mu.Unlock()
			if err := h.do(func(x *tx) error { x.exec("UPDATE sources SET removed_at=1"); return nil }); err != nil {
				t.Fatal(err)
			}
			return "1"
		}
		return ""
	})
	wantLimit(t, err, "bad_signature")
}

func TestMessageLimit(t *testing.T) {
	h, err := openHub(t.TempDir(), "abcdefghjkmn")
	if err != nil {
		t.Fatal(err)
	}
	defer h.db.Close()
	say := func(id int64) error {
		return h.do(func(x *tx) error {
			_, err := x.say(Member{ID: id, Kind: "human"}, 1, "hello", "question", nil, nil)
			return err
		})
	}
	if err := h.do(func(x *tx) error {
		if _, err := x.createSpace(fields{"name": "Alice", "spaceName": "Project"}); err != nil {
			return err
		}
		if _, err := x.addMember(Member{Kind: "human", Name: "Bob"}); err != nil {
			return err
		}
		// A busy hour that ended just over an hour ago does not count, and one message is left in this one.
		for i, at := range []int64{now() - hour - 1000, now()} {
			x.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
				INSERT INTO messages(room_id,author_id,kind,body,created_at) SELECT 1,1,'chat','x',? FROM n`, messagesPerHour-i, at)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := say(1); err != nil {
		t.Fatal(err)
	}
	wantLimit(t, say(1), "message_limit")
	if err := say(2); err != nil {
		t.Errorf("someone else: %v", err)
	}
}

func TestProjectHookLimits(t *testing.T) {
	s := &Server{hubs: &Hubs{dir: t.TempDir(), open: map[string]*Hub{}}}
	defer s.hubs.close()
	h, err := s.hubs.create(func(x *tx) error {
		_, err := x.createSpace(fields{"name": "Alice", "spaceName": "Project"})
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	handler := s.handler(http.NotFoundHandler())
	unread := readFunc(func([]byte) (int, error) {
		t.Error("read a rejected body")
		return 0, io.EOF
	})
	deliver := func(signature string, length int64) int {
		r := httptest.NewRequest("POST", "/hooks/"+h.id+"/1", unread)
		r.Header.Set("X-Hub-Signature-256", signature)
		r.ContentLength = length
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w.Code
	}
	signature := "sha256=" + strings.Repeat("a", 64)
	if code := deliver("sha256=abc", 10); code != 401 {
		t.Errorf("bad signature: %d", code)
	}
	if code := deliver(signature, 26<<20); code != 413 {
		t.Errorf("too long: %d", code)
	}
	for range cap(hookSlots) {
		hookSlots <- struct{}{}
	}
	if code := deliver(signature, -1); code != 503 {
		t.Errorf("busy: %d", code)
	}
	for len(hookSlots) > 0 {
		<-hookSlots
	}
}
