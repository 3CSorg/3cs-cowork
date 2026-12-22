package main

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// GitHub connects repos through a GitHub App that belongs to this server. Whoever made a
// project creates it once, from the app. After that, anyone signs in on GitHub and picks repos, and GitHub
// reports every push by itself.
//
// Keep the sign-in in memory for five minutes to recheck access when connecting.
type GitHub struct {
	file string // The app's secrets. Not a .db file, as those are projects.
	web  string
	api  string

	mu     sync.Mutex
	app    *githubApp
	visits map[string]visit   // People who are on GitHub right now, by the state they come back with.
	repos  map[string]found   // What each account can connect.
	latest map[int64]pullList // Pull requests, by repo.
}

type githubApp struct {
	ID            int64  `json:"id"`
	Slug          string `json:"slug"`
	ClientID      string `json:"client_id"`
	ClientSecret  string `json:"client_secret"`
	WebhookSecret string `json:"webhook_secret"`
	PEM           string `json:"pem"`
}

type visit struct {
	account, project string
	creating         bool // Creating the app, rather than picking repos.
	installed        bool // Has already been asked which repos to share.
	until            time.Time
}

type found struct {
	token string
	repos []githubRepo
	until time.Time
}

type githubRepo struct {
	ID           int64  `json:"id"`
	Name         string `json:"full_name"`
	Private      bool   `json:"private"`
	PushedAt     string `json:"pushed_at"`
	Installation int64  `json:"-"`
}

const visitLasts = time.Hour

func openGitHub(file string) (*GitHub, error) {
	g := &GitHub{file: file, web: "https://github.com", api: "https://api.github.com",
		visits: map[string]visit{}, repos: map[string]found{}}
	saved, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return g, nil
	}
	if err == nil {
		err = json.Unmarshal(saved, &g.app)
	}
	return g, err
}

func (g *GitHub) current() *githubApp {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.app
}

func (g *GitHub) save(app *githubApp) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.app != nil {
		return fail("forbidden", 403, "This server already has its GitHub App.")
	}
	if err := os.WriteFile(g.file+".new", []byte(toJSON(app)), 0o600); err != nil {
		return err
	}
	if err := os.Rename(g.file+".new", g.file); err != nil {
		return err
	}
	g.app = app
	return nil
}

func (g *GitHub) leave(v visit) (state string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for state, old := range g.visits {
		if time.Now().After(old.until) {
			delete(g.visits, state)
		}
	}
	state = randomID(32)
	v.until = time.Now().Add(visitLasts)
	g.visits[state] = v
	return state
}

// back finds the visit someone returns from. Each one works once, and only for whoever started it.
func (g *GitHub) back(state, account string) (visit, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	v, ok := g.visits[state]
	if !ok || v.account != account || time.Now().After(v.until) {
		return visit{}, false
	}
	delete(g.visits, state)
	return v, true
}

func (g *GitHub) remember(account string, repos found) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for account, old := range g.repos {
		if time.Now().After(old.until) {
			delete(g.repos, account)
		}
	}
	const lifetime = 5 * time.Minute
	repos.until = time.Now().Add(lifetime)
	g.repos[account] = repos
	time.AfterFunc(lifetime, func() {
		g.mu.Lock()
		defer g.mu.Unlock()
		if time.Now().After(g.repos[account].until) {
			delete(g.repos, account)
		}
	})
}

// reposOf returns an empty result when that person has to sign in on GitHub again.
func (g *GitHub) reposOf(account string) found {
	g.mu.Lock()
	defer g.mu.Unlock()
	f, ok := g.repos[account]
	if !ok || time.Now().After(f.until) {
		return found{}
	}
	return f
}

// ---------- asking GitHub ----------

type githubStatus struct {
	status int
	path   string
}

func (e githubStatus) Error() string { return sprintf("GitHub answered %d to %s", e.status, e.path) }

func isStatus(err error, statuses ...int) bool {
	var e githubStatus
	return errors.As(err, &e) && slices.Contains(statuses, e.status)
}

// githubFailed logs what GitHub said and tells the person in simpler words.
func githubFailed(err error) error {
	if _, ours := asError(err); err == nil || ours {
		return err
	}
	slog.Warn("github", "error", err)
	return fail("github_failed", 502, "GitHub did not answer as expected.")
}

