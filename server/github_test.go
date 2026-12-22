package main

import (
	"crypto"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type hookWriter struct {
	*httptest.ResponseRecorder
	deadline time.Time
}

func (w *hookWriter) SetReadDeadline(deadline time.Time) error {
	w.deadline = deadline
	return nil
}

type readFunc func([]byte) (int, error)

func (f readFunc) Read(p []byte) (int, error) { return f(p) }

func TestGitHubHookLimits(t *testing.T) {
	s := &Server{github: &GitHub{}}
	handler := s.handler(http.NotFoundHandler())
	deliver := func(signature string, body io.Reader) *hookWriter {
		r := httptest.NewRequest("POST", "/hooks/github", body)
		r.Header.Set("X-Hub-Signature-256", signature)
		w := &hookWriter{ResponseRecorder: httptest.NewRecorder()}
		handler.ServeHTTP(w, r)
		return w
	}
	signature := "sha256=" + strings.Repeat("a", 64)
	unread := readFunc(func([]byte) (int, error) {
		t.Error("read a rejected body")
		return 0, io.EOF
	})
	if w := deliver(signature, unread); w.Code != 401 {
		t.Fatal(w.Code)
	}
	s.github.app = &githubApp{WebhookSecret: "test"}
	for _, invalid := range []string{"", "sha256=abc", "sha256=" + strings.Repeat("x", 64)} {
		if w := deliver(invalid, unread); w.Code != 401 {
			t.Fatal(w.Code)
		}
	}
	// Keep two reads in progress while a third delivery arrives.
	second := readFunc(func([]byte) (int, error) {
		if w := deliver(signature, unread); w.Code != 503 {
			t.Errorf("busy: %d", w.Code)
		}
		return 0, io.EOF
	})
	deliver(signature, readFunc(func([]byte) (int, error) {
		if w := deliver(signature, second); w.Code != 401 {
			t.Errorf("second: %d", w.Code)
		}
		return 0, io.EOF
	}))
	body := "{}" + strings.Repeat(" ", (25<<20)-2)
	mac := hmac.New(sha256.New, []byte("test"))
	io.WriteString(mac, body)
	w := deliver("sha256="+hex.EncodeToString(mac.Sum(nil)), strings.NewReader(body))
	if w.Code != 200 || !w.deadline.After(time.Now()) {
		t.Errorf("full delivery: %d, deadline %v", w.Code, w.deadline)
	}
	if w := deliver(signature, io.MultiReader(strings.NewReader(body), strings.NewReader(" "))); w.Code != 413 {
		t.Errorf("oversize: %d", w.Code)
	}
}

// fakeGitHub answers like GitHub for one app, one person and the repos they share.
type fakeGitHub struct {
	*httptest.Server
	key    *rsa.PrivateKey
	shared string // JSON list
	issue  string
}

func newFakeGitHub(t *testing.T) *fakeGitHub {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeGitHub{key: key, shared: "[]", issue: "First"}
	mux := http.NewServeMux()
	answer := func(pattern, auth string, body func() string) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if auth != "" && r.Header.Get("Authorization") != "Bearer "+auth {
				w.WriteHeader(401)
				return
			}
			io.WriteString(w, body())
		})
	}
	answer("POST /app-manifests/made/conversions", "", func() string {
		return toJSON(githubApp{7, "cowork-test", "client", "client-secret", "hook-secret",
			string(pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}))})
	})
	mux.HandleFunc("POST /login/oauth/access_token", func(w http.ResponseWriter, r *http.Request) {
		var in map[string]string
		json.NewDecoder(r.Body).Decode(&in)
		if in["client_secret"] != "client-secret" || in["code"] != "signed-in" {
			io.WriteString(w, `{"error":"bad_verification_code"}`)
			return
		}
		io.WriteString(w, `{"access_token":"person"}`)
	})
	answer("GET /user/installations", "person", func() string { return `{"installations":[{"id":5}]}` })
	answer("GET /user/installations/5/repositories", "person", func() string { return `{"repositories":` + f.shared + `}` })
	mux.HandleFunc("POST /app/installations/5/access_tokens", func(w http.ResponseWriter, r *http.Request) {
		part := strings.Split(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), ".")
		signature, _ := base64.RawURLEncoding.DecodeString(part[len(part)-1])
		sum := sha256.Sum256([]byte(strings.Join(part[:len(part)-1], ".")))
		if rsa.VerifyPKCS1v15(&key.PublicKey, crypto.SHA256, sum[:], signature) != nil {
			w.WriteHeader(401)
			return
		}
		w.WriteHeader(201)
		io.WriteString(w, `{"token":"app"}`)
	})
	answer("GET /repos/org/private/commits", "app", func() string {
		return `[{"sha":"` + strings.Repeat("a", 40) + `","commit":{"message":"Hello\n\nmore","author":{"name":"Greg"}}}]`
	})
	answer("GET /repos/org/private/issues", "app", func() string {
		return `[{"number":1,"title":"` + f.issue + `"},{"number":2,"title":"PR","pull_request":{}}]`
	})
	answer("GET /repos/org/private/pulls", "app", func() string {
		return `[{"number":2,"title":"PR","state":"open"},{"number":1,"title":"Old","state":"closed","merged_at":"2026-01-01"}]`
	})
	f.Server = httptest.NewServer(mux)
	t.Cleanup(f.Close)
	return f
}

