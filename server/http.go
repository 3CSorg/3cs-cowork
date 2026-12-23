package main

import (
	"compress/gzip"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
)

const cookieName = "cowork_session"

// Server is the whole app: the API, the agents' endpoint, webhooks and the web pages.
type Server struct {
	hubs      *Hubs
	github    *GitHub
	publicURL string // Where people open the app once it is online. Empty on a personal computer.
	setupCode string // Needed to create a project once the app is online.
	devOrigin string // `npm run dev` serves the web app from another port.
	uploads   uploadLinkList
}

// fields is a JSON object somebody sent.
type fields map[string]any

func (f fields) number(name string) int64 {
	n, _ := f[name].(float64)
	return int64(n)
}

var done = map[string]bool{"ok": true}

func (s *Server) handler(web http.Handler) http.Handler {
	mux := http.NewServeMux()
	handle := func(pattern string, f func(http.ResponseWriter, *http.Request) error) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			err := s.checkOrigin(r)
			if err == nil {
				err = f(w, r)
			}
			if err != nil {
				reply(w, nil, err)
			}
		})
	}
	handle("POST /api/spaces", s.createSpace)
	handle("POST /api/join", s.join)
	handle("POST /api/login", s.login)
	handle("POST /api/logout", s.logout)
	handle("GET /api/notifications", s.notificationSettings)
	handle("PUT /api/notifications/settings", s.notificationSettings)
	handle("POST /api/notifications", s.subscribe)
	handle("POST /api/notifications/remove", s.subscribe)
	handle("POST /api/key", s.replaceKey)
	handle("GET /api/projects", s.projects)
	handle("POST /api/projects", s.createProject)
	handle("POST /api/projects/join", s.joinProject)
	handle("GET /api/ws", s.live)
	handle("POST /hooks/{space}/{id}", s.hook)
	handle("POST /hooks/github", s.githubHook)
	handle("GET /api/github", s.githubState)
	handle("GET /api/pulls", s.listPulls)
	handle("POST /api/github/setup", s.githubSetup)
	handle("GET /api/github/start", s.githubStart)
	handle("GET /api/github/created", s.fromGitHub(s.githubCreated))
	handle("GET /api/github/installed", s.fromGitHub(s.githubInstalled))
	handle("GET /api/github/back", s.fromGitHub(s.githubBack))
	handle("POST /api/github/connect", s.connectRepo)
	handle("POST /api/sources/{id}/refresh", s.refreshRepo)
	handle("GET /api/members/{id}/avatar", s.picture(avatars))
	handle("GET /api/members/{id}/banner", s.picture(banners))
	handle("GET /api/rooms/{id}/picture", s.picture(roomPictures))
	handle("GET /api/rooms/{id}/background", s.picture(roomBackgrounds))
	handle("GET /api/icon", s.picture(icons)) // Without an ID, this is number 0.
	handle("GET /api/favorites", s.favorites)
	handle("PUT /api/favorites", s.favorites)
	handle("POST /api/rooms/{id}/files", s.upload)
	handle("GET /api/files/{id}", s.file)
	handle("POST /api/mockup-pictures", s.addMockupPicture)
	handle("GET /api/mockup-pictures/{id}", s.mockupPicture)
	handle("POST /api/agent-files/{link}", s.agentUpload)
	handle("/mcp", s.mcp)
	for pattern, f := range api {
		handle(pattern, s.inProject(f))
	}
	unknown := func(http.ResponseWriter, *http.Request) error { return fail("not_found", 404) }
	handle("/api/", unknown)
	handle("/hooks/", unknown)
	mux.Handle("/", web)
	return mux
}