var githubClient = &http.Client{Timeout: 10 * time.Second}

func (g *GitHub) call(ctx context.Context, method, address, token string, body, into any) error {
	var sent io.Reader
	if body != nil {
		sent = strings.NewReader(toJSON(body))
	}
	r, err := http.NewRequestWithContext(ctx, method, address, sent)
	if err != nil {
		return err
	}
	r.Header.Set("Accept", "application/json")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("User-Agent", "3cs-cowork")
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	response, err := githubClient.Do(r)
	if err != nil {
		// Its text would hold the whole address, which can contain a one-time code.
		if e := new(url.Error); errors.As(err, &e) {
			err = e.Err
		}
		return err
	}
	defer response.Body.Close()
	if response.StatusCode >= 300 {
		return githubStatus{response.StatusCode, method + " " + r.URL.Host}
	}
	return json.NewDecoder(io.LimitReader(response.Body, 20<<20)).Decode(into)
}

// token signs in as the app, for one repo.
func (g *GitHub) token(ctx context.Context, installation, repo int64) (string, error) {
	app := g.current()
	if app == nil {
		return "", fail("not_found", 404)
	}
	block, _ := pem.Decode([]byte(app.PEM))
	if block == nil {
		return "", errors.New("the GitHub App has no readable key")
	}
	key, err := x509.ParsePKCS1PrivateKey(block.Bytes)
	if err != nil {
		return "", err
	}
	part := func(v any) string { return base64.RawURLEncoding.EncodeToString([]byte(toJSON(v))) }
	at := time.Now().Unix()
	jwt := part(map[string]string{"alg": "RS256", "typ": "JWT"}) + "." +
		part(map[string]any{"iat": at - 60, "exp": at + 540, "iss": sprintf("%d", app.ID)})
	sum := sha256.Sum256([]byte(jwt))
	signature, err := rsa.SignPKCS1v15(nil, key, crypto.SHA256, sum[:])
	if err != nil {
		return "", err
	}
	jwt += "." + base64.RawURLEncoding.EncodeToString(signature)
	var made struct{ Token string }
	err = g.call(ctx, "POST", sprintf("%s/app/installations/%d/access_tokens", g.api, installation), jwt,
		map[string]any{"repository_ids": []int64{repo}}, &made)
	return made.Token, err
}

// activity reads the latest commits and the open issues and pull requests.
func (g *GitHub) activity(ctx context.Context, repo githubRepo) (*GitHubActivity, error) {
	token, err := g.token(ctx, repo.Installation, repo.ID)
	if err != nil {
		return nil, err
	}
	var commits []struct {
		SHA    string
		Commit struct {
			Message string
			Author  struct{ Name string }
		}
	}
	base := g.api + "/repos/" + repo.Name
	err = g.call(ctx, "GET", base+"/commits?per_page=10", token, nil, &commits)
	if err != nil && !isStatus(err, 409) { // The repo is empty.
		return nil, err
	}
	var threads []struct {
		Number int64
		Title  string
		Pull   any `json:"pull_request"`
	}
	err = g.call(ctx, "GET", base+"/issues?state=open&sort=updated&per_page=10", token, nil, &threads)
	if err != nil && !isStatus(err, 404, 410) { // Issues are turned off.
		return nil, err
	}
	activity := &GitHubActivity{SyncedAt: now(), Commits: []Commit{}, Threads: []GitHubThread{}}
	for _, c := range commits {
		activity.Commits = append(activity.Commits, Commit{c.SHA, firstLine(c.Commit.Author.Name), firstLine(c.Commit.Message)})
	}
	for _, th := range threads {
		kind := "issues"
		if th.Pull != nil {
			kind = "pull"
		}
		activity.Threads = append(activity.Threads, GitHubThread{th.Number, firstLine(th.Title), kind})
	}
	return activity, nil
}