type browser struct {
	t    *testing.T
	base string
	*http.Client
}

func newBrowser(t *testing.T, base string) *browser {
	jar, _ := cookiejar.New(nil)
	return &browser{t, base, &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}}
}

func (b *browser) send(method, path, body string, want int, into any) {
	b.t.Helper()
	r, _ := http.NewRequest(method, b.base+path, strings.NewReader(body))
	response, err := b.Do(r)
	if err != nil {
		b.t.Fatal(err)
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(response.Body)
	if response.StatusCode != want {
		b.t.Fatalf("%s %s: %d %s", method, path, response.StatusCode, raw)
	}
	if into != nil {
		if err := json.Unmarshal(raw, into); err != nil {
			b.t.Fatal(err)
		}
	}
}

// overHTTP keeps the session, whose cookie is marked for HTTPS only. These tests do not use it.
func (b *browser) overHTTP() {
	at, _ := url.Parse("https://" + strings.TrimPrefix(b.base, "http://"))
	cookies := b.Jar.Cookies(at)
	at.Scheme = "http"
	b.Jar, _ = cookiejar.New(nil)
	b.Jar.SetCookies(at, cookies)
}

// follow opens a page that sends the browser on, and returns where to.
func (b *browser) follow(path string) *url.URL {
	b.t.Helper()
	response, err := b.Get(b.base + path)
	if err != nil {
		b.t.Fatal(err)
	}
	response.Body.Close()
	to, err := response.Location()
	if err != nil {
		b.t.Fatalf("%s: %d, %v", path, response.StatusCode, err)
	}
	return to
}

func TestConnectWithGitHub(t *testing.T) {
	fake := newFakeGitHub(t)
	dir := t.TempDir()
	file := filepath.Join(dir, "github.json")
	github, err := openGitHub(file)
	if err != nil {
		t.Fatal(err)
	}
	github.web, github.api = fake.URL, fake.URL
	s := &Server{hubs: &Hubs{dir: dir, open: map[string]*Hub{}}, github: github, setupCode: "right"}
	defer s.hubs.close()
	app := httptest.NewServer(s.handler(http.NotFoundHandler()))
	defer app.Close()
	s.publicURL = "https://cowork.example"

	greg, other := newBrowser(t, app.URL), newBrowser(t, app.URL)
	greg.send("POST", "/api/spaces", `{"spaceName":"Ours","name":"Greg","setupCode":"right"}`, 200, nil)
	other.send("POST", "/api/spaces", `{"spaceName":"Theirs","name":"Eve","setupCode":"right"}`, 200, nil)
	greg.overHTTP()
	other.overHTTP()

	// Creating the app is for whoever made the project, and only works for whoever started.
	var me Bootstrap
	var invite struct{ Code string }
	greg.send("GET", "/api/me", "", 200, &me)
	greg.send("POST", "/api/invites", "{}", 200, &invite)
	friend := newBrowser(t, app.URL)
	friend.send("POST", "/api/join", sprintf(`{"space":%q,"code":%q,"name":"Friend"}`, me.Space.ID, invite.Code), 200, nil)
	friend.overHTTP()
	friend.send("POST", "/api/github/setup", "{}", 403, nil)
	var setup struct{ URL, Manifest string }
	greg.send("POST", "/api/github/setup", "{}", 200, &setup)
	for _, part := range []string{`"https://cowork.example/hooks/github"`, `"contents":"read"`} {
		if !strings.Contains(setup.Manifest, part) {
			t.Errorf("no %s in %s", part, setup.Manifest)
		}
	}
	at, _ := url.Parse(setup.URL)
	made := "/api/github/created?code=made&state=" + at.Query().Get("state")
	if to := other.follow(made); to.Query().Get("github") != "failed" || github.current() != nil {
		t.Fatal("someone else finished the setup", to)
	}
	to := greg.follow(made)
	if to.Path != "/apps/cowork-test/installations/new" {
		t.Fatal(to)
	}
	greg.send("POST", "/api/github/setup", "{}", 403, nil)
	if again, err := openGitHub(file); err != nil || again.app.WebhookSecret != "hook-secret" {
		t.Fatal("the app was not saved", err)
	}

	// Back from sharing repos, then from signing in.
	fake.shared = `[{"id":42,"full_name":"org/private","private":true,"pushed_at":"2026-01-01"},{"id":43,"full_name":"org/newer","pushed_at":"2026-02-01"}]`
	to = greg.follow("/api/github/installed?installation_id=999&state=" + to.Query().Get("state"))
	if to.Path != "/login/oauth/authorize" {
		t.Fatal(to)
	}
	signedIn := "/api/github/back?code=signed-in&state=" + to.Query().Get("state")
	if to = greg.follow(signedIn); to.Path != "/pushes" || to.Query().Get("github") != "repos" || to.Query().Get("project") == "" {
		t.Fatal(to)
	}
	if to = greg.follow(signedIn); to.Query().Get("github") != "failed" {
		t.Error("the same visit worked twice")
	}
	var state struct {
		Ready bool
		Repos []struct {
			ID   int64
			Name string
		}
	}
	greg.send("GET", "/api/github", "", 200, &state)
	if !state.Ready || len(state.Repos) != 2 || state.Repos[0].Name != "org/newer" {
		t.Fatalf("%+v", state)
	}
	other.send("GET", "/api/github", "", 200, &state)
	if state.Repos != nil {
		t.Error("someone else sees the repos")
	}
	other.send("POST", "/api/github/connect", `{"repo":42}`, 403, nil)

	// A repo connected by hand becomes the same one, whatever the case.
	var manual newSource
	friend.send("POST", "/api/sources", `{"repo":"Org/Private"}`, 200, &manual)
	for range 2 {
		greg.send("POST", "/api/github/connect", `{"repo":42}`, 200, nil)
		me = Bootstrap{}
		greg.send("GET", "/api/me", "", 200, &me)
		if len(me.Sources) != 1 || !me.Sources[0].Linked || me.Sources[0].Repo != "org/private" ||
			me.Sources[0].GitHub.Commits[0].Message != "Hello" || me.Sources[0].GitHub.Threads[1].Kind != "pull" {
			t.Fatalf("%+v", me.Sources)
		}
	}

	if me.Sources[0].OwnerID != me.Me.ID {
		t.Error("GitHub source kept the manual owner")
	}
	shared := fake.shared
	fake.shared = "[]"
	greg.send("POST", "/api/github/connect", `{"repo":42}`, 403, nil)
	fake.shared = shared

	// Members can link to its pull requests, and other projects see none.
	var pulls []Pull
	friend.send("GET", "/api/pulls", "", 200, &pulls)
	if len(pulls) != 2 || pulls[0] != (Pull{"org/private", 2, "PR", "open", "https://github.com/org/private/pull/2"}) || pulls[1].State != "merged" {
		t.Errorf("%+v", pulls)
	}
	other.send("GET", "/api/pulls", "", 200, &pulls)
	if len(pulls) != 0 {
		t.Error("another project sees the pull requests")
	}
	other.send("GET", "/api/pulls?project="+me.Space.ID, "", 403, nil)

	// Everyone in the project shares a minute between manual refreshes.
	refresh := sprintf("/api/sources/%d/refresh", me.Sources[0].ID)
	greg.send("POST", refresh, "{}", 200, nil)
	friend.send("POST", refresh, "{}", 429, nil)
	project, err := s.hubs.get(me.Space.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := project.do(func(tx *tx) error {
		if _, ok := value[int64](tx, "SELECT 1 FROM sources WHERE id=? AND secret=?", manual.Source.ID, manual.Secret); ok {
			t.Error("manual secret retained")
		}
		tx.exec("UPDATE meta SET value = ? WHERE key = 'github_refresh'", now()-time.Minute.Milliseconds())
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	friend.send("POST", refresh, "{}", 200, nil)

	hook := func(kind, body, secret string, want int) {
		t.Helper()
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write([]byte(body))
		r, _ := http.NewRequest("POST", app.URL+"/hooks/github", strings.NewReader(body))
		r.Header.Set("X-GitHub-Event", kind)
		r.Header.Set("X-Hub-Signature-256", "sha256="+hex.EncodeToString(mac.Sum(nil)))
		response, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response.StatusCode != want {
			t.Fatalf("%s: %d", kind, response.StatusCode)
		}
	}
	const from = `"repository":{"id":42,"full_name":"org/private"},"installation":{"id":5}`
	sha := strings.Repeat("b", 40)
	push := `{"ref":"refs/heads/main","after":"` + sha + `","pusher":{"name":"greg"},"commits":[{"id":"` + sha +
		`","message":"Change","author":{"name":"Greg"},"modified":["a.go"]}],` + from + `}`
	hook("push", push, "wrong", 401)
	hook("push", push, "hook-secret", 200)
	hook("push", push, "hook-secret", 200)
	hook("ping", `{"zen":"x"}`, "hook-secret", 200)
	var pushes []Push
	greg.send("GET", "/api/pushes", "", 200, &pushes)
	if len(pushes) != 1 || pushes[0].Commits[0].Message != "Change" {
		t.Fatalf("%+v", pushes)
	}
	other.send("GET", "/api/pushes", "", 200, &pushes)
	if len(pushes) != 0 {
		t.Error("another project got the push")
	}
	fake.issue = "Second"
	hook("issues", `{"action":"opened",`+from+`}`, "hook-secret", 200)
	greg.send("GET", "/api/me", "", 200, &me)
	if me.Sources[0].GitHub.Threads[0].Title != "Second" {
		t.Error("the new issue is missing")
	}

	greg.send("POST", sprintf("/api/sources/%d/remove", me.Sources[0].ID), "{}", 200, nil)
	hook("push", strings.ReplaceAll(push, sha, strings.Repeat("c", 40)), "hook-secret", 200)
	greg.send("GET", "/api/pushes", "", 200, &pushes)
	if len(pushes) != 1 {
		t.Error("a disconnected repo still posts")
	}
}

// Someone who has shared nothing yet goes on to choose repos, but only once.
func TestNothingShared(t *testing.T) {
	fake := newFakeGitHub(t)
	dir := t.TempDir()
	github, _ := openGitHub(filepath.Join(dir, "github.json"))
	github.web, github.api = fake.URL, fake.URL
	github.app = &githubApp{Slug: "cowork-test", ClientID: "client", ClientSecret: "client-secret"}
	s := &Server{hubs: &Hubs{dir: dir, open: map[string]*Hub{}}, github: github}
	defer s.hubs.close()
	app := httptest.NewServer(s.handler(http.NotFoundHandler()))
	defer app.Close()
	greg := newBrowser(t, app.URL)
	greg.send("POST", "/api/spaces", `{"spaceName":"Ours","name":"Greg"}`, 200, nil)

	state := greg.follow("/api/github/start").Query().Get("state")
	to := greg.follow("/api/github/back?code=signed-in&state=" + state)
	if to.Path != "/apps/cowork-test/installations/new" {
		t.Fatal(to)
	}
	to = greg.follow("/api/github/installed?setup_action=request&state=" + to.Query().Get("state"))
	to = greg.follow("/api/github/back?code=signed-in&state=" + to.Query().Get("state"))
	if to.Path != "/pushes" {
		t.Fatal(to)
	}
	state = greg.follow("/api/github/start").Query().Get("state")
	if to = greg.follow("/api/github/back?code=bad&state=" + state); to.Query().Get("github") != "failed" {
		t.Error(to)
	}
}