func reply(w http.ResponseWriter, body any, err error) {
	status := http.StatusOK
	if err != nil {
		if e, ok := asError(err); ok {
			status, body = e.Status, map[string]string{"error": e.Code, "detail": e.Detail}
		} else {
			slog.Error("unexpected", "error", err)
			status, body = http.StatusInternalServerError, map[string]string{"error": "server_error"}
		}
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(body)
}

// replyZipped is reply for what can be long, such as a page of messages.
func replyZipped(w http.ResponseWriter, r *http.Request, body any) {
	data, err := json.Marshal(body)
	if err != nil || len(data) < 1024 || !acceptsZip(r) {
		reply(w, body, err)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(zip(data, gzip.DefaultCompression))
}

// ---------- the API of one project ----------

// call is a signed-in person's request to a project.
type call struct {
	*tx
	me   Member
	r    *http.Request
	body fields
}

func (c *call) id() int64  { return pathNumber(c.r, "id") }
func (c *call) rev() int64 { return pathNumber(c.r, "rev") }

// pathNumber is 0, which nothing has as its ID, when the path has something else there.
func pathNumber(r *http.Request, name string) int64 {
	n, _ := strconv.ParseInt(r.PathValue(name), 10, 64)
	return n
}

func (c *call) before() int64 {
	if n, err := strconv.ParseInt(c.r.URL.Query().Get("before"), 10, 64); err == nil && n > 0 {
		return n
	}
	return newest
}

var api = map[string]func(*call) (any, error){
	"GET /api/me": func(c *call) (any, error) { return c.bootstrap(c.me), nil },
	"PATCH /api/me": func(c *call) (any, error) {
		c.exec("UPDATE members SET lang = ? WHERE id = ?", asLang(c.body["lang"]), c.me.ID)
		return done, nil
	},

	"GET /api/rooms/{id}/messages": func(c *call) (any, error) {
		return c.readRoom(c.me, c.id(), c.before(), pageSize)
	},
	"POST /api/rooms/{id}/messages": func(c *call) (any, error) {
		files, err := c.fileIDs()
		if err != nil {
			return nil, err
		}
		body, err := text(c.body["body"], maxMessage, len(files) == 0)
		if err != nil {
			return nil, err
		}
		mode := "question"
		if c.body["mode"] == "lead" {
			mode = "lead"
		}
		var replyTo *int64
		if n := c.body.number("replyTo"); n != 0 {
			replyTo = &n
		}
		return c.say(c.me, c.id(), body, mode, replyTo, files)
	},
	"POST /api/rooms/{id}/read": func(c *call) (any, error) {
		return done, c.markRead(c.me, c.id(), c.body.number("messageId"))
	},
	"PATCH /api/messages/{id}": func(c *call) (any, error) {
		body, err := text(c.body["body"], maxMessage, false)
		if err != nil {
			return nil, err
		}
		return c.editMessage(c.me, c.id(), body)
	},
	"DELETE /api/messages/{id}": func(c *call) (any, error) { return c.deleteMessage(c.me, c.id()) },
	"PUT /api/messages/{id}/reactions": func(c *call) (any, error) {
		emoji, _ := c.body["emoji"].(string)
		on, ok := c.body["on"].(bool)
		if !ok {
			return nil, fail("bad_request", 400)
		}
		return c.react(c.me, c.id(), emoji, on)
	},
	"POST /api/messages/{id}/check": func(c *call) (any, error) {
		valid, ok := c.body["valid"].(bool)
		if !ok {
			return nil, fail("bad_request", 400)
		}
		return c.checkAnswer(c.me, c.id(), valid)
	},
	"GET /api/waiting": func(c *call) (any, error) { return c.waiting(c.me) },
	"GET /api/answers": func(c *call) (any, error) {
		return c.findAnswers(c.me, clip(c.r.URL.Query().Get("q"), maxMessage), 2)
	},
	"GET /api/search": func(c *call) (any, error) {
		q := clip(c.r.URL.Query().Get("q"), 200)
		docs := []DocSummary{}
		if strings.TrimSpace(q) != "" {
			docs = c.docs(q, false, nil)
		}
		return map[string]any{"messages": c.search(c.me, q, nil, nil), "docs": docs}, nil
	},
	"POST /api/rooms":     func(c *call) (any, error) { return c.createChannel(c.me, c.body) },
	"PUT /api/rooms/{id}": func(c *call) (any, error) { return c.editChannel(c.me, c.id(), c.body) },
	"PUT /api/rooms/{id}/picture": func(c *call) (any, error) {
		image, _ := c.body["image"].(string) // Never nil, which would remove it.
		return done, c.setRoomPicture(c.id(), roomPictures, image)
	},
	"DELETE /api/rooms/{id}/picture": func(c *call) (any, error) {
		return done, c.setRoomPicture(c.id(), roomPictures, nil)
	},
	"PUT /api/rooms/{id}/background": func(c *call) (any, error) {
		image, _ := c.body["image"].(string)
		return done, c.setRoomPicture(c.id(), roomBackgrounds, image)
	},
	"DELETE /api/rooms/{id}/background": func(c *call) (any, error) {
		return done, c.setRoomPicture(c.id(), roomBackgrounds, nil)
	},
	"POST /api/dms": func(c *call) (any, error) { return c.openDM(c.me, c.body.number("memberId")) },

	"POST /api/asks/{id}/cancel": func(c *call) (any, error) { return done, c.cancelAsk(c.me, c.id()) },
	"POST /api/asks/{id}/reply": func(c *call) (any, error) {
		body, err := text(c.body["body"], maxMessage, true)
		if err != nil {
			return nil, err
		}
		return c.replyInPerson(c.me, c.id(), body)
	},
	"POST /api/exchanges/{id}/extend": func(c *call) (any, error) { return done, c.extendExchange(c.me, c.id()) },
	"POST /api/exchanges/{id}/stop":   func(c *call) (any, error) { return done, c.stopExchange(c.me, c.id()) },

	"POST /api/agents": func(c *call) (any, error) { return c.createAgent(c.me, c.body) },
	"PUT /api/agents/{id}/name": func(c *call) (any, error) {
		return done, c.renameAgent(c.me, c.id(), c.body["name"])
	},
	"PUT /api/agents/{id}/color": func(c *call) (any, error) {
		return done, c.setColor(c.me, c.id(), c.body["color"])
	},
	"POST /api/agents/{id}/key": func(c *call) (any, error) {
		key, err := c.replaceAgentKey(c.me, c.id())
		return map[string]string{"key": key}, err
	},
	"POST /api/members/{id}/remove": func(c *call) (any, error) { return done, c.removeMember(c.me, c.id()) },
	"PUT /api/icon": func(c *call) (any, error) {
		image, _ := c.body["image"].(string) // Never nil, which would remove it.
		return done, c.setIcon(c.me, image)
	},
	"DELETE /api/works/{id}": func(c *call) (any, error) { return done, c.removeWork(c.me, c.id()) },
	"DELETE /api/icon":       func(c *call) (any, error) { return done, c.setIcon(c.me, nil) },
	"PUT /api/members/{id}/avatar": func(c *call) (any, error) {
		return done, c.setPicture(c.me, c.id(), avatars, c.body["image"])
	},
	"DELETE /api/members/{id}/avatar": func(c *call) (any, error) {
		return done, c.removePicture(c.me, c.id(), avatars)
	},
	"PUT /api/members/{id}/banner": func(c *call) (any, error) {
		return done, c.setPicture(c.me, c.id(), banners, c.body["image"])
	},
	"DELETE /api/members/{id}/banner": func(c *call) (any, error) {
		return done, c.removePicture(c.me, c.id(), banners)
	},
	"PUT /api/members/{id}/bio": func(c *call) (any, error) {
		return done, c.setBio(c.me, c.id(), c.body["bio"])
	},
	"POST /api/invites": func(c *call) (any, error) {
		return map[string]string{"code": c.createInvite(c.me)}, nil
	},

	"GET /api/tasks":         func(c *call) (any, error) { return c.tasks(), nil },
	"POST /api/tasks":        (*call).savedTask,
	"PATCH /api/tasks/{id}":  (*call).changedTask,
	"DELETE /api/tasks/{id}": func(c *call) (any, error) { return done, c.deleteTask(c.id()) },

	"GET /api/docs": func(c *call) (any, error) {
		q := c.r.URL.Query()
		var folder *string
		if q.Has("folder") {
			f := q.Get("folder")
			folder = &f
		}
		return c.docs(q.Get("q"), q.Has("archived"), folder), nil
	},
	"GET /api/docs/folders": func(c *call) (any, error) { return c.folders(), nil },
	"POST /api/docs": func(c *call) (any, error) {
		edit, err := c.docEdit()
		if err != nil {
			return nil, err
		}
		return c.createDoc(c.me, edit)
	},
	"GET /api/docs/{id}": func(c *call) (any, error) { return c.doc(c.id()) },
	"PUT /api/docs/{id}": func(c *call) (any, error) {
		edit, err := c.docEdit()
		if err != nil {
			return nil, err
		}
		return c.saveDoc(c.me, c.id(), c.body.number("baseRev"), edit)
	},
	"POST /api/docs/{id}/check":        func(c *call) (any, error) { return c.confirmDoc(c.me, c.id()) },
	"GET /api/docs/{id}/history":       func(c *call) (any, error) { return c.docHistory(c.id()) },
	"GET /api/docs/{id}/history/{rev}": func(c *call) (any, error) { return c.docRevision(c.id(), c.rev()) },
	"POST /api/docs/{id}/archive": func(c *call) (any, error) {
		return c.archiveDoc(c.id(), c.body["archived"] != false)
	},
	"POST /api/docs/{id}/here":           func(c *call) (any, error) { return done, c.hereInDoc(c.id()) },
	"GET /api/docs/{id}/comments":        func(c *call) (any, error) { return c.docComments(c.id()) },
	"POST /api/docs/{id}/comments":       (*call).addedDocComment,
	"POST /api/doc-comments/{id}/check":  (*call).checkedDocComment,
	"POST /api/doc-comments/{id}/accept": func(c *call) (any, error) { return c.acceptSuggestion(c.me, c.id()) },
	"DELETE /api/doc-comments/{id}":      func(c *call) (any, error) { return done, c.removeDocComment(c.me, c.id()) },

	"GET /api/mockups":                    func(c *call) (any, error) { return c.mockups(c.r.URL.Query().Has("archived")), nil },
	"POST /api/mockups":                   (*call).createdMockup,
	"GET /api/mockups/{id}":               func(c *call) (any, error) { return c.mockup(c.id()) },
	"PUT /api/mockups/{id}":               (*call).savedMockup,
	"GET /api/mockups/{id}/history":       func(c *call) (any, error) { return c.mockupHistory(c.id()) },
	"GET /api/mockups/{id}/history/{rev}": func(c *call) (any, error) { return c.mockupRevision(c.id(), c.rev()) },
	"POST /api/mockups/{id}/archive": func(c *call) (any, error) {
		return c.archiveMockup(c.id(), c.body["archived"] != false)
	},
	"GET /api/mockups/{id}/comments":       func(c *call) (any, error) { return c.mockupComments(c.id()) },
	"POST /api/mockups/{id}/comments":      (*call).addedMockupComment,
	"POST /api/mockup-comments/{id}/check": (*call).checkedMockupComment,
	"DELETE /api/mockup-comments/{id}":     func(c *call) (any, error) { return done, c.removeMockupComment(c.me, c.id()) },

	"GET /api/pushes": func(c *call) (any, error) { return c.pushes(c.before(), pushPage, nil), nil },
	"POST /api/sources": func(c *call) (any, error) {
		repo, err := singleLine(c.body["repo"], maxTitle, true)
		if err != nil {
			return nil, err
		}
		return c.createSource(c.me, repo), nil
	},
	"POST /api/sources/{id}/remove": func(c *call) (any, error) { return done, c.removeSource(c.me, c.id()) },
}

// fileIDs reads the files that go with a message.
func (c *call) fileIDs() ([]int64, error) {
	files, ok := c.body["files"].([]any)
	if !ok && c.body["files"] != nil {
		return nil, fail("bad_request", 400)
	}
	ids := []int64{}
	for _, file := range files {
		id, ok := file.(float64)
		if !ok {
			return nil, fail("bad_request", 400)
		}
		ids = append(ids, int64(id))
	}
	return ids, nil
}

func (c *call) docEdit() (edit docEdit, err error) {
	if edit.title, err = singleLine(c.body["title"], maxTitle, true); err != nil {
		return edit, err
	}
	if edit.body, err = markdown(c.body["body"]); err != nil {
		return edit, err
	}
	if folder, ok := c.body["folder"]; ok {
		name, err := singleLine(folder, maxFolder, false)
		if err != nil {
			return edit, err
		}
		edit.folder = &name
	}
	if covers, ok := c.body["covers"]; ok {
		paths, isList := covers.([]any)
		if !isList {
			return edit, fail("bad_request", 400)
		}
		edit.covers = &[]string{}
		for _, p := range paths {
			path, _ := p.(string)
			*edit.covers = append(*edit.covers, path)
		}
	}
	edit.live = c.body["live"] == true
	edit.anchors, err = asAnchors(c.body["anchors"])
	return edit, err
}

func (s *Server) inProject(f func(*call) (any, error)) func(http.ResponseWriter, *http.Request) error {
	return func(w http.ResponseWriter, r *http.Request) error {
		body, err := readBody(w, r)
		if err != nil {
			return err
		}
		h, enter, err := s.enter(r)
		if err != nil {
			return err
		}
		result, err := ask(h, func(t *tx) (any, error) {
			me, err := enter(t)
			if err != nil {
				return nil, err
			}
			return f(&call{t, me, r, body})
		})
		if err == nil {
			replyZipped(w, r, result)
		}
		return err
	}
}

func readBody(w http.ResponseWriter, r *http.Request) (fields, error) {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return nil, nil
	}
	var body fields
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(&body)
	if tooBig := new(http.MaxBytesError); errors.As(err, &tooBig) {
		return nil, fail("too_long", 413)
	}
	if err != nil || body == nil {
		return nil, fail("bad_request", 400, "The body is not a JSON object.")
	}
	return body, nil
}

// ---------- accounts ----------

// home finds the project an account started in, which holds its keys and its list of projects.
func (s *Server) home(key, kind string) (*Hub, error) {
	h, err := s.hubs.get(spaceOf(key))
	if err == nil && h == nil {
		err = badKey(kind)
	}
	return h, err
}

func sessionKey(r *http.Request) string {
	if c, err := r.Cookie(cookieName); err == nil {
		return c.Value
	}
	return ""
}

// account signs a request in, whatever project it is for.
func (s *Server) account(r *http.Request) (home *Hub, me Member, err error) {
	key := sessionKey(r)
	if home, err = s.home(key, "session"); err != nil {
		return nil, me, err
	}
	me, err = ask(home, func(t *tx) (Member, error) { return t.authenticate(key, "session") })
	return home, me, err
}

func accountName(home *Hub, me Member) string { return sprintf("%s:%d", home.id, me.ID) }

// enter finds the project a request is for, and how to check who is asking. The check runs in the
// same transaction as the request, so someone who was just removed gets nothing.
func (s *Server) enter(r *http.Request) (*Hub, func(*tx) (Member, error), error) {
	target := r.Header.Get("X-Project")
	if target == "" {
		target = r.URL.Query().Get("project")
	}
	key := sessionKey(r)
	if home := spaceOf(key); home != "" && (target == "" || target == home) {
		h, err := s.home(key, "session")
		return h, func(t *tx) (Member, error) {
			me, err := t.authenticate(key, "session")
			if err == nil && me.Removed {
				err = fail("forbidden", 403)
			}
			return me, err
		}, err
	}
	home, me, err := s.account(r)
	if err != nil {
		return nil, nil, err
	}
	projects, err := ask(home, func(t *tx) ([]string, error) { return t.projectIDs(me.ID), nil })
	if err != nil {
		return nil, nil, err
	}
	if !slices.Contains(projects, target) {
		return nil, nil, fail("forbidden", 403)
	}
	h, err := s.hubs.get(target)
	if err == nil && h == nil {
		err = fail("forbidden", 403)
	}
	return h, func(t *tx) (Member, error) {
		member, ok := t.linkedMember(accountName(home, me))
		if !ok {
			return member, fail("forbidden", 403)
		}
		return member, nil
	}, err
}

type keys struct{ Session, Key string }

func (t *tx) newKeys(memberID int64) keys {
	return keys{t.issue(memberID, "session"), t.issue(memberID, "key")}
}

func (s *Server) createSpace(w http.ResponseWriter, r *http.Request) error {
	body, err := readBody(w, r)
	if err != nil {
		return err
	}
	if err := s.checkSetupCode(r, body); err != nil {
		return err
	}
	var k keys
	_, err = s.hubs.create(func(t *tx) error {
		id, err := t.createSpace(body)
		if err == nil {
			k = t.newKeys(id)
		}
		return err
	})
	return s.signIn(w, r, k, err)
}

func (s *Server) join(w http.ResponseWriter, r *http.Request) error {
	body, err := readBody(w, r)
	if err != nil {
		return err
	}
	h, err := s.invitedTo(body)
	if err != nil {
		return err
	}
	k, err := ask(h, func(t *tx) (keys, error) {
		id, err := t.join(body)
		if err != nil {
			return keys{}, err
		}
		return t.newKeys(id), nil
	})
	return s.signIn(w, r, k, err)
}

func (s *Server) invitedTo(body fields) (*Hub, error) {
	space, _ := body["space"].(string)
	h, err := s.hubs.get(space)
	if err == nil && h == nil {
		err = fail("bad_invite", 403)
	}
	return h, err
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) error {
	body, err := readBody(w, r)
	if err != nil {
		return err
	}
	key, _ := body["key"].(string)
	key = strings.TrimSpace(key)
	home, err := s.home(key, "key")
	if err != nil {
		return err
	}
	session, err := ask(home, func(t *tx) (string, error) {
		me, err := t.authenticate(key, "key")
		if err != nil {
			return "", err
		}
		return t.issue(me.ID, "session"), nil
	})
	return s.signIn(w, r, keys{Session: session}, err)
}

// signIn moves the session key into a cookie scripts cannot read.
func (s *Server) signIn(w http.ResponseWriter, r *http.Request, k keys, err error) error {
	if err != nil {
		return err
	}
	// A browser can change accounts without explicitly signing out first.
	if previous := sessionKey(r); previous != "" && previous != k.Session {
		h, err := s.hubs.get(spaceOf(previous))
		if err != nil {
			return err
		}
		if h != nil {
			if err := h.do(func(t *tx) error {
				t.exec("DELETE FROM notifications WHERE session = ?", hash(previous))
				return nil
			}); err != nil {
				return err
			}
		}
	}
	s.setCookie(w, r, k.Session, sessionLifetime/1000)
	body := map[string]any{"ok": true}
	if k.Key != "" {
		body["key"] = k.Key
	}
	reply(w, body, nil)
	return nil
}

func (s *Server) setCookie(w http.ResponseWriter, r *http.Request, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: value, Path: "/", MaxAge: maxAge, HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: strings.HasPrefix(s.publicURL, "https://") || r.Header.Get("X-Forwarded-Proto") == "https",
	})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) error {
	home, me, err := s.account(r)
	if err != nil {
		return err
	}
	session := hash(sessionKey(r))
	projects, err := ask(home, func(t *tx) ([]string, error) {
		t.exec("DELETE FROM tokens WHERE hash = ?", session)
		return t.projectIDs(me.ID), nil
	})
	if err != nil {
		return err
	}
	s.closeSessions(append(projects, home.id), []string{session})
	s.setCookie(w, r, "", -1)
	reply(w, done, nil)
	return nil
}

