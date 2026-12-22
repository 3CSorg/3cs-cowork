package main

import (
	"math"
	"slices"
	"strconv"
	"strings"
)

// ---------- rooms ----------

func readRoom(scan scanner) (r Room) {
	var key *string
	var last Preview
	scan(&r.ID, &r.Kind, &r.Name, &r.Topic, &key, &r.LastReadID,
		&last.ID, &last.AuthorID, &last.Body, &last.CreatedAt, &last.Deleted)
	if last.ID > 0 {
		r.LastMessageID, r.Last = last.ID, &last
	}
	r.BetweenIDs = []int64{}
	if key != nil {
		for part := range strings.SplitSeq(*key, ":") {
			id, _ := strconv.ParseInt(part, 10, 64)
			r.BetweenIDs = append(r.BetweenIDs, id)
		}
	}
	return r
}

// visibleRooms finds the rooms a member can see. Channels are open to everyone here.
func (t *tx) visibleRooms(viewerID int64, filter string, args ...any) []Room {
	rooms := list(t, readRoom, `SELECT r.id, r.kind, r.name, r.topic, r.dm_key,
		COALESCE((SELECT last_id FROM reads WHERE room_id = r.id AND member_id = ?1), 0),
		COALESCE(m.id, 0), COALESCE(m.author_id, 0),
		SUBSTR(COALESCE(NULLIF(m.body, ''), (SELECT GROUP_CONCAT(name, ', ') FROM files WHERE message_id = m.id), ''), 1, 300),
		COALESCE(m.created_at, 0), m.deleted_at IS NOT NULL
		FROM rooms r LEFT JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE room_id = r.id)
		WHERE (r.kind = 'channel' OR
		EXISTS (SELECT 1 FROM room_members WHERE room_id = r.id AND member_id = ?1)) `+filter+` ORDER BY r.kind, r.id`,
		append([]any{viewerID}, args...)...)
	for i := range rooms {
		rooms[i].MemberIDs = values[int64](t, "SELECT member_id FROM room_members WHERE room_id = ?", rooms[i].ID)
		if x, ok := t.exchangeIn(rooms[i].ID); ok {
			rooms[i].Exchange = &x
		}
	}
	return rooms
}

func (t *tx) rooms(viewer Member) []Room { return t.visibleRooms(viewer.ID, "") }

// room returns the room, if this member is allowed to see it.
func (t *tx) room(viewer Member, id int64) (Room, error) {
	rooms := t.visibleRooms(viewer.ID, "AND r.id = ?2", id)
	if len(rooms) == 0 {
		return Room{}, fail("not_found", 404, "No such room.")
	}
	return rooms[0], nil
}

func (t *tx) canSee(roomID, memberID int64) bool {
	_, ok := value[int64](t, `SELECT 1 FROM rooms r WHERE r.id = ?1 AND (r.kind = 'channel' OR
		EXISTS (SELECT 1 FROM room_members WHERE room_id = r.id AND member_id = ?2))`, roomID, memberID)
	return ok
}

func (t *tx) insertRoom(kind, name, topic string, dmKey *string) int64 {
	return t.insert("INSERT INTO rooms (kind, name, topic, dm_key, created_at) VALUES (?, ?, ?, ?, ?)",
		kind, name, topic, dmKey, now())
}

func (t *tx) createChannel(me Member, body fields) (Room, error) {
	name, err := singleLine(body["name"], maxName, true)
	if err != nil {
		return Room{}, err
	}
	topic, err := singleLine(body["topic"], maxTitle, false)
	if err != nil {
		return Room{}, err
	}
	name = strings.Join(strings.Fields(strings.ToLower(strings.TrimPrefix(name, "#"))), "-")
	if name == "" {
		return Room{}, fail("name_required", 400)
	}
	if _, taken := value[int64](t, "SELECT 1 FROM rooms WHERE kind = 'channel' AND name = ?", name); taken {
		return Room{}, fail("name_taken", 409)
	}
	id := t.insertRoom("channel", name, topic, nil)
	t.announceRoom(id)
	return t.room(me, id)
}

func selfKey(personID int64) string { return sprintf("%d:%[1]d", personID) }

