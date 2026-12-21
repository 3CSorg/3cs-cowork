package main

import (
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"time"
	_ "time/tzdata"
)

func notificationDefaults(scope string) map[string]any {
	switch scope {
	case "account":
		return map[string]any{
			"pausedUntil": nil, "preview": true,
			"quiet": map[string]any{
				"on": false, "from": "22:00", "to": "08:00", "timeZone": "UTC",
				"days": []any{float64(0), float64(1), float64(2), float64(3), float64(4), float64(5), float64(6)},
			},
		}
	case "project":
		return map[string]any{
			"dm": true, "question": true, "lead": true, "agentQuestion": true, "agentLead": true,
			"answer": true, "stuck": true, "message": false, "agentMessage": false,
		}
	}
	return map[string]any{}
}

func (t *tx) preferences(id int64, scope string) map[string]any {
	p := notificationDefaults(scope)
	if raw, ok := value[string](t, "SELECT settings FROM notification_settings WHERE member_id=? AND scope=?", id, scope); ok {
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			panic(dbError{err})
		}
	}
	return p
}

func mergePreferences(p, patch map[string]any, visible func(int64) bool) error {
	bad := fail("bad_request", 400)
	for k, v := range patch {
		if visible != nil {
			room, err := strconv.ParseInt(k, 10, 64)
			if err != nil || room <= 0 || strconv.FormatInt(room, 10) != k {
				return bad
			}
			if !visible(room) {
				return fail("not_found", 404)
			}
			switch v {
			case nil:
				delete(p, k)
				continue
			case "none", "tags", "all":
			default:
				return bad
			}
		} else {
			if _, ok := p[k]; !ok {
				return bad
			}
			switch k {
			case "quiet":
				q, ok := v.(map[string]any)
				if !ok {
					return bad
				}
				if err := mergePreferences(p[k].(map[string]any), q, nil); err != nil {
					return err
				}
				continue
			case "pausedUntil":
				if v != nil {
					n, ok := v.(float64)
					if !ok || n < 0 || n > 9007199254740991 || float64(int64(n)) != n {
						return bad
					}
				}
			case "from", "to":
				s, _ := v.(string)
				if _, err := time.Parse("15:04", s); err != nil || len(s) != 5 {
					return bad
				}
			case "timeZone":
				s, _ := v.(string)
				if s == "" || s == "Local" || len(s) > 100 {
					return bad
				}
				if _, err := time.LoadLocation(s); err != nil {
					return bad
				}
			case "days":
				days, ok := v.([]any)
				if !ok || len(days) > 7 {
					return bad
				}
				for i, d := range days {
					n, ok := d.(float64)
					if !ok || n < 0 || n > 6 || float64(int(n)) != n || slices.Contains(days[:i], d) {
						return bad
					}
				}
			default:
				if _, ok := v.(bool); !ok {
					return bad
				}
			}
		}
		p[k] = v
	}
	return nil
}

func (s *Server) notificationSettings(w http.ResponseWriter, r *http.Request) error {
	home, me, err := s.account(r)
	if err != nil {
		return err
	}
	body, err := readBody(w, r)
	if err != nil {
		return err
	}
	project, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	for k, v := range body {
		if _, ok := v.(map[string]any); !ok || (k != "project" && k != "rooms" && k != "account") {
			return fail("bad_request", 400)
		}
	}
	settings := fields{}
	update := func(t *tx, id int64, scope string) error {
		p := t.preferences(id, scope)
		settings[scope] = p
		if patch, ok := body[scope].(map[string]any); ok {
			var visible func(int64) bool
			if scope == "rooms" {
				visible = func(room int64) bool { return t.canSee(room, id) }
			}
			if err := mergePreferences(p, patch, visible); err != nil {
				return err
			}
			t.exec("INSERT OR REPLACE INTO notification_settings VALUES (?,?,?)", id, scope, toJSON(p))
		}
		return nil
	}
	// Validate account changes before committing any project changes.
	if patch, ok := body["account"].(map[string]any); ok {
		if err := mergePreferences(notificationDefaults("account"), patch, nil); err != nil {
			return err
		}
	}
	err = project.do(func(t *tx) error {
		m, err := enter(t)
		if err != nil {
			return err
		}
		if err = update(t, m.ID, "project"); err != nil {
			return err
		}
		return update(t, m.ID, "rooms")
	})
	if err != nil {
		return err
	}
	if err = home.do(func(t *tx) error { return update(t, me.ID, "account") }); err != nil {
		return err
	}
	if r.Method == "PUT" {
		reply(w, settings, nil)
	} else {
		reply(w, fields{"publicKey": s.hubs.notifications.public, "settings": settings}, nil)
	}
	return nil
}

func muted(p map[string]any, now time.Time) bool {
	until, _ := p["pausedUntil"].(float64)
	if until > float64(now.UnixMilli()) {
		return true
	}
	q := p["quiet"].(map[string]any)
	if q["on"] != true {
		return false
	}
	zone, err := time.LoadLocation(q["timeZone"].(string))
	if err != nil {
		return true
	}
	local := now.In(zone)
	day := int(local.Weekday())
	clock := local.Format("15:04")
	from, to := q["from"].(string), q["to"].(string)
	if from < to && (clock < from || clock >= to) {
		return false
	}
	if from > to && clock < from {
		if clock >= to {
			return false
		}
		day = (day + 6) % 7
	}
	return slices.Contains(q["days"].([]any), any(float64(day)))
}