func (s *Server) closeSessions(projects, sessions []string) {
	if len(sessions) == 0 {
		return
	}
	for _, id := range projects {
		if h, err := s.hubs.get(id); err == nil && h != nil {
			for _, session := range sessions {
				h.closeSession(session)
			}
		}
	}
}

func (s *Server) replaceKey(w http.ResponseWriter, r *http.Request) error {
	session := sessionKey(r)
	home, err := s.home(session, "session")
	if err != nil {
		return err
	}
	var projects, revoked []string
	key, err := ask(home, func(t *tx) (string, error) {
		me, err := t.authenticate(session, "session")
		if err != nil {
			return "", err
		}
		projects = append(t.projectIDs(me.ID), home.id)
		revoked = values[string](t, `DELETE FROM tokens WHERE member_id = ? AND kind = 'session'
			AND hash <> ? RETURNING hash`, me.ID, hash(session))
		t.exec("DELETE FROM notifications WHERE member_id = ?", me.ID)
		t.exec("DELETE FROM tokens WHERE member_id = ? AND kind = 'key'", me.ID)
		return t.issue(me.ID, "key"), nil
	})
	if err == nil {
		s.closeSessions(projects, revoked)
		reply(w, map[string]string{"key": key}, nil)
	}
	return err
}

func (s *Server) projects(w http.ResponseWriter, r *http.Request) error {
	home, me, err := s.account(r)
	if err != nil {
		return err
	}
	projects := []Project{}
	ids, err := ask(home, func(t *tx) ([]string, error) {
		if !me.Removed {
			projects = append(projects, t.summary(me))
		}
		return t.projectIDs(me.ID), nil
	})
	if err != nil {
		return err
	}
	for _, id := range ids {
		h, err := s.hubs.get(id)
		if err != nil {
			return err
		}
		if h == nil {
			continue
		}
		err = h.do(func(t *tx) error {
			// Check membership again before disclosing even a project's name.
			if member, ok := t.linkedMember(accountName(home, me)); ok {
				projects = append(projects, t.summary(member))
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	reply(w, projects, nil)
	return nil
}

func (s *Server) createProject(w http.ResponseWriter, r *http.Request) error {
	home, me, body, err := s.accountBody(w, r)
	if err != nil {
		return err
	}
	if err := s.checkSetupCode(r, body); err != nil {
		return err
	}
	h, err := s.hubs.create(func(t *tx) error {
		id, err := t.createSpace(body)
		if err == nil {
			t.link(accountName(home, me), id)
		}
		return err
	})
	if err != nil {
		return err
	}
	return s.addProject(w, home, me, h.id)
}

func (s *Server) joinProject(w http.ResponseWriter, r *http.Request) error {
	home, me, body, err := s.accountBody(w, r)
	if err != nil {
		return err
	}
	h, err := s.invitedTo(body)
	if err != nil {
		return err
	}
	if h == home {
		if me.Removed {
			return fail("forbidden", 403)
		}
		reply(w, map[string]string{"id": home.id}, nil)
		return nil
	}
	err = h.do(func(t *tx) error {
		account := accountName(home, me)
		if _, already := t.linkedMember(account); already {
			return nil
		}
		id, err := t.join(body)
		if err == nil {
			t.link(account, id)
		}
		return err
	})
	if err != nil {
		return err
	}
	return s.addProject(w, home, me, h.id)
}

func (s *Server) accountBody(w http.ResponseWriter, r *http.Request) (*Hub, Member, fields, error) {
	home, me, err := s.account(r)
	if err != nil {
		return nil, me, nil, err
	}
	body, err := readBody(w, r)
	if err == nil && body["name"] == nil {
		body["name"] = me.Name
	}
	return home, me, body, err
}

func (s *Server) addProject(w http.ResponseWriter, home *Hub, me Member, id string) error {
	err := home.do(func(t *tx) error {
		t.exec("INSERT OR IGNORE INTO account_projects (account_id, space) VALUES (?, ?)", me.ID, id)
		return nil
	})
	if err == nil {
		reply(w, map[string]string{"id": id}, nil)
	}
	return err
}

// ---------- who may ask ----------

// checkOrigin: browsers send Origin, and another site must not act with this one's cookie. Agents and
// webhooks send none.
func (s *Server) checkOrigin(r *http.Request) error {
	origin := r.Header.Get("Origin")
	if origin == "" || origin == s.publicURL || (s.devOrigin != "" && origin == s.devOrigin) {
		return nil
	}
	if u, err := url.Parse(origin); err == nil && u.Host != "" && u.Host == r.Host {
		return nil
	}
	return fail("bad_origin", 403)
}

// isLocal says whether the request comes from this computer, and not through a proxy or tunnel on it.
func (s *Server) isLocal(r *http.Request) bool {
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	from, _, _ := net.SplitHostPort(r.RemoteAddr)
	ip := net.ParseIP(from)
	return s.publicURL == "" && ip != nil && ip.IsLoopback() &&
		slices.Contains([]string{"localhost", "127.0.0.1", "[::1]", "::1"}, host) &&
		r.Header.Get("X-Forwarded-For") == "" && r.Header.Get("Forwarded") == ""
}

// checkSetupCode: online, only someone with the setup code can create a project. On this computer,
// anyone can.
func (s *Server) checkSetupCode(r *http.Request, body fields) error {
	code, _ := body["setupCode"].(string)
	if s.isLocal(r) || (s.setupCode != "" && subtle.ConstantTimeCompare([]byte(code), []byte(s.setupCode)) == 1) {
		return nil
	}
	return fail("setup_code", 403)
}

// ---------- webhooks and live updates ----------

func (s *Server) hook(w http.ResponseWriter, r *http.Request) error {
	h, err := s.hubs.get(r.PathValue("space"))
	if err != nil {
		return err
	}
	if h == nil {
		return fail("bad_signature", 401)
	}
	// The same limits as in githubHook, before and while reading the body.
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(time.Minute))
	if !hookSignature.MatchString(r.Header.Get("X-Hub-Signature-256")) {
		return fail("bad_signature", 401)
	}
	const maxBody = 25 << 20 // GitHub's own limit
	if r.ContentLength > maxBody {
		return fail("too_long", 413)
	}
	if r.ContentLength < 0 || r.ContentLength > 1<<20 {
		select {
		case hookSlots <- struct{}{}:
			defer func() { <-hookSlots }()
		default:
			return fail("busy", 503)
		}
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		return fail("too_long", 413)
	}
	err = h.receive(pathNumber(r, "id"), body, r.Header.Get)
	if err == nil {
		reply(w, done, nil)
	}
	return err
}

// live sends updates to a browser tab. The web app only listens; it writes through the API.
func (s *Server) live(w http.ResponseWriter, r *http.Request) error {
	h, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	tab := &socket{session: hash(sessionKey(r)), events: make(chan string, 256), closed: make(chan closing, 1)}
	err = h.do(func(t *tx) error {
		me, err := enter(t)
		tab.member = me.ID
		t.after = append(t.after, func() { h.sockets[tab] = struct{}{} })
		return err
	})
	if err != nil {
		return err
	}
	defer h.drop(tab)
	// Recheck after registration, including in a linked project, and end this
	// connection when the session expires even if the tab stays open.
	home, _, err := s.account(r)
	if err != nil {
		return err
	}
	expires, err := ask(home, func(t *tx) (int64, error) {
		created, ok := value[int64](t, "SELECT created_at FROM tokens WHERE hash=? AND kind='session'", tab.session)
		if !ok {
			return 0, badKey("session")
		}
		return created + sessionLifetime, nil
	})
	if err != nil {
		return err
	}
	expiry := time.NewTimer(time.Until(time.UnixMilli(expires)))
	defer expiry.Stop()
	// checkOrigin has already run, and it knows about the dev server.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return nil // Accept has replied.
	}
	defer conn.CloseNow()
	ctx := conn.CloseRead(context.Background())
	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()
	soon := func(send func(context.Context) error) error {
		limited, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		return send(limited)
	}
	for err == nil {
		select {
		case <-expiry.C:
			return nil
		case data := <-tab.events:
			err = soon(func(ctx context.Context) error { return conn.Write(ctx, websocket.MessageText, []byte(data)) })
		case <-ping.C:
			err = soon(conn.Ping)
		case c := <-tab.closed:
			conn.Close(websocket.StatusCode(c.code), c.reason)
			return nil
		case <-ctx.Done():
			return nil
		}
	}
	return nil
}