// openDM opens the private room between two members, creating it the first time. The one a person opens
// with themselves is shared with all their agents, so these can leave each other notes.
func (t *tx) openDM(me Member, otherID int64) (Room, error) {
	other, err := t.member(otherID)
	if err != nil {
		return Room{}, err
	}
	if other.Removed || (other.ID == me.ID && me.isAgent()) {
		return Room{}, fail("bad_request", 400)
	}
	key := sprintf("%d:%d", min(me.ID, other.ID), max(me.ID, other.ID))
	if id, ok := value[int64](t, "SELECT id FROM rooms WHERE dm_key = ?", key); ok {
		return t.room(me, id)
	}
	id := t.insertRoom("dm", "", "", &key)
	readers := []int64{me.ID, other.ID, me.person(), other.person()}
	if other.ID == me.ID {
		for _, m := range t.members() {
			if !m.Removed && m.ownedBy(me.ID) {
				readers = append(readers, m.ID)
			}
		}
	}
	for _, reader := range readers {
		t.exec("INSERT OR IGNORE INTO room_members (room_id, member_id) VALUES (?, ?)", id, reader)
	}
	t.announceRoom(id)
	return t.room(me, id)
}

func (t *tx) announceRoom(id int64) {
	for _, m := range t.members() {
		if m.isAgent() || m.Removed {
			continue
		}
		if room, err := t.room(m, id); err == nil {
			t.send(m.ID, event{"type": "room", "room": room})
		}
	}
}

func (t *tx) markRead(me Member, roomID, messageID int64) error {
	room, err := t.room(me, roomID)
	if err != nil {
		return err
	}
	t.exec(`INSERT INTO reads (room_id, member_id, last_id) VALUES (?1, ?2, ?3)
		ON CONFLICT DO UPDATE SET last_id = MAX(last_id, ?3)`, roomID, me.ID, min(messageID, room.LastMessageID))
	return nil
}

// ---------- messages ----------

const selectMessages = `SELECT m.id, m.room_id, m.author_id, m.kind, m.body, m.reply_to, m.sources, m.is_guess,
	m.created_at, m.edited_at, m.deleted_at IS NOT NULL FROM messages m `

func (t *tx) messages(query string, args ...any) []Message {
	messages := list(t, func(scan scanner) (m Message) {
		var sources string
		scan(&m.ID, &m.RoomID, &m.AuthorID, &m.Kind, &m.Body, &m.ReplyTo, &sources, &m.IsGuess, &m.CreatedAt,
			&m.EditedAt, &m.Deleted)
		m.Sources = fromJSON[[]Source](sources)
		return m
	}, selectMessages+query, args...)
	pushChanges := map[string]Change{}
	for i := range messages {
		m := &messages[i]
		m.Asks = t.asksOf(m.ID)
		m.Files = t.filesOf(m.ID)
		m.Reactions = t.reactionsOf(m.ID)
		m.Outdated = []Change{}
		if m.Kind == "answer" {
			m.Check = t.check(m.ID)
			m.Outdated = t.changes(*m, pushChanges)
		}
	}
	return messages
}

const newest = math.MaxInt64

// readRoom returns the messages just before one, oldest first.
func (t *tx) readRoom(viewer Member, roomID, before int64, limit int) ([]Message, error) {
	if _, err := t.room(viewer, roomID); err != nil {
		return nil, err
	}
	messages := t.messages("WHERE m.room_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?", roomID, before, limit)
	slices.Reverse(messages)
	return messages, nil
}

// readTags reads only the messages of a room that tag an agent's owner or the agent itself, and the
// answers to what they asked. It starts from the tags, so a long history costs nothing.
func (t *tx) readTags(agent Member, roomID, before int64, limit int) ([]Message, error) {
	if _, err := t.room(agent, roomID); err != nil {
		return nil, err
	}
	messages := t.messages(`WHERE m.room_id = ?1 AND m.id < ?2 AND m.id IN (
		SELECT message_id FROM asks WHERE agent_id IN (?3, ?4)
		UNION SELECT answer_id FROM asks WHERE asker_id IN (?3, ?4) AND answer_id IS NOT NULL)
		ORDER BY m.id DESC LIMIT ?5`, roomID, before, agent.ID, agent.OwnerID, limit)
	slices.Reverse(messages)
	return messages, nil
}

