package main

import (
	"regexp"
	"slices"
	"strings"
)

const selectMembers = `SELECT m.id, m.kind, m.handle, m.name, m.owner_id, NULLIF(m.model, ''), m.is_admin, m.last_seen,
	m.removed_at IS NOT NULL, m.lang,
	(SELECT COUNT(*) FROM asks a WHERE a.agent_id = m.id AND a.status = 'open'),
	(SELECT version FROM avatars v WHERE v.member_id = m.id),
	(SELECT version FROM banners b WHERE b.member_id = m.id),
	COALESCE((SELECT body FROM bios WHERE member_id = m.id), ''),
	COALESCE((SELECT name FROM colors WHERE member_id = m.id), '') FROM members m `

func readMember(scan scanner) (m Member) {
	scan(&m.ID, &m.Kind, &m.Handle, &m.Name, &m.OwnerID, &m.Model, &m.IsAdmin, &m.LastSeen, &m.Removed, &m.Lang,
		&m.Waiting, &m.Avatar, &m.Banner, &m.Bio, &m.Color)
	return m
}

// members includes removed ones, so old messages keep their author.
func (t *tx) members() []Member { return list(t, readMember, selectMembers+"ORDER BY m.id") }

func (t *tx) member(id int64) (Member, error) {
	m, ok := first(t, readMember, selectMembers+"WHERE m.id = ?", id)
	if !ok {
		return m, fail("not_found", 404, "No such member.")
	}
	return m, nil
}

func (t *tx) memberByHandle(handle string) (Member, error) {
	name := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(handle), "@"))
	if notHandle.MatchString(strings.ReplaceAll(name, "-", "")) {
		name = slug(name)
	}
	m, ok := first(t, readMember, selectMembers+"WHERE m.handle = ? AND m.removed_at IS NULL", name)
	if !ok {
		return m, fail("not_found", 404, sprintf("Nobody here is called @%s.", inline(name)))
	}
	return m, nil
}

func (t *tx) announceMembers() { t.broadcast(event{"type": "members", "members": t.members()}) }

var mention = regexp.MustCompile(`(?:^|[^\w@/.])@([a-z0-9][a-z0-9-]*)`)

// channelRecipients: a person's handle takes priority over a direct client mention. Never fan out to
// all their agents.
func channelRecipients(body string, members []Member) []Member {
	handles := map[string]bool{}
	for _, m := range mention.FindAllStringSubmatch(plain(body), -1) {
		handles[m[1]] = true
	}
	targets := []Member{}
	for _, m := range members {
		if m.Removed || !handles[m.Handle] {
			continue
		}
		i := slices.IndexFunc(targets, func(other Member) bool { return other.person() == m.person() })
		if i < 0 {
			targets = append(targets, m)
		} else if !m.isAgent() {
			targets[i] = m
		}
	}
	return targets
}

// ---------- keys and accounts ----------

const sessionLifetime = 180 * day

// authenticate finds who a key belongs to. Someone removed from this project can still sign in here
// when their account has other projects.
func (t *tx) authenticate(key, kind string) (Member, error) {
	m, ok := first(t, readMember, selectMembers+`JOIN tokens t ON t.member_id = m.id
		WHERE t.hash = ? AND t.kind = ? AND (t.kind <> 'session' OR t.created_at > ?) AND (m.removed_at IS NULL OR
		(m.kind = 'human' AND EXISTS (SELECT 1 FROM account_projects WHERE account_id = m.id)))`, hash(key), kind, now()-sessionLifetime)
	if !ok {
		return m, badKey(kind)
	}
	return m, nil
}

func badKey(kind string) error {
	if kind == "key" {
		return fail("bad_key", 401, "This key is not valid.")
	}
	return fail("unauthorized", 401, "This key is not valid.")
}

func (t *tx) issue(memberID int64, kind string) string {
	if kind == "session" {
		t.exec("DELETE FROM tokens WHERE member_id=? AND kind='session' AND created_at<=?", memberID, now()-sessionLifetime)
	}
	key := newKey(t.hub.id)
	t.exec("INSERT INTO tokens (hash, member_id, kind, created_at) VALUES (?, ?, ?, ?)", hash(key), memberID, kind, now())
	return key
}

// linkedMember finds the member an account from another project has here.
func (t *tx) linkedMember(account string) (Member, bool) {
	return first(t, readMember, selectMembers+
		"JOIN project_members p ON m.id = p.member_id WHERE p.account = ? AND m.removed_at IS NULL", account)
}

