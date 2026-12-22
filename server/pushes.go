package main

import (
	"bytes"
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const keptCommits = 20
const maxPushCommits = 2048

var tooManyCommits = fail("push_commit_limit", 413, "A push delivery can contain at most 2,048 commits.")

var sha = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

// Decode only as many entries as we can keep. The enclosing Unmarshal already checked JSON syntax.
func pushArray(raw json.RawMessage) (*json.Decoder, error) {
	if len(raw) == 0 || string(raw) == "null" {
		raw = []byte("[]")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	if token, err := d.Token(); err != nil || token != json.Delim('[') {
		return nil, fail("bad_request", 400)
	}
	return d, nil
}

// parseGitHub reads a GitHub `push` webhook. It returns nil for tags, deletions and pushes without commits.
func parseGitHub(body []byte) (*Push, string, error) {
	var hook struct {
		Ref     string
		After   string
		Deleted bool
		Compare string
		Pusher  struct{ Name string }
		Commits json.RawMessage
	}
	if err := json.Unmarshal(body, &hook); err != nil {
		return nil, "", fail("bad_request", 400, "The body is not a GitHub push.")
	}
	branch, ok := strings.CutPrefix(hook.Ref, "refs/heads/")
	if !ok || hook.Deleted || !sha.MatchString(hook.After) {
		return nil, "", nil
	}
	if newLine.MatchString(branch) {
		return nil, "", fail("bad_request", 400)
	}
	push := &Push{Branch: clip(branch, 200), Pusher: firstLine(hook.Pusher.Name)}
	commits, err := pushArray(hook.Commits)
	if err != nil {
		return nil, "", err
	}
	for i := 0; commits.More(); i++ {
		if i >= maxPushCommits {
			return nil, "", tooManyCommits
		}
		var c struct {
			ID, Message              string
			Author                   struct{ Name string }
			Added, Modified, Removed json.RawMessage
		}
		if err := commits.Decode(&c); err != nil {
			return nil, "", fail("bad_request", 400)
		}
		if !sha.MatchString(c.ID) {
			continue
		}
		push.Commits = append(push.Commits, Commit{c.ID, firstLine(c.Author.Name), firstLine(c.Message)})
		for _, paths := range []json.RawMessage{c.Added, c.Modified, c.Removed} {
			if len(paths) == 0 || len(push.files) == keptFiles {
				continue
			}
			files, err := pushArray(paths)
			if err != nil {
				return nil, "", err
			}
			for len(push.files) < keptFiles && files.More() {
				var path string
				if err := files.Decode(&path); err != nil {
					return nil, "", fail("bad_request", 400)
				}
				push.files = append(push.files, path)
			}
		}
	}
	if len(push.Commits) == 0 {
		return nil, "", nil
	}
	push.Total = int64(len(push.Commits))
	slices.Reverse(push.Commits)
	push.Commits = push.Commits[:min(len(push.Commits), keptCommits)]
	if strings.HasPrefix(hook.Compare, "https://") {
		if len(hook.Compare) > 4096 {
			return nil, "", fail("push_url_limit", 413, "A push comparison link cannot exceed 4,096 bytes.")
		}
		push.URL = &hook.Compare
	}
	return push, hook.After, nil
}

// parseHook reads what public/push-hook.sh sends: branch, head commit, pusher and total on the first
// four lines, then one commit per line, newest first, with fields split by \x1f. Lines that start with
// \x1f are the files it touched.
func parseHook(body []byte) (*Push, string, error) {
	lines := strings.SplitN(string(body), "\n", 5)
	if len(lines) < 4 || lines[0] == "" || newLine.MatchString(lines[0]) || !sha.MatchString(lines[1]) {
		return nil, "", fail("bad_request", 400, "The push hook sent something unreadable.")
	}
	push := &Push{Branch: clip(lines[0], 200), Pusher: firstLine(lines[2])}
	if len(lines) == 4 {
		return nil, "", nil
	}
	for line := range strings.SplitSeq(lines[4], "\n") {
		if file, ok := strings.CutPrefix(line, "\x1f"); ok && file != "" {
			if len(push.files) < keptFiles {
				push.files = append(push.files, file)
			}
			continue
		}
		part := strings.SplitN(line, "\x1f", 3)
		if len(part) == 3 && sha.MatchString(part[0]) {
			if len(push.Commits) >= maxPushCommits {
				return nil, "", tooManyCommits
			}
			push.Commits = append(push.Commits, Commit{part[0], firstLine(part[1]), firstLine(part[2])})
		}
	}
	if len(push.Commits) == 0 {
		return nil, "", nil
	}
	total, _ := strconv.ParseInt(lines[3], 10, 64)
	push.Total = max(int64(len(push.Commits)), total)
	push.Commits = push.Commits[:min(len(push.Commits), keptCommits)]
	return push, lines[1], nil
}

var repoName = regexp.MustCompile(`(?i)^[a-z0-9][a-z0-9-]{0,38}/[a-z0-9_.-]{1,100}$`)

// parseActivity reads the summary scripts/github.mjs sends.
func parseActivity(body []byte, repo string) (*GitHubActivity, error) {
	if len(body) > 32000 {
		return nil, fail("too_long", 413)
	}
	var in struct {
		Repo string
		GitHubActivity
	}
	in.Commits, in.Threads = []Commit{}, []GitHubThread{}
	bad := fail("bad_request", 400, "Expected GitHub activity for this exact owner/repository.")
	if err := json.Unmarshal(body, &in); err != nil {
		return nil, bad
	}
	line := func(s string) bool { return length(s) <= 200 && !newLine.MatchString(s) }
	ok := repoName.MatchString(in.Repo) && strings.EqualFold(in.Repo, repo) &&
		strings.Trim(in.Repo[strings.Index(in.Repo, "/")+1:], ".") != "" &&
		len(in.Commits) <= 10 && len(in.Threads) <= 10
	for _, c := range in.Commits {
		ok = ok && len(c.SHA) == 40 && sha.MatchString(c.SHA) && line(c.Author) && line(c.Message)
	}
	for _, th := range in.Threads {
		ok = ok && th.Number > 0 && line(th.Title) && (th.Kind == "pull" || th.Kind == "issues")
	}
	if !ok {
		return nil, bad
	}
	in.SyncedAt = now()
	return &in.GitHubActivity, nil
}

// receive takes a signed delivery from GitHub, the local push hook or the GitHub CLI script.
func (h *Hub) receive(sourceID int64, body []byte, header func(string) string) error {
	type sourceInfo struct{ repo, secret string }
	read := func(t *tx) (sourceInfo, error) {
		source, ok := first(t, func(scan scanner) (s sourceInfo) {
			scan(&s.repo, &s.secret)
			return s
		}, "SELECT repo, secret FROM sources WHERE id = ? AND removed_at IS NULL", sourceID)
		if !ok {
			return source, fail("bad_signature", 401)
		}
		return source, nil
	}
	source, err := ask(h, read)
	if err != nil {
		return err
	}
	if !validSignature(source.secret, body, header("X-Hub-Signature-256")) {
		return fail("bad_signature", 401)
	}
	// Authentication and parsing run outside the project lock. Check the source again before writing.
	save := func(write func(*tx) error) error {
		return h.do(func(t *tx) error {
			if current, err := read(t); err != nil || current != source {
				return fail("bad_signature", 401)
			}
			return write(t)
		})
	}
	if header("X-Cowork-Github") == "1" {
		activity, err := parseActivity(body, source.repo)
		if err != nil {
			return err
		}
		return save(func(t *tx) error { t.saveActivity(sourceID, activity); return nil })
	}
	parse := parseGitHub
	if header("X-Cowork-Push") == "1" {
		parse = parseHook
	} else if header("X-Github-Event") != "push" {
		return nil // GitHub's "ping", for example
	}
	push, head, err := parse(body)
	if err != nil || push == nil {
		return err
	}
	return save(func(t *tx) error { return t.savePush(sourceID, push, head) })
}

// dropOldPushes keeps the feed from growing forever. Git has the whole history anyway.
func (t *tx) dropOldPushes(keep int) {
	last, ok := value[int64](t, "SELECT id FROM pushes ORDER BY id DESC LIMIT 1 OFFSET ?", keep)
	if !ok {
		return
	}
	t.exec("DELETE FROM push_files WHERE push_id <= ?", last)
	t.exec("DELETE FROM pushes WHERE id <= ?", last)
}

func (t *tx) savePush(sourceID int64, push *Push, head string) error {
	// The same push can arrive from both GitHub and the local hook; keep the first.
	id, isNew := value[int64](t, `INSERT INTO pushes (source_id, branch, head, pusher, commits, total, url, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`,
		sourceID, push.Branch, head, push.Pusher, toJSON(push.Commits), push.Total, push.URL, now())
	if !isNew {
		id, _ = value[int64](t, "SELECT id FROM pushes WHERE source_id = ? AND branch = ? AND head = ?", sourceID, push.Branch, head)
	}
	if err := t.insertFiles(id, push.files); err != nil { // Either delivery may be the one that knows them.
		return err
	}
	if isNew {
		t.dropOldPushes(maxPushes)
		saved, err := t.push(id)
		if err != nil {
			return err
		}
		t.broadcast(event{"type": "push", "push": saved})
	}
	return nil
}

// pushes lists the push feed, newest first. A nil owner means everyone's repos.
func (t *tx) pushes(before int64, limit int, owner *int64) []Push {
	return list(t, func(scan scanner) (p Push) {
		var commits string
		scan(&p.ID, &p.SourceID, &p.Repo, &p.Branch, &p.Pusher, &p.OwnerID, &commits, &p.Total, &p.URL, &p.CreatedAt)
		p.Commits = fromJSON[[]Commit](commits)
		return p
	}, `SELECT p.id, p.source_id, s.repo, p.branch, p.pusher, s.owner_id, p.commits, p.total, p.url, p.created_at
		FROM pushes p JOIN sources s ON s.id = p.source_id
		WHERE p.id < ?1 AND (?2 IS NULL OR s.owner_id = ?2) ORDER BY p.id DESC LIMIT ?3`, before, owner, limit)
}

func (t *tx) push(id int64) (Push, error) {
	if id < newest {
		if found := t.pushes(id+1, 1, nil); len(found) > 0 && found[0].ID == id {
			return found[0], nil
		}
	}
	return Push{}, fail("not_found", 404, sprintf("There is no push %d.", id))
}

func (t *tx) sources() []PushSource {
	return list(t, func(scan scanner) (s PushSource) {
		var snapshot *string
		scan(&s.ID, &s.Repo, &s.OwnerID, &s.Linked, &snapshot)
		if snapshot != nil {
			s.GitHub = fromJSON[*GitHubActivity](*snapshot)
		}
		return s
	}, `SELECT s.id, s.repo, s.owner_id, s.github_id IS NOT NULL, g.snapshot FROM sources s
		LEFT JOIN github_activity g ON s.id = g.source_id WHERE s.removed_at IS NULL ORDER BY s.repo`)
}

type newSource struct {
	Source PushSource `json:"source"`
	Secret string     `json:"secret"`
}

func (t *tx) createSource(me Member, repo string) newSource {
	secret := randomID(40)
	id := t.insert("INSERT INTO sources (repo, secret, owner_id) VALUES (?, ?, ?)", repo, secret, me.ID)
	t.broadcast(event{"type": "sources", "sources": t.sources()})
	return newSource{PushSource{ID: id, Repo: repo, OwnerID: me.ID}, secret}
}

func (t *tx) removeSource(me Member, id int64) error {
	owner, ok := value[int64](t, "SELECT owner_id FROM sources WHERE id = ? AND removed_at IS NULL", id)
	if !ok {
		return fail("not_found", 404)
	}
	if owner != me.ID && !me.IsAdmin {
		return fail("forbidden", 403)
	}
	t.exec("DELETE FROM github_activity WHERE source_id = ?", id)
	t.exec("UPDATE sources SET removed_at = ? WHERE id = ?", now(), id)
	t.broadcast(event{"type": "sources", "sources": t.sources()})
	return nil
}
