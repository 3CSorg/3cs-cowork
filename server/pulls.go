package main

import (
	"context"
	"log/slog"
	"net/http"
	"sync"
	"time"
)

// Pull is a pull request that a message can link to.
type Pull struct {
	Repo   string `json:"repo"`
	Number int64  `json:"number"`
	Title  string `json:"title"`
	State  string `json:"state"` // "open", "draft", "merged" or "closed"
	URL    string `json:"url"`
}

type pullList struct {
	pulls []Pull
	until time.Time
}

const maxPullRepos = 20

// listPulls sends the latest pull requests of the project's repos, for the message box to suggest.
func (s *Server) listPulls(w http.ResponseWriter, r *http.Request) error {
	h, _, _, err := s.member(r)
	if err != nil {
		return err
	}
	repos, err := ask(h, func(t *tx) ([]githubRepo, error) {
		return list(t, func(scan scanner) (repo githubRepo) {
			scan(&repo.ID, &repo.Installation, &repo.Name)
			return repo
		}, `SELECT github_id, installation_id, repo FROM sources WHERE github_id IS NOT NULL AND installation_id IS NOT NULL
			AND removed_at IS NULL ORDER BY id DESC LIMIT ?`, maxPullRepos), nil
	})
	if err != nil {
		return err
	}
	found := make([][]Pull, len(repos))
	var all sync.WaitGroup
	for i, repo := range repos {
		all.Go(func() { found[i] = s.github.pulls(r.Context(), repo) })
	}
	all.Wait()
	pulls := []Pull{}
	for _, some := range found {
		pulls = append(pulls, some...)
	}
	replyZipped(w, r, pulls)
	return nil
}

// pulls asks GitHub at most once a minute per repo, however many people are writing. A repo that fails is
// left out: these are only suggestions.
func (g *GitHub) pulls(ctx context.Context, repo githubRepo) []Pull {
	g.mu.Lock()
	known, ok := g.latest[repo.ID]
	g.mu.Unlock()
	if ok && time.Now().Before(known.until) {
		return known.pulls
	}
	var answer []struct {
		Number int64
		Title  string
		State  string
		Draft  bool
		Merged *string `json:"merged_at"`
	}
	token, err := g.token(ctx, repo.Installation, repo.ID)
	if err == nil {
		err = g.call(ctx, "GET", g.api+"/repos/"+repo.Name+"/pulls?state=all&sort=updated&direction=desc&per_page=50", token, nil, &answer)
	}
	if ctx.Err() != nil {
		return known.pulls
	}
	if err != nil {
		slog.Warn("could not list pull requests", "error", err)
	}
	pulls := []Pull{}
	for _, p := range answer {
		state := p.State
		switch {
		case p.Merged != nil:
			state = "merged"
		case p.Draft && state == "open":
			state = "draft"
		}
		pulls = append(pulls, Pull{repo.Name, p.Number, firstLine(p.Title), state, sprintf("https://github.com/%s/pull/%d", repo.Name, p.Number)})
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.latest == nil {
		g.latest = map[int64]pullList{}
	}
	g.latest[repo.ID] = pullList{pulls, time.Now().Add(time.Minute)}
	return pulls
}
