package main

import (
	"net/http"
	"regexp"
	"slices"
	"strings"
)

// Emoji that people put on messages. They ask nothing of anyone, so nobody is notified.

// One emoji: a flag, a keycap, the flag of a region such as Scotland, or pictures joined into one. The app
// offers the emoji to choose from; this only keeps text and long strings out.
var emojiPattern = func() *regexp.Regexp {
	const picture = `[©®‼⁉™ℹ←-⇿⌀-⏿Ⓜ■-➿⤀-⥿⬀-⯿〰〽㊗㊙\x{1F000}-\x{1F1E5}\x{1F200}-\x{1F3FA}\x{1F400}-\x{1FAFF}]\x{FE0F}?[\x{1F3FB}-\x{1F3FF}]?`
	return regexp.MustCompile(`^(?:[\x{1F1E6}-\x{1F1FF}]{2}|[0-9#*]\x{FE0F}?\x{20E3}|\x{1F3F4}[\x{E0061}-\x{E007A}]{2,6}\x{E007F}|` +
		picture + `(?:\x{200D}` + picture + `){0,7})$`)
}()

// react adds or removes one emoji of this person. Doing it twice changes nothing.
func (t *tx) react(me Member, id int64, emoji string, on bool) (Message, error) {
	if !emojiPattern.MatchString(emoji) {
		return Message{}, fail("bad_request", 400)
	}
	m, err := t.message(me, id)
	if err != nil {
		return m, err
	}
	if m.Deleted {
		return m, fail("not_found", 404)
	}
	known := slices.ContainsFunc(m.Reactions, func(r Reaction) bool { return r.Emoji == emoji })
	switch {
	case !on:
		t.exec("DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND member_id = ?", id, emoji, me.ID)
	case !known && len(m.Reactions) >= maxReactions:
		return m, fail("reaction_limit", 429)
	default:
		t.exec("INSERT OR IGNORE INTO reactions (message_id, emoji, member_id, created_at) VALUES (?, ?, ?, ?)", id, emoji, me.ID, now())
	}
	m.Reactions = t.reactionsOf(id)
	t.broadcastIn(m.RoomID, event{"type": "message", "message": m})
	return m, nil
}

// reactionsOf groups them by emoji, in the order they were first used.
func (t *tx) reactionsOf(messageID int64) []Reaction {
	reactions := []Reaction{}
	list(t, func(scan scanner) (none struct{}) {
		var emoji string
		var member int64
		scan(&emoji, &member)
		i := slices.IndexFunc(reactions, func(r Reaction) bool { return r.Emoji == emoji })
		if i < 0 {
			i = len(reactions)
			reactions = append(reactions, Reaction{Emoji: emoji})
		}
		reactions[i].MemberIDs = append(reactions[i].MemberIDs, member)
		return none
	}, "SELECT emoji, member_id FROM reactions WHERE message_id = ? ORDER BY created_at, rowid", messageID)
	return reactions
}

// reactions says who reacted, for agents.
func (c *session) reactions(m Message) string {
	if len(m.Reactions) == 0 {
		return ""
	}
	all := []string{}
	for _, r := range m.Reactions {
		names := []string{}
		for _, id := range r.MemberIDs {
			names = append(names, "@"+inline(c.names[id].Handle))
		}
		all = append(all, r.Emoji+" "+strings.Join(names, " "))
	}
	return " [reactions: " + strings.Join(all, ", ") + "]"
}

// favorites reads or replaces someone's favorite emoji, which are the same in all their projects.
func (s *Server) favorites(w http.ResponseWriter, r *http.Request) error {
	home, me, err := s.account(r)
	if err != nil {
		return err
	}
	emoji := []string{}
	if r.Method == http.MethodPut {
		body, err := readBody(w, r)
		if err != nil {
			return err
		}
		given, ok := body["emoji"].([]any)
		if !ok || len(given) > maxFavorites {
			return fail("bad_request", 400)
		}
		for _, v := range given {
			one, _ := v.(string)
			if !emojiPattern.MatchString(one) {
				return fail("bad_request", 400)
			}
			if !slices.Contains(emoji, one) {
				emoji = append(emoji, one)
			}
		}
		err = home.do(func(t *tx) error {
			t.exec("INSERT OR REPLACE INTO favorites (member_id, emoji) VALUES (?, ?)", me.ID, toJSON(emoji))
			return nil
		})
		if err != nil {
			return err
		}
	} else if emoji, err = ask(home, func(t *tx) ([]string, error) {
		if kept, ok := value[string](t, "SELECT emoji FROM favorites WHERE member_id = ?", me.ID); ok {
			return fromJSON[[]string](kept), nil
		}
		return []string{}, nil
	}); err != nil {
		return err
	}
	reply(w, map[string]any{"emoji": emoji}, nil)
	return nil
}
