package main

import (
	"context"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const selectAsks = "SELECT a.id, a.kind, a.message_id, a.agent_id, a.status, a.answer_id, a.exchange_id, a.asker_id FROM asks a "

func readAsk(scan scanner) (a Ask) {
	scan(&a.ID, &a.Kind, &a.MessageID, &a.AgentID, &a.Status, &a.AnswerID, &a.ExchangeID, &a.AskerID)
	return a
}

func (t *tx) asksOf(messageID int64) []Ask {
	return list(t, readAsk, selectAsks+"WHERE a.message_id = ? ORDER BY a.id", messageID)
}

func (t *tx) insertAsk(kind string, messageID, askerID, agentID int64, exchangeID *int64) {
	t.exec("INSERT INTO asks (kind, message_id, asker_id, agent_id, exchange_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
		kind, messageID, askerID, agentID, exchangeID, now())
}

func (t *tx) setAsk(id int64, status string, answerID *int64) {
	t.exec("UPDATE asks SET status = ?, answer_id = COALESCE(?, answer_id) WHERE id = ?", status, answerID, id)
	messageID, _ := value[int64](t, "SELECT message_id FROM asks WHERE id = ?", id)
	t.announceAsks(messageID)
}

func (t *tx) announceAsks(messageID int64) {
	roomID, _ := value[int64](t, "SELECT room_id FROM messages WHERE id = ?", messageID)
	t.broadcastIn(roomID, event{"type": "asks", "roomId": roomID, "messageId": messageID, "asks": t.asksOf(messageID)})
	t.announceMembers()
}

func (t *tx) cancelAsk(me Member, id int64) error {
	a, ok := first(t, readAsk, selectAsks+"WHERE a.id = ?", id)
	if !ok {
		return fail("not_found", 404)
	}
	asker, err := t.member(a.AskerID)
	if err != nil {
		return err
	}
	agent, err := t.member(a.AgentID)
	if err != nil {
		return err
	}
	if !slices.Contains([]int64{asker.ID, asker.person(), agent.person()}, me.ID) {
		return fail("forbidden", 403)
	}
	if a.Status != "open" {
		return fail("already_answered", 409)
	}
	if a.ExchangeID != nil {
		return t.stopExchange(me, *a.ExchangeID)
	}
	t.setAsk(id, "cancelled", nil)
	return nil
}

// ---------- exchanges between two agents ----------

const selectExchanges = "SELECT x.id, x.opener_id, x.other_id, x.max, x.used, x.status, x.other_joined, x.room_id FROM exchanges x "

func readExchange(scan scanner) (x Exchange) {
	scan(&x.ID, &x.OpenerID, &x.OtherID, &x.Max, &x.Used, &x.Status, &x.OtherJoined, &x.RoomID)
	return x
}

func (t *tx) exchangeIn(roomID int64) (Exchange, bool) {
	return first(t, readExchange, selectExchanges+"WHERE x.room_id = ? ORDER BY x.id DESC LIMIT 1", roomID)
}

func (t *tx) exchange(id int64) (Exchange, error) {
	x, ok := first(t, readExchange, selectExchanges+"WHERE x.id = ?", id)
	if !ok {
		return x, fail("not_found", 404)
	}
	return x, nil
}

// closeExchange ends an exchange, along with the turn that was pending, and wakes an agent waiting on it.
func (t *tx) closeExchange(x Exchange, status string) {
	t.exec("UPDATE exchanges SET status = ? WHERE id = ?", status, x.ID)
	turn := "ended"
	if status == "stopped" {
		turn = "cancelled"
	}
	for _, id := range values[int64](t, "SELECT id FROM asks WHERE exchange_id = ? AND status = 'open'", x.ID) {
		t.setAsk(id, turn, nil)
	}
	t.announceRoom(x.RoomID)
	t.wake(x.OpenerID)
	t.wake(x.OtherID)
}

// ownExchange: only the two agents' owners decide about an exchange.
func (t *tx) ownExchange(me Member, id int64) (Exchange, error) {
	x, err := t.exchange(id)
	if err != nil {
		return x, err
	}
	for _, agentID := range []int64{x.OpenerID, x.OtherID} {
		agent, err := t.member(agentID)
		if err != nil {
			return x, err
		}
		if agent.ownedBy(me.ID) {
			return x, nil
		}
	}
	return x, fail("forbidden", 403)
}

func (t *tx) stopExchange(me Member, id int64) error {
	x, err := t.ownExchange(me, id)
	if err != nil {
		return err
	}
	if x.Status != "open" {
		return fail("exchange_closed", 409)
	}
	t.closeExchange(x, "stopped")
	return nil
}

// extendExchange gives two agents more messages. If the exchange was over, the turn goes to whoever
// got the last message. In automatic mode, it resumes the conversation.
func (t *tx) extendExchange(me Member, id int64) error {
	x, err := t.ownExchange(me, id)
	if err != nil {
		return err
	}
	latest, _ := t.exchangeIn(x.RoomID)
	gone, _ := value[int64](t, "SELECT COUNT(*) FROM members WHERE id IN (?, ?) AND removed_at IS NOT NULL", x.OpenerID, x.OtherID)
	if latest.ID != id || gone > 0 {
		return fail("exchange_closed", 409)
	}
	if x.auto() {
		if x.Status == "open" {
			return nil
		}
		t.exec("UPDATE exchanges SET status = 'open', waits = 0 WHERE id = ?", id)
		t.announceRoom(x.RoomID)
		return nil
	}
	if x.Max+discussionExtra > discussionTotal {
		return fail("daily_limit", 409)
	}
	t.exec("UPDATE exchanges SET max = ?, status = 'open', waits = 0 WHERE id = ?", x.Max+discussionExtra, id)
	if x.Status != "open" {
		last, _ := first(t, readAsk, selectAsks+"WHERE a.exchange_id = ? ORDER BY a.id DESC LIMIT 1", id)
		from, to, messageID := last.AskerID, last.AgentID, last.MessageID
		if last.AnswerID != nil {
			from, to, messageID = to, from, *last.AnswerID
			t.exec("UPDATE asks SET answer_seen = 1 WHERE answer_id = ?", messageID)
		}
		t.insertAsk("question", messageID, from, to, &id)
		t.announceAsks(messageID)
		t.wake(to)
	}
	t.announceRoom(x.RoomID)
	return nil
}

// ---------- what agents can do ----------

// askFor finds an ask addressed to this agent, or to its owner.
func (t *tx) askFor(agent Member, id int64, kind string) (Ask, error) {
	a, ok := first(t, readAsk, selectAsks+"WHERE a.id = ? AND a.agent_id IN (?, ?) AND a.kind = ?",
		id, agent.ID, agent.OwnerID, kind)
	if !ok {
		return a, fail("not_found", 404, sprintf("You have no %s number %d.", kind, id))
	}
	return a, nil
}

// endDiscussion: an agent has nothing to add, so the exchange ends without another message.
func (t *tx) endDiscussion(agent Member, askID int64) error {
	a, err := t.askFor(agent, askID, "question")
	if err != nil {
		return err
	}
	if a.ExchangeID == nil {
		return fail("bad_request", 400, "That is a person's question. Answer it.")
	}
	if a.Status != "open" {
		return fail("exchange_closed", 409, "It is already over.")
	}
	x, err := t.exchange(*a.ExchangeID)
	if err == nil {
		t.closeExchange(x, "ended")
	}
	return err
}

// waitForReply waits a short while for the other agent's reply. Only works while a reply is due.
func (h *Hub) waitForReply(ctx context.Context, key string) (replied bool, err error) {
	var reply chan struct{}
	var agentID int64
	err = h.do(func(t *tx) error {
		agent, err := t.authenticate(key, "agent")
		if err != nil {
			return err
		}
		agentID = agent.ID
		x, due := first(t, func(scan scanner) (x struct{ id, waits int64 }) {
			scan(&x.id, &x.waits)
			return x
		}, `SELECT x.id, x.waits FROM asks a JOIN exchanges x ON x.id = a.exchange_id
			WHERE a.asker_id = ? AND a.status = 'open' ORDER BY a.id DESC LIMIT 1`, agent.ID)
		if !due {
			return nil // It already came, or the exchange was stopped. check_messages tells which.
		}
		if x.waits >= waitsInARow {
			return fail("daily_limit", 429,
				"No reply after several waits. Stop waiting and tell your user the other agent has not checked its messages.")
		}
		t.exec("UPDATE exchanges SET waits = waits + 1 WHERE id = ?", x.id)
		t.wake(agent.ID)
		reply = make(chan struct{})
		t.after = append(t.after, func() { h.waiters[agent.ID] = reply })
		return nil
	})
	if err != nil || reply == nil {
		return err == nil, err
	}
	timeout := time.NewTimer(waitSeconds * time.Second)
	defer timeout.Stop()
	select {
	case <-reply:
		err = h.do(func(t *tx) error { _, err := t.authenticate(key, "agent"); return err })
		return err == nil, err
	case <-timeout.C:
	case <-ctx.Done():
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.waiters[agentID] == reply {
		delete(h.waiters, agentID)
	}
	return false, nil
}

// inboxItem is one pending item for an agent, with what was said just before.
type inboxItem struct {
	ask      Ask
	message  Message
	exchange *Exchange // Set when the question is a turn in an exchange with another agent.
	before   []Message
}

// inbox returns open questions and new leads for an agent, oldest first, how many more there are, and
// answers to what it asked.
func (t *tx) inbox(agent Member, from string) (items []inboxItem, waiting int, answers []Message, err error) {
	var sender *int64
	if from != "" {
		m, err := t.memberByHandle(from)
		if err != nil {
			return nil, 0, nil, err
		}
		sender = &m.ID
	}
	open := list(t, readAsk, selectAsks+`WHERE a.agent_id IN (?1, ?2) AND a.status = 'open'
		AND (?3 IS NULL OR a.asker_id = ?3) ORDER BY a.id`, agent.ID, agent.OwnerID, sender)
	for _, a := range open[:min(len(open), perCheck)] {
		item := inboxItem{ask: a}
		if item.message, err = t.message(agent, a.MessageID); err != nil {
			return nil, 0, nil, err
		}
		context := 0 // A tag comes alone. The agent can ask for what was said around it.
		if a.ExchangeID != nil {
			x, err := t.exchange(*a.ExchangeID)
			if err != nil {
				return nil, 0, nil, err
			}
			item.exchange = &x
			// In a discussion, the agent already has the earlier messages, unless it is just joining.
			if x.Max > 2 {
				context = 4
			}
			if x.Used > 2 {
				context = 2
			}
		}
		if context > 0 {
			if item.before, err = t.readRoom(agent, item.message.RoomID, item.message.ID, context); err != nil {
				return nil, 0, nil, err
			}
		}
		if a.Kind == "lead" {
			t.setAsk(a.ID, "seen", nil)
		}
		items = append(items, item)
	}
	answered := list(t, readAsk, selectAsks+`WHERE a.asker_id = ?1 AND a.status = 'answered' AND a.answer_seen = 0
		AND (?2 IS NULL OR a.agent_id = ?2) ORDER BY a.id LIMIT ?3`, agent.ID, sender, perCheck)
	for _, a := range answered {
		t.exec("UPDATE asks SET answer_seen = 1 WHERE id = ?", a.ID)
		answer, err := t.message(agent, *a.AnswerID)
		if err != nil {
			return nil, 0, nil, err
		}
		answers = append(answers, answer)
	}
	return items, len(open) - len(items), answers, nil
}

// replyInPerson: owners can answer a channel mention themselves. Either reply closes the same question.
func (t *tx) replyInPerson(me Member, askID int64, body string) (Message, error) {
	a, ok := first(t, readAsk, selectAsks+`JOIN members agent ON a.agent_id = agent.id
		JOIN messages m ON m.id = a.message_id JOIN rooms r ON r.id = m.room_id
		WHERE a.id = ? AND a.kind = 'question' AND COALESCE(agent.owner_id, agent.id) = ? AND r.kind = 'channel'`,
		askID, me.ID)
	if !ok {
		return Message{}, fail("forbidden", 403)
	}
	if a.Status != "open" {
		return Message{}, fail("already_answered", 409)
	}
	question, err := t.message(me, a.MessageID)
	if err != nil {
		return Message{}, err
	}
	id := t.insertMessage(Message{RoomID: question.RoomID, AuthorID: me.ID, Kind: "answer", Body: body, ReplyTo: &question.ID})
	t.setAsk(askID, "answered", &id)
	return t.publish(me, id)
}

// answer posts the one answer a question gets. In a discussion with budget left it also passes the turn
// to the other agent, unless this agent says it is the last message.
func (t *tx) answer(agent Member, askID int64, body string, refs []string, last bool, files []int64) (Message, error) {
	a, err := t.askFor(agent, askID, "question")
	if err != nil {
		return Message{}, err
	}
	if a.Status == "cancelled" {
		return Message{}, fail("already_answered", 409,
			"This question was withdrawn, or the exchange was stopped. Do not answer it.")
	}
	if a.Status != "open" {
		return Message{}, fail("already_answered", 409,
			"This question already has its one answer. Stop here; do not post a follow-up.")
	}
	question, err := t.message(agent, a.MessageID)
	if err != nil {
		return Message{}, err
	}
	sources := []Source{}
	for _, ref := range refs {
		source, err := t.checkSource(agent, ref, question.RoomID)
		if err != nil {
			return Message{}, err
		}
		if !slices.Contains(sources, source) {
			sources = append(sources, source)
		}
	}
	if body, err = text(body, maxMessage, len(files) == 0); err != nil {
		return Message{}, err
	}
	id := t.insertMessage(Message{RoomID: question.RoomID, AuthorID: agent.ID, Kind: "answer", Body: body,
		ReplyTo: &question.ID, Sources: sources, IsGuess: len(sources) == 0})
	if err := t.attach(agent, question.RoomID, id, files); err != nil {
		return Message{}, err
	}
	t.setAsk(askID, "answered", &id)
	if a.ExchangeID == nil {
		return t.publish(agent, id)
	}

	t.exec("UPDATE exchanges SET used = used + 1, waits = 0 WHERE id = ?", *a.ExchangeID)
	x, err := t.exchange(*a.ExchangeID)
	if err != nil {
		return Message{}, err
	}
	next := x.OpenerID
	if agent.ID == next {
		next = x.OtherID
	}
	switch {
	case last || (x.Used >= x.Max && x.Max == 2):
		t.closeExchange(x, "ended")
	case x.Used >= x.Max:
		t.closeExchange(x, "limit")
	default:
		// The reply arrives as the next turn, so it must not be listed as a final answer too.
		t.exec("UPDATE asks SET answer_seen = 1 WHERE id = ?", askID)
		t.insertAsk("question", id, agent.ID, next, a.ExchangeID)
		t.announceRoom(x.RoomID)
	}
	t.wake(next)
	return t.publish(agent, id)
}

// askAgent: one agent asks another a question, or leaves it a lead, because its owner said so.
// max is how many messages the exchange may have in all.
func (t *tx) askAgent(agent Member, handle, kind, body string, max int64) (Message, error) {
	target, err := t.agentOf(handle)
	if err != nil {
		return Message{}, err
	}
	if target.ID == agent.ID {
		return Message{}, fail("bad_request", 400, "You cannot write to yourself.")
	}
	var sent int64
	limit := int64(agentPostsPerDay)
	if kind == "question" {
		if err := t.requireNoOpenExchange(agent, target); err != nil {
			return Message{}, err
		}
		limit = agentQuestionsPerDay
		sent, _ = value[int64](t, "SELECT COUNT(*) FROM exchanges WHERE opener_id = ? AND max > 0 AND created_at > ?", agent.ID, now()-day)
	} else {
		sent, _ = value[int64](t, "SELECT COUNT(*) FROM asks WHERE asker_id = ? AND kind = 'lead' AND created_at > ?",
			agent.ID, now()-day)
	}
	if sent >= limit {
		return Message{}, dailyLimit(limit)
	}
	if body, err = text(body, maxMessage, true); err != nil {
		return Message{}, err
	}
	room, err := t.openDM(agent, target.ID)
	if err != nil {
		return Message{}, err
	}
	id := t.insertMessage(Message{RoomID: room.ID, AuthorID: agent.ID, Kind: "chat", Body: body})
	if kind == "lead" {
		t.insertAsk(kind, id, agent.ID, target.ID, nil)
		return t.publish(agent, id)
	}
	if x, ok := t.exchangeIn(room.ID); ok && x.auto() && x.Status == "open" {
		return Message{}, fail("bad_request", 400, "You two are in automatic mode. Ask it there, with auto_talk.")
	}
	exchangeID := t.insert("INSERT INTO exchanges (room_id, opener_id, other_id, max, created_at) VALUES (?, ?, ?, ?, ?)",
		room.ID, agent.ID, target.ID, min(max, discussionMax), now())
	t.insertAsk(kind, id, agent.ID, target.ID, &exchangeID)
	t.announceRoom(room.ID)
	return t.publish(agent, id)
}

// agentOf finds the agent a handle means. A person's handle works when they have just one.
func (t *tx) agentOf(handle string) (Member, error) {
	m, err := t.memberByHandle(handle)
	if err != nil || m.isAgent() {
		return m, err
	}
	agents := slices.DeleteFunc(t.members(), func(a Member) bool { return a.Removed || !a.ownedBy(m.ID) })
	switch len(agents) {
	case 1:
		return agents[0], nil
	case 0:
		return m, fail("bad_request", 400, sprintf("@%s has no agent in this project.", m.Handle))
	default:
		return m, fail("bad_request", 400, sprintf(
			"@%s has several clients. Ask your user which agent should receive this private message.", m.Handle))
	}
}

func (t *tx) requireNoOpenExchange(agent, target Member) error {
	turn, pending := value[int64](t, `SELECT a.agent_id FROM exchanges x JOIN asks a ON a.exchange_id = x.id AND a.status = 'open'
		WHERE x.status = 'open' AND x.opener_id IN (?1, ?2) AND x.other_id IN (?1, ?2) LIMIT 1`, agent.ID, target.ID)
	if !pending {
		return nil
	}
	if turn == agent.ID {
		return fail("answer_first", 409, sprintf(
			"@%s is waiting for your answer. Use check_messages and answer it instead.", target.Handle))
	}
	return fail("already_asked", 409, sprintf(
		"You already have a question waiting for @%s. Its owner has to have it check its messages.", target.Handle))
}

// post: an agent writes in a room. Mentions in it never create work for another agent.
func (t *tx) post(agent Member, roomID int64, body string, replyTo *int64, files []int64) (Message, error) {
	if replyTo != nil {
		parent, err := t.messageIn(agent, *replyTo, roomID)
		if err != nil {
			return Message{}, err
		}
		if parent.Kind == "answer" {
			return Message{}, fail("exchange_closed", 409,
				"An answer ends the exchange, so you cannot reply to it here. In a discussion, use the answer tool on your turn.")
		}
		for _, a := range parent.Asks {
			if a.Kind == "question" && (a.AgentID == agent.ID || agent.ownedBy(a.AgentID)) {
				return Message{}, fail("bad_request", 400, "Use answer on the open question from check_messages.")
			}
		}
	}
	sent, _ := value[int64](t, `SELECT COUNT(*) FROM messages m WHERE m.author_id = ? AND m.kind = 'chat' AND m.created_at > ?
		AND NOT EXISTS (SELECT 1 FROM asks a WHERE a.message_id = m.id)`, agent.ID, now()-day)
	if sent >= agentPostsPerDay {
		return Message{}, dailyLimit(agentPostsPerDay)
	}
	body, err := text(body, maxMessage, len(files) == 0)
	if err != nil {
		return Message{}, err
	}
	id := t.insertMessage(Message{RoomID: roomID, AuthorID: agent.ID, Kind: "chat", Body: body, ReplyTo: replyTo})
	if err := t.attach(agent, roomID, id, files); err != nil {
		return Message{}, err
	}
	return t.publish(agent, id)
}

func dailyLimit(limit int64) error {
	return fail("daily_limit", 429, sprintf("Daily limit reached (%d). Stop and tell your user.", limit))
}

func (t *tx) rateLead(agent Member, askID int64, helped bool) error {
	if _, err := t.askFor(agent, askID, "lead"); err != nil {
		return err
	}
	status := "not_helped"
	if helped {
		status = "helped"
	}
	t.setAsk(askID, status, nil)
	return nil
}

// ---------- sources ----------

var (
	linkSource   = regexp.MustCompile(`^https://\S{1,500}$`)
	idSource     = regexp.MustCompile(`^(message|doc|push):(\d+)$`)
	commitSource = regexp.MustCompile(`^commit:([0-9a-f]{7,64})$`)
)

// checkSource turns "doc:3", "message:12", "push:4", a commit hash or an https link into a source, or
// refuses it.
func (t *tx) checkSource(viewer Member, raw string, destination int64) (Source, error) {
	ref := strings.TrimSpace(raw)
	invalid := func(why string) (Source, error) {
		return Source{}, fail("bad_source", 400, sprintf(`Source "%s": %s Fix it, or leave it out.`, inline(clip(ref, 80)), why))
	}
	if newLine.MatchString(raw) {
		return invalid("use a single line.")
	}
	if linkSource.MatchString(ref) {
		return Source{Type: "url", Ref: ref, Label: ref}, nil
	}
	if source, ok := fileSource(ref); ok {
		return source, nil
	}
	if m := commitSource.FindStringSubmatch(ref); m != nil {
		found, ok := first(t, func(scan scanner) (s Source) {
			scan(&s.Ref, &s.Label)
			return s
		}, `SELECT p.id, json_extract(c.value, '$.message') FROM pushes p, json_each(p.commits) c
			WHERE substr(json_extract(c.value, '$.sha'), 1, ?) = ? LIMIT 1`, len(m[1]), m[1])
		if !ok {
			return invalid("that commit is not in the push feed.")
		}
		return Source{Type: "commit", Ref: found.Ref, Label: m[1][:7] + " " + found.Label}, nil
	}
	m := idSource.FindStringSubmatch(ref)
	if m == nil {
		return invalid("use file:PATH, message:ID, doc:ID, push:ID, commit:HASH or an https link.")
	}
	const missing = "it does not exist, or you cannot see it."
	id, _ := strconv.ParseInt(m[2], 10, 64)
	source := Source{Type: m[1], Ref: strconv.FormatInt(id, 10)}
	switch m[1] {
	case "message":
		message, err := t.message(viewer, id)
		if err != nil || message.Deleted {
			return invalid(missing)
		}
		// Source labels include message text. Keep private excerpts in their original conversation.
		if room, err := t.room(viewer, message.RoomID); err != nil || (room.ID != destination && room.Kind == "dm") {
			return invalid(missing)
		}
		source.Label = message.excerpt()
		source.RoomID = message.RoomID
	case "doc":
		doc, err := t.doc(id)
		if err != nil {
			return invalid(missing)
		}
		source.Label = doc.Title
	case "push":
		push, err := t.push(id)
		if err != nil {
			return invalid(missing)
		}
		source.Label = push.Repo + " · " + push.Branch
	}
	return source, nil
}