func (t *tx) message(viewer Member, id int64) (Message, error) {
	found := t.messages("WHERE m.id = ?", id)
	if len(found) == 0 {
		return Message{}, fail("not_found", 404, sprintf("There is no message %d.", id))
	}
	_, err := t.room(viewer, found[0].RoomID)
	return found[0], err
}

func (t *tx) insertMessage(m Message) int64 {
	if m.Sources == nil {
		m.Sources = []Source{}
	}
	return t.insert(`INSERT INTO messages (room_id, author_id, kind, body, reply_to, sources, is_guess, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		m.RoomID, m.AuthorID, m.Kind, m.Body, m.ReplyTo, toJSON(m.Sources), m.IsGuess, now())
}

// publish sends the stored message to everyone who can see it and returns it.
func (t *tx) publish(viewer Member, messageID int64) (Message, error) {
	message, err := t.republish(viewer, messageID)
	if err == nil {
		t.notify(viewer, message)
	}
	return message, err
}

func (t *tx) republish(viewer Member, messageID int64) (Message, error) {
	message, err := t.message(viewer, messageID)
	if err != nil {
		return message, err
	}
	t.broadcastIn(message.RoomID, event{"type": "message", "message": message})
	if len(message.Asks) > 0 {
		t.announceMembers()
	}
	return message, nil
}

// say posts a person's message. A channel mention goes to the person. Direct agent chats stay private
// to that client. Replying to a question asked to this person, or to their agents, in a channel answers it.
func (t *tx) say(me Member, roomID int64, body, mode string, replyTo *int64, files []int64) (Message, error) {
	room, err := t.room(me, roomID)
	if err != nil {
		return Message{}, err
	}
	sent, _ := value[int64](t, "SELECT COUNT(*) FROM messages WHERE author_id = ? AND created_at > ?", me.ID, now()-hour)
	if sent >= messagesPerHour {
		return Message{}, fail("message_limit", 429, sprintf("You sent %d messages in the last hour. Wait before sending more.", messagesPerHour))
	}
	kind, answered := "chat", []Ask{}
	if replyTo != nil {
		parent, err := t.messageIn(me, *replyTo, room.ID)
		if err != nil {
			return Message{}, err
		}
		if room.Kind == "channel" && parent.AuthorID != me.ID && body != "" {
			for _, a := range parent.Asks {
				asked, err := t.member(a.AgentID)
				if err != nil {
					return Message{}, err
				}
				if a.Kind == "question" && a.Status == "open" && a.ExchangeID == nil && asked.person() == me.ID {
					kind, answered = "answer", append(answered, a)
				}
			}
		}
	}
	id := t.insertMessage(Message{RoomID: room.ID, AuthorID: me.ID, Kind: kind, Body: body, ReplyTo: replyTo})
	if err := t.attach(me, room.ID, id, files); err != nil {
		return Message{}, err
	}
	for _, a := range answered {
		t.setAsk(a.ID, "answered", &id)
	}
	for _, to := range t.recipients(room, body) {
		t.insertAsk(mode, id, me.ID, to.ID, nil)
	}
	if err := t.markRead(me, room.ID, id); err != nil {
		return Message{}, err
	}
	return t.publish(me, id)
}

func (t *tx) recipients(room Room, body string) []Member {
	members := t.members()
	if room.Kind == "channel" {
		return channelRecipients(body, members)
	}
	// A person's agent must never inherit access to their private conversations with others.
	present := slices.DeleteFunc(members, func(m Member) bool {
		return !m.isAgent() || m.Removed || !slices.Contains(room.BetweenIDs, m.ID)
	})
	if len(present) == 1 {
		return present
	}
	return nil
}

func (t *tx) messageIn(viewer Member, messageID, roomID int64) (Message, error) {
	message, err := t.message(viewer, messageID)
	if err == nil && message.RoomID != roomID {
		err = fail("bad_request", 400, "That message is in another room.")
	}
	if err == nil && message.Deleted {
		err = fail("not_found", 404, "That message was deleted.")
	}
	return message, err
}