// reposFor lists what the person who just came back with this code shares with the app.
func (g *GitHub) reposFor(ctx context.Context, code string) (found, error) {
	app := g.current()
	if app == nil {
		return found{}, fail("not_found", 404)
	}
	var signedIn struct {
		Token string `json:"access_token"`
		Error string
	}
	err := g.call(ctx, "POST", g.web+"/login/oauth/access_token", "", map[string]string{
		"client_id": app.ClientID, "client_secret": app.ClientSecret, "code": code}, &signedIn)
	if err == nil && signedIn.Token == "" {
		err = errors.New("GitHub refused the sign-in: " + signedIn.Error)
	}
	if err != nil {
		return found{}, err
	}
	repos, err := g.sharedRepos(ctx, signedIn.Token)
	return found{repos: repos, token: signedIn.Token}, err
}

func (g *GitHub) sharedRepos(ctx context.Context, token string) ([]githubRepo, error) {
	const perPage = 100
	repos := []githubRepo{}
	for page := 1; ; page++ {
		var installed struct{ Installations []struct{ ID int64 } }
		address := sprintf("%s/user/installations?per_page=%d&page=%d", g.api, perPage, page)
		if err := g.call(ctx, "GET", address, token, nil, &installed); err != nil {
			return nil, err
		}
		for _, installation := range installed.Installations {
			for page := 1; ; page++ {
				var shared struct{ Repositories []githubRepo }
				address := sprintf("%s/user/installations/%d/repositories?per_page=%d&page=%d", g.api, installation.ID, perPage, page)
				if err := g.call(ctx, "GET", address, token, nil, &shared); err != nil {
					return nil, err
				}
				for _, repo := range shared.Repositories {
					repo.Installation = installation.ID
					repos = append(repos, repo)
				}
				if len(shared.Repositories) < perPage {
					break
				}
			}
		}
		if len(installed.Installations) < perPage {
			break
		}
	}
	slices.SortStableFunc(repos, func(a, b githubRepo) int { return strings.Compare(b.PushedAt, a.PushedAt) })
	return repos, nil
}

// ---------- going to GitHub and back ----------

// address is where people open the app, for the links GitHub sends them back to.
func (s *Server) address(r *http.Request) string {
	switch {
	case s.publicURL != "":
		return s.publicURL
	case s.devOrigin != "":
		return s.devOrigin
	case r.Header.Get("X-Forwarded-Proto") == "https":
		return "https://" + r.Host
	}
	return "http://" + r.Host
}

// member checks that the request comes from someone in the project it is for.
func (s *Server) member(r *http.Request) (h *Hub, me Member, account string, err error) {
	h, enter, err := s.enter(r)
	if err != nil {
		return nil, me, "", err
	}
	if me, err = ask(h, enter); err != nil {
		return nil, me, "", err
	}
	home, first, err := s.account(r)
	return h, me, accountName(home, first), err
}

func (s *Server) githubState(w http.ResponseWriter, r *http.Request) error {
	_, _, account, err := s.member(r)
	if err != nil {
		return err
	}
	type choice struct {
		ID      int64  `json:"id"`
		Name    string `json:"name"`
		Private bool   `json:"private"`
	}
	var choices []choice // null: sign in on GitHub first.
	if repos := s.github.reposOf(account).repos; repos != nil {
		choices = []choice{}
		for _, repo := range repos {
			choices = append(choices, choice{repo.ID, repo.Name, repo.Private})
		}
	}
	reply(w, map[string]any{"ready": s.github.current() != nil, "repos": choices}, nil)
	return nil
}

// githubSetup describes the app for GitHub to create. The person confirms it there. Whoever creates it
// can read every repo people share with it, so this is for whoever made the project: online, that already
// took the setup code.
func (s *Server) githubSetup(w http.ResponseWriter, r *http.Request) error {
	h, me, account, err := s.member(r)
	if err != nil {
		return err
	}
	if !me.IsAdmin {
		return fail("forbidden", 403, "Only the person who made the project can do this.")
	}
	if s.github.current() != nil {
		return fail("forbidden", 403, "This server already has its GitHub App.")
	}
	base := s.address(r)
	u, err := url.Parse(base)
	if err != nil {
		return err
	}
	manifest := map[string]any{
		"name":                clip("Cowork "+u.Hostname(), 34), // GitHub's limit
		"url":                 base,
		"description":         "Shows pushes, issues and pull requests in 3CS Cowork.",
		"public":              true, // Otherwise only repos of its creator could be connected.
		"redirect_url":        base + "/api/github/created",
		"callback_urls":       []string{base + "/api/github/back"},
		"setup_url":           base + "/api/github/installed",
		"setup_on_update":     true,
		"default_permissions": map[string]string{"contents": "read", "issues": "read", "pull_requests": "read"},
	}
	if u.Scheme == "https" { // GitHub cannot reach an app that only runs on someone's computer.
		manifest["hook_attributes"] = map[string]any{"url": base + "/hooks/github", "active": true}
		manifest["default_events"] = []string{"push", "issues", "pull_request"}
	}
	state := s.github.leave(visit{account: account, project: h.id, creating: true})
	reply(w, map[string]string{
		"url": s.github.web + "/settings/apps/new?state=" + state, "manifest": toJSON(manifest)}, nil)
	return nil
}