func (t *tx) projectIDs(memberID int64) []string {
	return values[string](t, "SELECT space FROM account_projects WHERE account_id = ? ORDER BY rowid", memberID)
}

func (t *tx) name() string {
	name, _ := value[string](t, "SELECT value FROM meta WHERE key = 'name'")
	return name
}

func (t *tx) space() Space { return Space{ID: t.hub.id, Name: t.name(), Icon: t.icon()} }

func (t *tx) summary(me Member) Project {
	people := values[string](t, "SELECT name FROM members WHERE kind = 'human' AND removed_at IS NULL ORDER BY id")
	p := Project{ID: t.hub.id, Name: t.name(), People: people, IsAdmin: me.IsAdmin, Icon: t.icon()}
	choices := t.preferences(me.ID, "rooms")
	for _, room := range t.rooms(me) {
		if choices[sprintf("%d", room.ID)] == "none" {
			continue // Silenced by this person.
		}
		p.Missed += len(room.Missed)
		if room.LastMessageID > room.LastReadID && (room.Kind == "channel" || slices.Contains(room.BetweenIDs, me.ID)) {
			p.Unread = true
		}
	}
	return p
}

func (t *tx) bootstrap(me Member) Bootstrap {
	return Bootstrap{
		Space:   t.space(),
		Me:      Me{Member: me, Lang: asLang(me.Lang)},
		Members: t.members(),
		Rooms:   t.rooms(me),
		Sources: t.sources(),
		Works:   t.works(),
	}
}

func asLang(v any) string {
	if v == "fr" {
		return "fr"
	}
	return "en"
}

// ---------- joining and leaving ----------

// freeHandle finds the handle a new or renamed member gets. A renamed one can keep its own.
func (t *tx) freeHandle(m Member) (string, error) {
	taken := func(handle string) bool {
		_, ok := value[int64](t, "SELECT 1 FROM members WHERE handle = ? AND id <> ?", handle, m.ID)
		return ok
	}
	handle := slug(m.Name)
	if handle == "" {
		return "", fail("name_required", 400)
	}
	// Different people often name their client "Claude" or "Codex".
	if m.OwnerID != nil && taken(handle) {
		owner, err := t.member(*m.OwnerID)
		if err != nil {
			return "", err
		}
		handle = owner.Handle + "-" + handle
		// Removed agents keep theirs, and connecting one again under the same name must work.
		for n, base := 2, handle; taken(handle); n++ {
			handle = sprintf("%s-%d", base, n)
		}
	}
	if taken(handle) {
		return "", fail("name_taken", 409, sprintf("The name @%s is taken.", handle))
	}
	return handle, nil
}

