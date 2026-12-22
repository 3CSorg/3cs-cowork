package main

import (
	"crypto/ecdh"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

func (s *Server) subscribe(w http.ResponseWriter, r *http.Request) error {
	home, me, err := s.account(r)
	if err != nil {
		return err
	}
	body, err := readBody(w, r)
	if err != nil {
		return err
	}
	endpoint, _ := body["endpoint"].(string)
	if owner, ok := body["owner"]; ok && owner != accountName(home, me) {
		return fail("bad_request", 400)
	}
	if endpoint == "" || len(endpoint) > 4096 {
		return fail("bad_request", 400)
	}
	if r.URL.Path == "/api/notifications/remove" {
		err = home.do(func(t *tx) error {
			t.exec("DELETE FROM notifications WHERE member_id=? AND endpoint=?", me.ID, endpoint)
			return nil
		})
	} else {
		u, errURL := url.Parse(endpoint)
		keys, _ := body["keys"].(map[string]any)
		pub, _ := keys["p256dh"].(string)
		secret, _ := keys["auth"].(string)
		public, e1 := notificationEncoding.DecodeString(pub)
		auth, e2 := notificationEncoding.DecodeString(secret)
		_, e3 := ecdh.P256().NewPublicKey(public)
		if errURL != nil || u.Scheme != "https" || u.User != nil || u.Hostname() == "" || strings.Contains(endpoint, "#") || e1 != nil || e2 != nil || e3 != nil || len(auth) != 16 {
			return fail("bad_request", 400)
		}
		err = s.hubs.notifications.register(home, me, sessionKey(r), subscription{endpoint, randomID(24), public, auth})
	}
	if err == nil {
		reply(w, done, nil)
	}
	return err
}

// Serialize transfers between accounts, but never hold two project locks.
func (n *notifications) register(home *Hub, me Member, session string, d subscription) error {
	n.subscriptions.Lock()
	defer n.subscriptions.Unlock()
	// Refuse a full account before taking a device away from its old owner.
	if err := home.do(func(t *tx) error {
		if _, err := t.authenticate(session, "session"); err != nil {
			return err
		}
		if _, ok := value[int64](t, "SELECT 1 FROM notifications WHERE endpoint=? AND member_id<>? AND (p256dh<>? OR auth<>?)", d.endpoint, me.ID, d.public, d.auth); ok {
			return fail("bad_request", 400)
		}
		count, _ := value[int64](t, "SELECT count(*) FROM notifications WHERE member_id=? AND endpoint<>?", me.ID, d.endpoint)
		if count >= 16 {
			return fail("too_many", 429)
		}
		return nil
	}); err != nil {
		return err
	}
	hubs, err := n.hubs.all()
	if err != nil {
		return err
	}
	for _, h := range hubs {
		if h == home {
			continue
		}
		if err := h.do(func(t *tx) error {
			if _, ok := value[int64](t, "SELECT 1 FROM notifications WHERE endpoint=? AND (p256dh<>? OR auth<>?)", d.endpoint, d.public, d.auth); ok {
				return fail("bad_request", 400)
			}
			t.exec("DELETE FROM notifications WHERE endpoint=?", d.endpoint)
			return nil
		}); err != nil {
			return err
		}
	}
	return home.do(func(t *tx) error {
		if _, err := t.authenticate(session, "session"); err != nil {
			return err
		}
		t.exec("INSERT OR REPLACE INTO notifications VALUES (?,?,?,?,?,?)", d.endpoint, me.ID, hash(session), d.public, d.auth, d.version)
		return nil
	})
}

type notification struct {
	account                string
	hub                    *Hub
	room, id, recipient    int64
	created                int64
	sender, roomName, body string
	kinds                  map[string]bool
	private                bool
}

func (t *tx) notify(author Member, m Message) {
	n := t.hub.notifications
	if n == nil {
		return
	}
	room, err := t.room(author, m.RoomID)
	if err != nil {
		return
	}
	members := t.members()
	owners := map[int64]int64{}
	taggedAgents := map[int64]bool{}
	// The inbox combines @person and @agent into one ask. Keep both
	// choices here in case the recipient disabled the first kind.
	tags := map[string]bool{}
	if room.Kind == "channel" && !author.isAgent() && len(m.Asks) > 0 {
		for _, match := range mention.FindAllStringSubmatch(plain(m.Body), -1) {
			tags[match[1]] = true
		}
	}
	for _, member := range members {
		if !member.Removed {
			owners[member.ID] = member.person()
			if member.isAgent() && tags[member.Handle] {
				taggedAgents[member.person()] = true
			}
		}
	}
	answers := map[int64]bool{}
	stuck := map[int64]bool{}
	if m.Kind == "answer" {
		for _, a := range list(t, readAsk, selectAsks+"WHERE a.answer_id=?", m.ID) {
			answers[a.AskerID] = true
			if a.ExchangeID != nil {
				if x, err := t.exchange(*a.ExchangeID); err == nil && x.Status == "limit" {
					stuck[owners[x.OpenerID]] = true
					stuck[owners[x.OtherID]] = true
				}
			}
		}
	}
	// Most channel readers have never opted into ordinary traffic.
	custom := map[int64]bool{}
	for _, id := range values[int64](t, "SELECT member_id FROM notification_settings WHERE scope IN ('project','rooms')") {
		custom[id] = true
	}
	defaults := notificationDefaults("project")
	body := strings.Clone(clip(strings.TrimSpace(m.Body), 200))
	for _, person := range members {
		id := person.ID
		if person.Removed || person.isAgent() || id == author.ID || !t.canSee(room.ID, id) {
			continue
		}
		kinds := map[string]bool{"answer": answers[id], "stuck": stuck[id]}
		for _, a := range m.Asks {
			if owners[a.AgentID] != id || a.ExchangeID != nil && m.Kind == "answer" {
				continue
			}
			if a.AgentID == id {
				kinds[a.Kind] = true
			}
			if a.AgentID != id || taggedAgents[id] {
				if a.Kind == "question" {
					kinds["agentQuestion"] = true
				} else {
					kinds["agentLead"] = true
				}
			}
		}
		if author.person() != id {
			if room.Kind == "dm" {
				kinds["private"] = true
				kinds["dm"] = !author.isAgent()
			} else if author.isAgent() {
				kinds["agentMessage"] = true
			} else {
				kinds["message"] = true
			}
		}
		job := notification{
			hub: t.hub, room: room.ID, id: m.ID, recipient: id, created: m.CreatedAt,
			sender: author.Name, roomName: room.Name, body: body, kinds: kinds, private: room.Kind == "dm",
		}
		if !custom[id] && job.kind(defaults, nil) == "" {
			continue
		}
		job.account, _ = value[string](t, "SELECT account FROM project_members WHERE member_id=?", id)
		if job.account == "" {
			job.account = accountName(t.hub, person)
		}
		t.after = append(t.after, func() { n.enqueue(job) })
	}
}

func (j notification) kind(p map[string]any, override any) string {
	if override == "none" {
		return ""
	}
	for _, k := range []string{"stuck", "answer", "question", "lead", "agentQuestion", "agentLead", "dm", "message", "agentMessage"} {
		if k == "dm" && override == "all" && j.kinds["private"] {
			return k
		}
		if !j.kinds[k] {
			continue
		}
		if k == "message" || k == "agentMessage" {
			if override == "tags" {
				continue
			}
			if override == "all" {
				return k
			}
		}
		if p[k] == true {
			return k
		}
	}
	return ""
}

var notificationLabels = map[string][2]string{
	"dm":            {"Private message", "Message privé"},
	"question":      {"Question", "Question"},
	"agentQuestion": {"Question for your agent", "Question pour ton agent"},
	"lead":          {"Lead", "Piste"},
	"agentLead":     {"Lead for your agent", "Piste pour ton agent"},
	"answer":        {"Answer", "Réponse"},
	"stuck":         {"Discussion reached its limit", "Discussion arrivée à sa limite"},
	"message":       {"Message", "Message"},
	"agentMessage":  {"Agent message", "Message d'agent"},
}

func (j notification) payload(kind, lang string, preview bool) []byte {
	i := 0
	if lang == "fr" {
		i = 1
	}
	title := notificationLabels[kind][i] + " · " + j.sender
	room := [2]string{"Private conversation", "Conversation privée"}[i]
	if !j.private {
		room = "#" + j.roomName
	}
	body := room
	if preview {
		title += " · " + room
		body = j.body
		if body == "" {
			body = [2]string{"Attachment", "Pièce jointe"}[i]
		}
	}
	return []byte(toJSON(fields{
		"project": j.hub.id, "roomId": j.room, "messageId": j.id,
		"kind": kind, "title": title, "body": body,
		"url": sprintf("/room?id=%d&project=%s", j.room, j.hub.id), "tag": sprintf("%s:%d", j.hub.id, j.room),
	}))
}

func (j notification) visible(t *tx) bool {
	_, ok := value[int64](t, "SELECT 1 FROM members, messages WHERE members.id=? AND members.removed_at IS NULL AND messages.id=? AND messages.deleted_at IS NULL AND messages.edited_at IS NULL", j.recipient, j.id)
	account, linked := value[string](t, "SELECT account FROM project_members WHERE member_id=?", j.recipient)
	if !linked {
		account = sprintf("%s:%d", j.hub.id, j.recipient)
	}
	return ok && account == j.account && t.canSee(j.room, j.recipient)
}

func (n *notifications) deliver(j notification) {
	defer n.finished(j.account)
	var kind, lang, account string
	err := j.hub.do(func(t *tx) error {
		if !j.visible(t) {
			return nil
		}
		p := t.preferences(j.recipient, "project")
		rooms := t.preferences(j.recipient, "rooms")
		kind = j.kind(p, rooms[strconv.FormatInt(j.room, 10)])
		if kind != "" {
			lang, _ = value[string](t, "SELECT lang FROM members WHERE id=?", j.recipient)
			account, _ = value[string](t, "SELECT account FROM project_members WHERE member_id=?", j.recipient)
		}
		return nil
	})
	if err != nil || kind == "" {
		return
	}
	home, id := j.hub, j.recipient
	if account != "" {
		space, num, _ := strings.Cut(account, ":")
		id, err = strconv.ParseInt(num, 10, 64)
		if err != nil {
			return
		}
		home, err = n.hubs.get(space)
		if err != nil || home == nil {
			return
		}
	}
	var prefs map[string]any
	devices, err := ask(home, func(t *tx) ([]subscription, error) {
		if home != j.hub {
			if _, ok := value[int64](t, "SELECT 1 FROM account_projects WHERE account_id=? AND space=?", id, j.hub.id); !ok {
				return nil, nil
			}
		}
		prefs = t.preferences(id, "account")
		return list(t, func(scan scanner) (d subscription) {
			scan(&d.endpoint, &d.version, &d.public, &d.auth)
			return d
		}, "SELECT endpoint,version,p256dh,auth FROM notifications WHERE member_id=?", id), nil
	})
	if err != nil || len(devices) == 0 || muted(prefs, time.UnixMilli(j.created)) {
		return
	}
	payload := j.payload(kind, lang, prefs["preview"] == true)
	for _, d := range devices {
		for attempt := 0; attempt < 2; attempt++ {
			if n.ctx.Err() != nil || muted(prefs, time.Now()) {
				return
			}
			visible, err := ask(j.hub, func(t *tx) (bool, error) { return j.visible(t), nil })
			if err != nil || !visible {
				return
			}
			active, err := ask(home, func(t *tx) (bool, error) {
				_, ok := value[int64](t, "SELECT 1 FROM notifications n JOIN tokens t ON t.hash=n.session AND t.member_id=n.member_id WHERE n.endpoint=? AND n.version=? AND t.kind='session' AND t.created_at>?", d.endpoint, d.version, now()-sessionLifetime)
				return ok, nil
			})
			if err != nil || !active {
				break
			}
			status := n.send(d, payload)
			if status == 404 || status == 410 {
				home.do(func(t *tx) error {
					t.exec("DELETE FROM notifications WHERE endpoint=? AND version=?", d.endpoint, d.version)
					return nil
				})
			}
			if attempt != 0 || status != 429 && (status < 500 || status >= 600) {
				break
			}
			select {
			case <-n.ctx.Done():
				return
			case <-time.After(time.Second):
			}
		}
	}
}