// githubStart sends the browser to GitHub, to sign in or to share more repos.
func (s *Server) githubStart(w http.ResponseWriter, r *http.Request) error {
	h, _, account, err := s.member(r)
	if err != nil {
		return err
	}
	if s.github.current() == nil {
		return fail("not_found", 404)
	}
	v := visit{account: account, project: h.id}
	if r.URL.Query().Has("share") {
		s.askToInstall(w, r, v)
	} else {
		s.askToSignIn(w, r, v)
	}
	return nil
}

func (s *Server) askToSignIn(w http.ResponseWriter, r *http.Request, v visit) {
	query := url.Values{"client_id": {s.github.current().ClientID}, "state": {s.github.leave(v)},
		"redirect_uri": {s.address(r) + "/api/github/back"}}
	http.Redirect(w, r, s.github.web+"/login/oauth/authorize?"+query.Encode(), http.StatusSeeOther)
}

func (s *Server) askToInstall(w http.ResponseWriter, r *http.Request, v visit) {
	v.installed = true
	http.Redirect(w, r, s.github.web+"/apps/"+url.PathEscape(s.github.current().Slug)+"/installations/new?state="+
		s.github.leave(v), http.StatusSeeOther)
}

// fromGitHub wraps the pages GitHub sends people back to. They end in the app, even when something fails.
func (s *Server) fromGitHub(f func(w http.ResponseWriter, r *http.Request, account string) (project string, err error)) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		home, me, err := s.account(r)
		if err != nil {
			http.Redirect(w, r, s.address(r)+"/", http.StatusSeeOther)
			return nil
		}
		project, err := f(w, r, accountName(home, me))
		if project == "" && err == nil {
			return nil // It went somewhere else.
		}
		query := url.Values{"github": {"repos"}}
		if err != nil {
			githubFailed(err)
			query.Set("github", "failed")
		}
		if project != "" {
			query.Set("project", project)
		}
		http.Redirect(w, r, s.address(r)+"/pushes?"+query.Encode(), http.StatusSeeOther)
		return nil
	}
}

var errVisit = fail("bad_request", 400, "This visit to GitHub is over. Start again from the app.")

func (s *Server) githubCreated(w http.ResponseWriter, r *http.Request, account string) (string, error) {
	v, ok := s.github.back(r.URL.Query().Get("state"), account)
	if !ok || !v.creating {
		return v.project, errVisit
	}
	app := &githubApp{}
	address := s.github.api + "/app-manifests/" + url.PathEscape(r.URL.Query().Get("code")) + "/conversions"
	err := s.github.call(r.Context(), "POST", address, "", nil, app)
	if err == nil && (app.ID == 0 || app.Slug == "" || app.ClientID == "" || app.PEM == "") {
		err = errors.New("GitHub did not describe the app it created")
	}
	if err == nil {
		err = s.github.save(app)
	}
	if err != nil {
		return v.project, err
	}
	s.askToInstall(w, r, visit{account: account, project: v.project})
	return "", nil
}

// githubInstalled: the person chose which repos to share. GitHub says so in the address, which anyone
// can make up, so this ignores it and asks GitHub who they are.
func (s *Server) githubInstalled(w http.ResponseWriter, r *http.Request, account string) (string, error) {
	if s.github.current() == nil {
		return "", errVisit
	}
	v, ok := s.github.back(r.URL.Query().Get("state"), account)
	if !ok {
		// They changed the list from GitHub's own settings. The home project will do.
		v.project, _, _ = strings.Cut(account, ":")
	}
	s.askToSignIn(w, r, visit{account: account, project: v.project, installed: true})
	return "", nil
}

