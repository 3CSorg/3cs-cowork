package main

import "strings"

// Changing messages after they are posted. A deleted message keeps its place, without its content, so
// that replies and questions still point somewhere.

// excerpt is the start of a message on one line, used as the label of sources that cite it.
func (m Message) excerpt() string { return clip(strings.Join(strings.Fields(m.Body), " "), 60) }

// editMessage: you can only edit what you wrote yourself, so nobody puts words in an agent's mouth.
// Questions already asked stay as they are, and new mentions ask nothing.
func (t *tx) editMessage(me Member, id int64, body string) (Message, error) {
	m, err := t.message(me, id)
	if err != nil {
		return m, err
	}
	switch {
	case m.Deleted:
		return m, fail("not_found", 404)
	case m.AuthorID != me.ID:
		return m, fail("forbidden", 403)
	case body == "" && len(m.Files) == 0:
		return m, fail("empty", 400, "The text is empty.")
	case body == m.Body:
		return m, nil
	}
	t.exec("UPDATE messages SET body = ?, edited_at = ? WHERE id = ?", body, now(), id)
	t.exec("DELETE FROM answer_checks WHERE message_id = ?", id) // It was about the old text.
	for _, a := range m.Asks {
		if a.AnswerID != nil {
			t.exec("DELETE FROM answer_checks WHERE message_id=? AND valid", *a.AnswerID)
			if _, err := t.republish(me, *a.AnswerID); err != nil {
				return m, err
			}
		}
	}
	m.Body = body
	t.relabel(id, m.excerpt())
	return t.republish(me, id)
}

// deleteMessage: you can delete what you wrote, and what your agents posted in channels, where it appears
// under your name. Discussions between agents stay whole.
func (t *tx) deleteMessage(me Member, id int64) (Message, error) {
	m, err := t.message(me, id)
	if err != nil {
		return m, err
	}
	author, err := t.member(m.AuthorID)
	if err != nil {
		return m, err
	}
	room, err := t.room(me, m.RoomID)
	if err != nil {
		return m, err
	}
	if m.AuthorID != me.ID && !(author.ownedBy(me.ID) && room.Kind == "channel") {
		return m, fail("forbidden", 403)
	}
	if m.Deleted {
		return m, nil
	}
	t.exec("UPDATE messages SET body = '', sources = '[]', is_guess = 0, deleted_at = ? WHERE id = ?", now(), id)
	t.exec("DELETE FROM files WHERE message_id = ?", id)
	t.exec("DELETE FROM reactions WHERE message_id = ?", id)
	t.exec("DELETE FROM answer_checks WHERE message_id = ?", id)
	t.relabel(id, sprintf("message:%d", id))
	for _, a := range m.Asks {
		if a.Status == "open" {
			t.setAsk(a.ID, "cancelled", nil)
		}
	}
	// Without its answer, a question is open again, unless nobody is left to answer it.
	for _, a := range list(t, readAsk, selectAsks+"WHERE a.answer_id = ? AND a.exchange_id IS NULL", id) {
		question, err := t.message(me, a.MessageID)
		if err != nil {
			return m, err
		}
		target, err := t.member(a.AgentID)
		if err != nil {
			return m, err
		}
		status := "open"
		if question.Deleted || target.Removed {
			status = "cancelled"
		}
		t.exec("UPDATE asks SET status = ?, answer_id = NULL, answer_seen = 0 WHERE id = ?", status, a.ID)
		t.announceAsks(a.MessageID)
	}
	return t.republish(me, id)
}

// relabel updates the excerpt kept by answers that cite a message, so the old text is not left there.
func (t *tx) relabel(id int64, label string) {
	citing := t.messages(`WHERE EXISTS (SELECT 1 FROM json_each(m.sources) s WHERE json_extract(s.value, '$.type') = 'message'
		AND json_extract(s.value, '$.ref') = ?)`, sprintf("%d", id))
	for _, m := range citing {
		for i, s := range m.Sources {
			if s.Type == "message" && s.Ref == sprintf("%d", id) {
				m.Sources[i].Label = label
			}
		}
		t.exec("UPDATE messages SET sources = ? WHERE id = ?", toJSON(m.Sources), m.ID)
		// Some may be in rooms this person cannot see.
		t.broadcastIn(m.RoomID, event{"type": "message", "message": m})
	}
}
