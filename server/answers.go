package main

import (
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// ---------- can an answer still be trusted? ----------

// Check is what someone last said about an answer.
type Check struct {
	Valid bool  `json:"valid"`
	By    int64 `json:"by"`
	At    int64 `json:"at"`
}

// Change is something an answer relied on that is different now.
type Change struct {
	Type string `json:"type"` // "doc", "file", "question" or "message"
	Ref  string `json:"ref"`  // the doc or message, or the push that changed the file
	// The doc's title, the file's path or the message's text.
	Label string `json:"label"`
	At    int64  `json:"at"`
}

func (t *tx) check(messageID int64) *Check {
	c, ok := first(t, func(scan scanner) (c Check) {
		scan(&c.Valid, &c.By, &c.At)
		return c
	}, "SELECT valid, member_id, created_at FROM answer_checks WHERE message_id = ?", messageID)
	if !ok {
		return nil
	}
	return &c
}

var githubFile = regexp.MustCompile(`^https://github\.com/([^/]+/[^/]+)/blob/[^/]+/([^?#]+)`)

// changes finds what is different since an answer was written, or since someone confirmed it.
func (t *tx) changes(m Message, pushChanges map[string]Change) []Change {
	since := m.CreatedAt
	if m.Check != nil && m.Check.Valid {
		since = m.Check.At
	}
	read := func(scan scanner) (c Change) {
		scan(&c.Type, &c.Ref, &c.Label, &c.At)
		return c
	}
	const touched = "SELECT 'file', p.id, f.path, p.created_at FROM push_files f JOIN pushes p ON p.id = f.push_id "
	changes := []Change{}
	add := func(query string, args ...any) {
		if c, ok := first(t, read, query+" LIMIT 1", args...); ok && !slices.Contains(changes, c) {
			changes = append(changes, c)
		}
	}
	if m.ReplyTo != nil {
		add("SELECT 'question', id, '', edited_at FROM messages WHERE id=? AND edited_at>?", *m.ReplyTo, since)
	}
	seen := map[Source]bool{}
	for _, s := range m.Sources {
		if seen[s] {
			continue
		}
		seen[s] = true
		switch s.Type {
		case "doc":
			add(`SELECT 'doc', d.id, d.title, r.created_at FROM docs d JOIN doc_revisions r ON r.doc_id = d.id
				WHERE d.id = ? AND r.created_at > ? ORDER BY r.rev DESC`, s.Ref, since)
		case "message":
			add(`SELECT 'message', m.id, substr(m.body, 1, 60), c.created_at FROM messages m
				JOIN answer_checks c ON c.message_id = m.id WHERE m.id = ? AND NOT c.valid`, s.Ref)
		case "file":
			add(touched+"WHERE f.path = ? AND p.created_at > ? ORDER BY p.id DESC", s.Ref, since)
		case "push", "commit":
			// Find the newest change per cited push just once for this page.
			c, known := pushChanges[s.Ref]
			if !known {
				c, _ = first(t, read, `SELECT 'file', p.id, f.path, p.created_at
					FROM pushes cited JOIN push_files f ON f.push_id=cited.id
					JOIN pushes p ON p.id=(
						SELECT newer.push_id FROM push_files newer JOIN pushes other ON other.id=newer.push_id
						WHERE newer.path=f.path AND newer.push_id>cited.id AND other.source_id=cited.source_id
						ORDER BY newer.push_id DESC LIMIT 1)
					WHERE cited.id=? ORDER BY p.id DESC, f.path LIMIT 1`, s.Ref)
				pushChanges[s.Ref] = c
			}
			if c.At > since && !slices.Contains(changes, c) {
				changes = append(changes, c)
			}
		case "url":
			if link := githubFile.FindStringSubmatch(s.Ref); link != nil {
				add(touched+`JOIN sources s ON s.id = p.source_id
					WHERE s.repo = ? COLLATE NOCASE AND f.path = ? AND p.created_at > ? ORDER BY p.id DESC`,
					link[1], link[2], since)
			}
		}
	}
	return changes
}

// checkAnswer records that an answer is still true, or not anymore. Anyone who can read it may say so.
func (t *tx) checkAnswer(me Member, messageID int64, valid bool) (Message, error) {
	message, err := t.message(me, messageID)
	if err != nil {
		return message, err
	}
	if message.Kind != "answer" || message.Deleted {
		return message, fail("bad_request", 400, "That message is not an answer.")
	}
	t.exec("INSERT OR REPLACE INTO answer_checks (message_id, member_id, valid, created_at) VALUES (?, ?, ?, ?)",
		messageID, me.ID, valid, now())
	return t.republish(me, messageID)
}

// ---------- finding messages ----------

// visible limits a query on messages m to what a member may read: channels, and their own private chats.
const visible = `EXISTS (SELECT 1 FROM rooms r WHERE r.id = m.room_id AND (r.kind = 'channel' OR
	EXISTS (SELECT 1 FROM room_members WHERE room_id = r.id AND member_id = ?1)))`

// search finds messages with every word. Rooms and authors are optional.
func (t *tx) search(viewer Member, query string, room, author *int64) []Message {
	match := searchQuery(query)
	if match == "" {
		return []Message{}
	}
	return t.messages("JOIN messages_fts f ON f.rowid = m.id WHERE messages_fts MATCH ?2 AND "+visible+`
		AND (?3 IS NULL OR m.room_id = ?3) AND (?4 IS NULL OR m.author_id = ?4) ORDER BY rank LIMIT 30`,
		viewer.ID, match, room, author)
}

type Answered struct {
	Question Message `json:"question"`
	Answer   Message `json:"answer"`
	// How much of what was asked the past question covers by itself, from 0 to 1.
	alike float64
	// The same, with its answer.
	score float64
}

// settled says whether an answer can stand in for asking again.
func (a Answered) settled() bool {
	confirmed := a.Answer.Check != nil && a.Answer.Check.Valid
	return len(a.Answer.Outdated) == 0 && (confirmed || !a.Answer.IsGuess)
}

var (
	mentionWord = regexp.MustCompile(`@[\p{L}\p{N}-]+`)
	// Words that say nothing about the subject, in English and French, without accents.
	fillers = strings.Fields(`about and any are but can could did does for from get had has have how into its just
		need not now our please should some that the their them then there these they this use was were what when
		where which who why will with would you your
		aux avec avoir bien ces cette comment dans des donc doit elle encore est etre faire fait faut ils les leur
		mais mes meme nos notre nous ont par pas peut peux plus pour pourquoi quand que quel quelle quels quelles
		qui quoi sans ses son sont sur tes ton tout tous une vos votre vous`)
)

// keywords picks the words that carry a question's subject, in singular.
func keywords(question string) []string {
	words := []string{}
	for _, w := range word.FindAllString(plain(mentionWord.ReplaceAllString(question, " ")), -1) {
		if utf8.RuneCountInString(w) < 3 || slices.Contains(fillers, w) {
			continue
		}
		if len(w) > 3 {
			w = strings.TrimRight(w, "sx")
		}
		if !slices.Contains(words, w) && len(words) < 20 {
			words = append(words, w)
		}
	}
	return words
}

// coverage is the share of keywords a text has.
func coverage(keywords []string, text string) float64 {
	words := word.FindAllString(plain(text), -1)
	found := 0
	for _, k := range keywords {
		if slices.ContainsFunc(words, func(w string) bool { return strings.HasPrefix(w, k) }) {
			found++
		}
	}
	return float64(found) / float64(max(len(keywords), 1))
}

// findAnswers looks for past questions like this one, closest first. Answers marked as no longer true
// are left out.
func (t *tx) findAnswers(viewer Member, question string, limit int) ([]Answered, error) {
	subject := keywords(question)
	if len(subject) == 0 {
		return []Answered{}, nil
	}
	match := make([]string, len(subject))
	for i, k := range subject {
		match[i] = `"` + k + `"*`
	}
	pairs := list(t, func(scan scanner) (p [2]int64) {
		scan(&p[0], &p[1])
		return p
	}, `WITH hits AS (SELECT m.id, f.rank AS score FROM messages m JOIN messages_fts f ON f.rowid = m.id
			WHERE messages_fts MATCH ?2 AND `+visible+` ORDER BY f.rank LIMIT 200)
		SELECT a.message_id, a.answer_id FROM asks a JOIN hits ON hits.id IN (a.message_id, a.answer_id)
		WHERE a.kind = 'question' AND a.answer_id IS NOT NULL
		AND NOT EXISTS (SELECT 1 FROM messages WHERE id = a.message_id AND deleted_at IS NOT NULL)
		AND NOT EXISTS (SELECT 1 FROM answer_checks c WHERE c.message_id = a.answer_id AND NOT c.valid)
		GROUP BY a.message_id, a.answer_id ORDER BY MIN(hits.score)`, viewer.ID, strings.Join(match, " OR "))
	found := []Answered{}
	for _, p := range pairs {
		asked, err := t.message(viewer, p[0])
		if err != nil {
			return nil, err
		}
		answer, err := t.message(viewer, p[1])
		if err != nil {
			return nil, err
		}
		a := Answered{Question: asked, Answer: answer,
			alike: coverage(subject, asked.Body), score: coverage(subject, asked.Body+" "+answer.Body)}
		if a.score >= 0.5 {
			found = append(found, a)
		}
	}
	slices.SortStableFunc(found, func(a, b Answered) int {
		switch {
		case a.score > b.score:
			return -1
		case a.score < b.score:
			return 1
		}
		return 0
	})
	return found[:min(len(found), limit)], nil
}

// alreadyAnswered finds an answer good enough that asking again would only interrupt someone.
func (t *tx) alreadyAnswered(viewer Member, question string) (Answered, bool, error) {
	if len(keywords(question)) < 3 {
		return Answered{}, false, nil // Too vague to tell.
	}
	found, err := t.findAnswers(viewer, question, 5)
	for _, a := range found {
		if a.alike >= 0.75 && a.settled() {
			return a, true, err
		}
	}
	return Answered{}, false, err
}

// ---------- for agents ----------

func (b *toolbox) answers() {
	type findInput struct {
		Question string `json:"question" jsonschema:"What you want to know, in the words someone would have used to ask it"`
	}
	add(b, "find_answer", "Find a past answer", "Looks through questions already answered here, and says whether each answer still holds. It interrupts nobody. Always use it before asking a person or another agent.",
		reads, nil, func(c *session, in findInput) (string, error) {
			found, err := c.findAnswers(c.agent, in.Question, 5)
			if err != nil {
				return "", err
			}
			if len(found) == 0 {
				return "Nobody has answered that here yet. Try search_messages, list_docs or whats_new before asking someone.", nil
			}
			parts := []string{}
			for _, a := range found {
				parts = append(parts, c.describeAnswer(a))
			}
			return strings.Join(parts, "\n\n") + "\n\nIf one settles it, use it, cite it, and ask nobody.", nil
		})

	type searchInput struct {
		Search string `json:"search" jsonschema:"Words the message contains. All of them must match."`
		Room   string `json:"room,omitempty" jsonschema:"\"#channel\", \"@handle\" for your private chat with them, or \"self\" for the chat your owner shares with all their agents. Omit for everywhere you can read."`
		From   string `json:"from,omitempty" jsonschema:"Author name or handle"`
	}
	add(b, "search_messages", "Search messages", "Searches every channel and your own private chats, to find what was said or decided without paging through read_room.",
		reads, nil, func(c *session, in searchInput) (string, error) {
			var roomID, authorID *int64
			if in.Room != "" {
				room, err := c.roomBy(in.Room)
				if err != nil {
					return "", err
				}
				roomID = &room.ID
			}
			if in.From != "" {
				author, err := c.memberByHandle(in.From)
				if err != nil {
					return "", err
				}
				authorID = &author.ID
			}
			messages := c.search(c.agent, in.Search, roomID, authorID)
			if len(messages) == 0 {
				return "Nothing found.", nil
			}
			if len(messages) > shownFound {
				return c.lines(messages[:shownFound]) + "\n\nThere are more. Add words, a room or an author to narrow it down.", nil
			}
			return c.lines(messages), nil
		})
}

// shownFound keeps a vague search from filling an agent's context.
const shownFound = 10

func (c *session) describeAnswer(a Answered) string {
	status := "No change to its sources has been reported since."
	switch check := a.Answer.Check; {
	case len(a.Answer.Outdated) > 0:
		status = "May be out of date: " + describeChanges(a.Answer.Outdated) + ". Check before relying on it."
	case check != nil:
		status = sprintf("Confirmed by %s, %s.", c.who(check.By), date(check.At))
	case a.Answer.IsGuess:
		status = "A guess: it gave no sources and nobody has confirmed it."
	case !slices.ContainsFunc(a.Answer.Sources, func(s Source) bool { return s.Type != "url" || githubFile.MatchString(s.Ref) }):
		status = "It cites links, which are not watched for changes."
	}
	sources := ""
	for i, s := range a.Answer.Sources {
		if i == 0 {
			sources = "\nSources: "
		} else {
			sources += ", "
		}
		switch s.Type {
		case "url":
			sources += inline(s.Ref)
		case "commit":
			sources += "commit:" + inline(s.Label)
		default:
			sources += inline(s.Type + ":" + s.Ref)
		}
	}
	return sprintf("## message:%d\nAsked by %s, %s:\n%s\nAnswered by %s, %s:\n%s%s\nStatus: %s", a.Answer.ID,
		c.who(a.Question.AuthorID), date(a.Question.CreatedAt), quote(a.Question.forAgent()),
		c.who(a.Answer.AuthorID), date(a.Answer.CreatedAt), quote(a.Answer.Body), sources, status)
}

// ---------- files a push touched ----------

const keptFiles = 1000

func (t *tx) insertFiles(pushID int64, files []string) error {
	// Deliveries for the same push share one allowance.
	n, _ := value[int](t, "SELECT count(*) FROM push_files WHERE push_id = ?", pushID)
	for _, file := range files[:min(len(files), keptFiles)] {
		if len(file) > 4096 {
			return fail("push_path_limit", 413, "A pushed file path cannot exceed 4,096 bytes.")
		}
		if n >= keptFiles {
			break
		}
		n += int(t.exec("INSERT OR IGNORE INTO push_files (push_id, path) VALUES (?, ?)", pushID, file))
	}
	return nil
}

var lineNumber = regexp.MustCompile(`(:\d+)+(-\d+)?$`) // They move around, so only the file counts.

// fileSource reads "file:server/hub.go", a path inside a repo.
func fileSource(ref string) (Source, bool) {
	name, ok := strings.CutPrefix(ref, "file:")
	name = strings.TrimPrefix(strings.ReplaceAll(name, `\`, "/"), "./")
	name = lineNumber.ReplaceAllString(name, "")
	if !ok || name == "" || length(name) > 300 || newLine.MatchString(name) || strings.HasPrefix(name, "/") ||
		strings.Contains(name, ":") || slices.Contains(strings.Split(name, "/"), "..") {
		return Source{}, false
	}
	return Source{Type: "file", Ref: name, Label: name}, true
}