func (s *Server) githubBack(w http.ResponseWriter, r *http.Request, account string) (string, error) {
	query := r.URL.Query()
	v, ok := s.github.back(query.Get("state"), account)
	if !ok || v.creating {
		return v.project, errVisit
	}
	if query.Get("error") != "" {
		return v.project, nil // They chose not to.
	}
	repos, err := s.github.reposFor(r.Context(), query.Get("code"))
	if err != nil {
		return v.project, err
	}
	if len(repos.repos) == 0 && !v.installed {
		s.askToInstall(w, r, v)
		return "", nil
	}
	s.github.remember(account, repos)
	return v.project, nil
}

// ---------- connected repos ----------

func (s *Server) connectRepo(w http.ResponseWriter, r *http.Request) error {
	h, _, account, err := s.member(r)
	if err != nil {
		return err
	}
	body, err := readBody(w, r)
	if err != nil {
		return err
	}
	choice := s.github.reposOf(account)
	matches := func(repo githubRepo) bool { return repo.ID == body.number("repo") }
	denied := fail("forbidden", 403, "Sign in on GitHub again to connect this repo.")
	if !slices.ContainsFunc(choice.repos, matches) {
		return denied
	}
	repos, err := s.github.sharedRepos(r.Context(), choice.token)
	if isStatus(err, 401, 403) {
		return denied
	}
	if err != nil {
		return githubFailed(err)
	}
	i := slices.IndexFunc(repos, matches)
	if i < 0 {
		return denied
	}
	activity, err := s.github.activity(r.Context(), repos[i])
	if err != nil {
		return githubFailed(err)
	}
	// Check again who is asking: GitHub took a moment.
	_, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	err = h.do(func(t *tx) error {
		me, err := enter(t)
		if err == nil {
			t.saveActivity(t.linkRepo(me, repos[i]), activity)
		}
		return err
	})
	if err == nil {
		reply(w, done, nil)
	}
	return err
}

func (s *Server) refreshRepo(w http.ResponseWriter, r *http.Request) error {
	h, _, _, err := s.member(r)
	if err != nil {
		return err
	}
	id := pathNumber(r, "id")
	repo, err := ask(h, func(t *tx) (githubRepo, error) {
		repo, ok := first(t, func(scan scanner) (repo githubRepo) {
			scan(&repo.ID, &repo.Installation, &repo.Name)
			return repo
		}, "SELECT github_id, installation_id, repo FROM sources WHERE id = ? AND github_id IS NOT NULL AND removed_at IS NULL", id)
		if !ok {
			return repo, fail("not_found", 404)
		}
		// Reserve the project's turn before contacting GitHub, even if the request later fails.
		last, _ := value[int64](t, "SELECT value FROM meta WHERE key = 'github_refresh'")
		at := now()
		if at-last < time.Minute.Milliseconds() {
			return repo, fail("refresh_limit", 429)
		}
		t.exec("INSERT OR REPLACE INTO meta (key, value) VALUES ('github_refresh', ?)", at)
		return repo, nil
	})
	if err != nil {
		return err
	}
	activity, err := s.github.activity(r.Context(), repo)
	if err != nil {
		return githubFailed(err)
	}
	err = h.do(func(t *tx) error { t.saveActivity(id, activity); return nil })
	if err == nil {
		reply(w, done, nil)
	}
	return err
}

// linkRepo connects a repo, or takes over the one somebody connected by hand under the same name.
func (t *tx) linkRepo(me Member, repo githubRepo) int64 {
	id, ok := value[int64](t, `SELECT id FROM sources WHERE removed_at IS NULL AND
		(github_id = ?1 OR (github_id IS NULL AND repo = ?2 COLLATE NOCASE)) ORDER BY github_id IS NULL, id LIMIT 1`, repo.ID, repo.Name)
	if !ok {
		id = t.createSource(me, repo.Name).Source.ID
	} else {
		t.exec("UPDATE sources SET owner_id=?, secret=? WHERE id=? AND github_id IS NULL", me.ID, randomID(40), id)
	}
	t.exec("UPDATE sources SET repo = ?, github_id = ?, installation_id = ? WHERE id = ?", repo.Name, repo.ID, repo.Installation, id)
	return id
}