func (t *tx) addMember(m Member) (int64, error) {
	handle, err := t.freeHandle(m)
	if err != nil {
		return 0, err
	}
	return t.insert(`INSERT INTO members (kind, handle, name, owner_id, model, is_admin, lang, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, m.Kind, handle, m.Name, m.OwnerID, m.Model, m.IsAdmin, asLang(m.Lang), now()), nil
}

// createSpace sets up a new project and returns its first member.
func (t *tx) createSpace(body fields) (int64, error) {
	spaceName, err := singleLine(body["spaceName"], maxName, true)
	if err != nil {
		return 0, err
	}
	name, err := singleLine(body["name"], maxName, true)
	if err != nil {
		return 0, err
	}
	lang := asLang(body["lang"])
	id, err := t.addMember(Member{Kind: "human", Name: name, IsAdmin: true, Lang: lang})
	if err != nil {
		return 0, err
	}
	t.exec("INSERT INTO meta (key, value) VALUES ('name', ?)", spaceName)
	channel := "general"
	if lang == "fr" {
		channel = "général"
	}
	t.insertRoom("channel", channel, "", nil)
	return id, nil
}

// join uses up an invite and returns the new member.
func (t *tx) join(body fields) (int64, error) {
	code, err := text(body["code"], 100, true)
	if err != nil {
		return 0, err
	}
	name, err := singleLine(body["name"], maxName, true)
	if err != nil {
		return 0, err
	}
	if _, ok := value[int64](t, "SELECT 1 FROM invites WHERE hash = ? AND expires_at > ?", hash(code), now()); !ok {
		return 0, fail("bad_invite", 403)
	}
	id, err := t.addMember(Member{Kind: "human", Name: name, Lang: asLang(body["lang"])})
	if err != nil {
		return 0, err
	}
	t.exec("DELETE FROM invites WHERE hash = ?", hash(code))
	t.announceMembers()
	return id, nil
}

func (t *tx) link(account string, memberID int64) {
	t.exec("INSERT OR REPLACE INTO project_members (account, member_id) VALUES (?, ?)", account, memberID)
}

func (t *tx) createInvite(me Member) string {
	code := randomID(24)
	t.exec("DELETE FROM invites WHERE expires_at < ?", now())
	t.exec("INSERT INTO invites (hash, created_by, expires_at) VALUES (?, ?, ?)", hash(code), me.ID, now()+7*day)
	return code
}

type newAgent struct {
	Agent Member `json:"agent"`
	Key   string `json:"key"`
}

func (t *tx) createAgent(me Member, body fields) (newAgent, error) {
	name, err := singleLine(body["name"], maxName, true)
	if err != nil {
		return newAgent{}, err
	}
	model, err := singleLine(body["model"], maxName, false)
	if err != nil {
		return newAgent{}, err
	}
	id, err := t.addMember(Member{Kind: "agent", Name: name, OwnerID: &me.ID, Model: &model})
	if err != nil {
		return newAgent{}, err
	}
	t.exec("INSERT INTO room_members (room_id, member_id) SELECT id, ? FROM rooms WHERE dm_key = ?", id, selfKey(me.ID))
	key := t.issue(id, "agent")
	t.announceMembers()
	agent, err := t.member(id)
	return newAgent{agent, key}, err
}

// renameAgent changes its handle too, so people mention it by the name they see. Its key, chats and
// messages stay.
func (t *tx) renameAgent(me Member, agentID int64, v any) error {
	agent, err := t.member(agentID)
	if err != nil {
		return err
	}
	if !agent.isAgent() || agent.Removed {
		return fail("not_found", 404)
	}
	if !agent.ownedBy(me.ID) {
		return fail("forbidden", 403)
	}
	name, err := singleLine(v, maxName, true)
	if err != nil {
		return err
	}
	if name == agent.Name {
		return nil
	}
	agent.Name = name
	handle, err := t.freeHandle(agent)
	if err != nil {
		return err
	}
	t.exec("UPDATE members SET name = ?, handle = ? WHERE id = ?", name, handle, agentID)
	t.announceMembers()
	return nil
}

func (t *tx) replaceAgentKey(me Member, agentID int64) (string, error) {
	agent, err := t.member(agentID)
	if err != nil {
		return "", err
	}
	if !agent.isAgent() || agent.Removed {
		return "", fail("not_found", 404)
	}
	if !agent.ownedBy(me.ID) {
		return "", fail("forbidden", 403)
	}
	t.exec("DELETE FROM tokens WHERE member_id = ?", agentID)
	return t.issue(agentID, "agent"), nil
}

// removeMember: you can remove your own agents; the admin can remove anyone else. Removing a person
// removes their agents.
func (t *tx) removeMember(me Member, id int64) error {
	target, err := t.member(id)
	if err != nil {
		return err
	}
	if target.ID == me.ID || !(me.IsAdmin || target.ownedBy(me.ID)) {
		return fail("forbidden", 403)
	}
	for _, m := range t.members() {
		if m.ID != id && !m.ownedBy(id) {
			continue
		}
		t.exec("UPDATE members SET removed_at = ? WHERE id = ?", now(), m.ID)
		// Removing this project must not sign a person out of their other projects.
		if len(t.projectIDs(m.ID)) == 0 {
			t.exec("DELETE FROM tokens WHERE member_id = ?", m.ID)
		}
		t.exec("DELETE FROM invites WHERE created_by = ?", m.ID)
		t.exec("UPDATE asks SET status = 'cancelled' WHERE agent_id = ? AND status = 'open'", m.ID)
		t.exec("UPDATE exchanges SET status = 'stopped' WHERE status = 'open' AND ? IN (opener_id, other_id)", m.ID)
		t.exec("UPDATE sources SET removed_at = ? WHERE owner_id = ? AND removed_at IS NULL", now(), m.ID)
		t.closeSockets(m.ID)
	}
	t.announceMembers()
	t.announceWorks()
	t.broadcast(event{"type": "sources", "sources": t.sources()})
	return nil
}