// saveActivity does nothing for a repo that was disconnected meanwhile.
func (t *tx) saveActivity(sourceID int64, activity *GitHubActivity) {
	t.exec(`INSERT OR REPLACE INTO github_activity (source_id, snapshot)
		SELECT id, ? FROM sources WHERE id = ? AND removed_at IS NULL`, toJSON(activity), sourceID)
	t.broadcast(event{"type": "sources", "sources": t.sources()})
}

var (
	hookSignature = regexp.MustCompile(`^sha256=[0-9a-fA-F]{64}$`)
	hookSlots     = make(chan struct{}, 2)
)

// githubHook takes what GitHub reports about every connected repo, for all projects at once.
func (s *Server) githubHook(w http.ResponseWriter, r *http.Request) error {
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(time.Minute))
	app := s.github.current()
	signature := r.Header.Get("X-Hub-Signature-256")
	if app == nil || app.WebhookSecret == "" || !hookSignature.MatchString(signature) {
		return fail("bad_signature", 401)
	}
	const maxBody = 25 << 20 // GitHub's own limit
	if r.ContentLength > maxBody {
		return fail("too_long", 413)
	}
	// Most deliveries are small. Only big ones take turns, because GitHub does not send a refused one again.
	if r.ContentLength < 0 || r.ContentLength > 1<<20 {
		select {
		case hookSlots <- struct{}{}:
			defer func() { <-hookSlots }()
		default:
			return fail("busy", 503)
		}
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if errors.Is(err, os.ErrDeadlineExceeded) {
		return fail("timeout", 408)
	}
	if err != nil {
		return fail("too_long", 413)
	}
	if !validSignature(app.WebhookSecret, body, signature) {
		return fail("bad_signature", 401)
	}
	var hook struct {
		Action       string
		Repository   githubRepoName
		Installation struct{ ID int64 }
	}
	if err := json.Unmarshal(body, &hook); err != nil {
		return fail("bad_request", 400)
	}
	var push *Push
	var head string
	switch r.Header.Get("X-Github-Event") {
	case "push":
		if push, head, err = parseGitHub(body); err != nil {
			return err
		}
	case "issues", "pull_request":
		if !slices.Contains([]string{"opened", "edited", "closed", "reopened", "deleted", "transferred"}, hook.Action) {
			reply(w, done, nil)
			return nil
		}
	default:
		reply(w, done, nil)
		return nil
	}
	repo := githubRepo{ID: hook.Repository.ID, Name: hook.Repository.FullName, Installation: hook.Installation.ID}
	if repo.ID == 0 || repo.Installation == 0 || !repoName.MatchString(repo.Name) {
		return fail("bad_request", 400)
	}
	hubs, err := s.hubs.all()
	if err != nil {
		return err
	}
	connected := map[*Hub]int64{}
	for _, h := range hubs {
		err := h.do(func(t *tx) error {
			id, ok := value[int64](t, "SELECT id FROM sources WHERE github_id = ? AND removed_at IS NULL", repo.ID)
			if !ok {
				return nil
			}
			connected[h] = id
			t.exec("UPDATE sources SET repo = ?, installation_id = ? WHERE id = ?", repo.Name, repo.Installation, id)
			if push == nil {
				return nil
			}
			return t.savePush(id, push, head)
		})
		if err != nil {
			return err
		}
	}
	if len(connected) > 0 {
		// The push is saved, so a failure here only leaves the summary older until the next event.
		activity, err := s.github.activity(r.Context(), repo)
		if err != nil {
			githubFailed(err)
		} else {
			for h, id := range connected {
				if err := h.do(func(t *tx) error { t.saveActivity(id, activity); return nil }); err != nil {
					return err
				}
			}
		}
	}
	reply(w, done, nil)
	return nil
}

type githubRepoName struct {
	ID       int64  `json:"id"`
	FullName string `json:"full_name"`
}
