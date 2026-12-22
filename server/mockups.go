package main

import (
	"encoding/json"
	"math"
	"regexp"
	"slices"
	"strings"
)

// A mockup is a set of screens, each with elements drawn on it. It is plain data that people edit on a
// canvas and agents edit with tools, so both can work on the same one.

var (
	elementTypes = []string{"box", "ellipse", "text", "button", "input", "image"}
	alignments   = []string{"", "left", "center", "right"}
	// Only plain colors: a mockup can come from anyone's agent, and must not load anything from elsewhere.
	colorPattern     = regexp.MustCompile(`^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$`)
	elementIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
)

func (d *Design) checkElementCount() error {
	total := 0
	for _, s := range d.Screens {
		total += len(s.Elements)
		if total > maxElements {
			return fail("too_long", 400, sprintf("A mockup has at most %d elements.", maxElements))
		}
	}
	return nil
}

// check makes a design safe to store and draw. It fills in what may be left out.
func (d *Design) check() error {
	if len(d.Screens) > maxScreens {
		return fail("too_long", 400, sprintf("A mockup has at most %d screens.", maxScreens))
	}
	if d.Screens == nil {
		d.Screens = []Screen{}
	}
	if err := d.checkElementCount(); err != nil {
		return err
	}
	used := map[string]bool{}
	// Given IDs come first, so that a made up one never takes theirs.
	for i := range d.Screens {
		screen := &d.Screens[i]
		if err := claimID(used, screen.ID); err != nil {
			return err
		}
		for _, e := range screen.Elements {
			if err := claimID(used, e.ID); err != nil {
				return err
			}
		}
	}
	for i := range d.Screens {
		if err := d.Screens[i].check(used); err != nil {
			return err
		}
	}
	if len(toJSON(d)) > maxDesign {
		return fail("too_long", 400, "The mockup would be too large.")
	}
	return nil
}

func claimID(used map[string]bool, id string) error {
	switch {
	case id == "":
		return nil
	case !elementIDPattern.MatchString(id):
		return fail("bad_request", 400, sprintf("%q is not a valid ID. Use letters, digits, - and _.", clip(id, 40)))
	case used[id]:
		return fail("bad_request", 400, sprintf("The ID %q is used twice. IDs are unique in the whole mockup.", id))
	}
	used[id] = true
	return nil
}

func freshID(used map[string]bool) string {
	for {
		if id := randomID(8); !used[id] {
			used[id] = true
			return id
		}
	}
}

func (s *Screen) check(used map[string]bool) (err error) {
	if s.ID == "" {
		s.ID = freshID(used)
	}
	if s.Name, err = singleLine(s.Name, maxTitle, false); err != nil {
		return err
	}
	if err := checkBox(s.ID, &s.X, &s.Y, &s.W, &s.H); err != nil {
		return err
	}
	if s.Elements == nil {
		s.Elements = []Element{}
	}
	if err := checkColors(s.ID, &s.Fill); err != nil {
		return err
	}
	for i := range s.Elements {
		e := &s.Elements[i]
		if e.ID == "" {
			e.ID = freshID(used)
		}
		if !slices.Contains(elementTypes, e.Type) {
			return fail("bad_request", 400, sprintf("%s: type must be one of %s.", e.ID, strings.Join(elementTypes, ", ")))
		}
		if !slices.Contains(alignments, e.Align) {
			return fail("bad_request", 400, sprintf("%s: align must be left, center or right.", e.ID))
		}
		if length(e.Text) > maxElementText {
			return fail("too_long", 400, sprintf("%s: the text is too long (%d characters at most).", e.ID, maxElementText))
		}
		if e.Size < 0 || e.Size > 400 || (e.Radius != nil && (*e.Radius < 0 || *e.Radius > maxCoordinate)) {
			return fail("bad_request", 400, sprintf("%s: size must be 1 to 400, and radius 0 or more.", e.ID))
		}
		if e.Link != "" && !elementIDPattern.MatchString(e.Link) {
			return fail("bad_request", 400, sprintf("%s: link must be the ID of a screen.", e.ID))
		}
		if err := checkBox(e.ID, &e.X, &e.Y, &e.W, &e.H); err != nil {
			return err
		}
		if err := checkColors(e.ID, &e.Fill, &e.Color, &e.Border); err != nil {
			return err
		}
	}
	return nil
}

// checkBox keeps whole pixels, as the canvas does.
func checkBox(id string, x, y, w, h *float64) error {
	for _, n := range []*float64{x, y, w, h} {
		if *n = math.Round(*n); math.Abs(*n) > maxCoordinate {
			return fail("bad_request", 400, sprintf("%s: positions and sizes go up to %d.", id, maxCoordinate))
		}
	}
	if *w < 1 || *h < 1 {
		return fail("bad_request", 400, sprintf("%s: w and h must be at least 1.", id))
	}
	return nil
}

func checkColors(id string, colors ...*string) error {
	for _, c := range colors {
		if *c = strings.ToLower(strings.TrimSpace(*c)); *c != "" && !colorPattern.MatchString(*c) {
			return fail("bad_request", 400, sprintf("%s: write colors like #1f2937.", id))
		}
	}
	return nil
}

func asDesign(v any) (d Design, err error) {
	if _, ok := v.(map[string]any); !ok || json.Unmarshal([]byte(toJSON(v)), &d) != nil {
		return d, fail("bad_request", 400, "The design is not valid.")
	}
	return d, d.check()
}

// ---------- storage ----------

const selectMockups = "SELECT id, title, rev, updated_by, updated_at, archived, design FROM mockups "

func readMockup(scan scanner) (m Mockup) {
	var design string
	scan(&m.ID, &m.Title, &m.Rev, &m.UpdatedBy, &m.UpdatedAt, &m.Archived, &design)
	m.Design = fromJSON[Design](design)
	return m
}

const maxMockups = 1000

// Keep the newest covers within a shared budget. The other mockups still have a title and screen count.
func (t *tx) mockups(archived bool) []Mockup {
	return list(t, func(scan scanner) (m Mockup) {
		var cover string
		scan(&m.ID, &m.Title, &m.Rev, &m.UpdatedBy, &m.UpdatedAt, &m.Archived, &m.Screens, &cover)
		m.Design.Screens = []Screen{}
		if cover != "" {
			m.Design.Screens = []Screen{fromJSON[Screen](cover)}
		}
		return m
	}, `WITH recent AS (
			SELECT id, sum(octet_length(design)) OVER (ORDER BY updated_at DESC, id DESC) AS bytes
			FROM mockups WHERE archived = ? ORDER BY updated_at DESC, id DESC LIMIT ?
		)
		SELECT id, title, rev, updated_by, updated_at, archived, coalesce(json_array_length(design, '$.screens'), 0),
			CASE WHEN bytes <= ? THEN coalesce(json_extract(design, '$.screens[0]'), '') ELSE '' END
		FROM recent JOIN mockups USING (id) ORDER BY updated_at DESC, id DESC`, archived, maxMockups, 4<<20)
}

func (t *tx) mockup(id int64) (Mockup, error) {
	m, ok := first(t, readMockup, selectMockups+"WHERE id = ?", id)
	if !ok {
		return m, fail("not_found", 404, sprintf("There is no mockup %d.", id))
	}
	m.Screens = len(m.Design.Screens)
	return m, nil
}

// mockupAt returns the mockup, provided nobody saved a newer version than the one the caller has read.
func (t *tx) mockupAt(id, rev int64) (Mockup, error) {
	m, err := t.mockup(id)
	if err == nil && m.Rev != rev {
		err = fail("doc_conflict", 409, sprintf(
			"Mockup %d is now at version %d, not %d. Read it again, then redo your edit.", id, m.Rev, rev))
	}
	return m, err
}

// The design must have been checked.
func (t *tx) createMockup(author Member, title string, design Design) (Mockup, error) {
	if n, _ := value[int](t, "SELECT count(*) FROM mockups"); n >= maxMockups {
		return Mockup{}, fail("mockup_limit", 413, "This project already has 1,000 mockups, including archived ones.")
	}
	at := now()
	id := t.insert("INSERT INTO mockups (title, design, rev, updated_by, updated_at) VALUES (?, ?, 1, ?, ?)",
		title, toJSON(design), author.ID, at)
	t.exec("INSERT INTO mockup_revisions (mockup_id, rev, title, design, author_id, created_at) VALUES (?, 1, ?, ?, ?, ?)",
		id, title, toJSON(design), author.ID, at)
	return t.savedMockup(id, true)
}

// The canvas saves all the time. What one person draws within this time is one version in the history.
const sameSitting = 10 * 60 * 1000

func (t *tx) saveMockup(author Member, id, baseRev int64, title string, design Design, note string) (Mockup, error) {
	m, err := t.mockupAt(id, baseRev)
	if err != nil {
		return m, err
	}
	data, at := toJSON(design), now()
	if m.Title == title && toJSON(m.Design) == data {
		return m, nil
	}
	t.exec("UPDATE mockups SET title = ?, design = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE id = ?",
		title, data, author.ID, at, id)
	joined := int64(0)
	if note == "" && !author.isAgent() {
		joined = t.exec(`UPDATE mockup_revisions SET rev = rev + 1, title = ?, design = ?
			WHERE mockup_id = ? AND rev = ? AND author_id = ? AND note = '' AND created_at > ?`,
			title, data, id, baseRev, author.ID, at-sameSitting)
	}
	if joined == 0 {
		t.exec(`INSERT INTO mockup_revisions (mockup_id, rev, title, design, author_id, note, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`, id, baseRev+1, title, data, author.ID, note, at)
	}
	return t.savedMockup(id, joined == 0)
}

func (t *tx) savedMockup(id int64, added bool) (Mockup, error) {
	full, _ := value[bool](t, "SELECT (? AND count(*) > 20000) OR sum(octet_length(design)) > ? FROM mockup_revisions", added, int64(2)<<30)
	if full {
		return Mockup{}, fail("mockup_history_limit", 413, "This project's mockup history is full (2 GiB or 20,000 versions).")
	}
	return t.announceMockup(id)
}

// announceMockup leaves the design out: only the tabs that show this mockup need it.
func (t *tx) announceMockup(id int64) (Mockup, error) {
	m, err := t.mockup(id)
	if err == nil {
		t.broadcast(event{"type": "mockup", "id": id, "rev": m.Rev})
	}
	return m, err
}

func (t *tx) archiveMockup(id int64, archived bool) (Mockup, error) {
	t.exec("UPDATE mockups SET archived = ? WHERE id = ?", archived, id)
	return t.announceMockup(id)
}

func (t *tx) mockupHistory(id int64) ([]DocRevision, error) {
	if _, err := t.mockup(id); err != nil {
		return nil, err
	}
	return list(t, func(scan scanner) (r DocRevision) {
		scan(&r.Rev, &r.Title, &r.AuthorID, &r.Note, &r.CreatedAt)
		return r
	}, `SELECT rev, title, author_id, note, created_at FROM mockup_revisions
		WHERE mockup_id = ? ORDER BY rev DESC LIMIT 100`, id), nil
}

func (t *tx) mockupRevision(id, rev int64) (MockupText, error) {
	revision, ok := first(t, func(scan scanner) (r MockupText) {
		var design string
		scan(&r.Title, &design)
		r.Design = fromJSON[Design](design)
		return r
	}, "SELECT title, design FROM mockup_revisions WHERE mockup_id = ? AND rev = ?", id, rev)
	if !ok {
		return revision, fail("not_found", 404)
	}
	return revision, nil
}

// ---------- the web app ----------

func (c *call) createdMockup() (any, error) {
	title, design, err := c.mockupBody()
	if err != nil {
		return nil, err
	}
	return c.createMockup(c.me, title, design)
}

func (c *call) savedMockup() (any, error) {
	title, design, err := c.mockupBody()
	if err != nil {
		return nil, err
	}
	note, err := singleLine(c.body["note"], 200, false)
	if err != nil {
		return nil, err
	}
	return c.saveMockup(c.me, c.id(), c.body.number("baseRev"), title, design, note)
}

func (c *call) mockupBody() (title string, design Design, err error) {
	if title, err = singleLine(c.body["title"], maxTitle, true); err == nil {
		design, err = asDesign(c.body["design"])
	}
	return title, design, err
}

// ---------- agents ----------

const howToDraw = `Coordinates are pixels. An element's x and y start at its screen's top left corner, and later elements are drawn on top. ` +
	`Usual screens: phone 390x844, tablet 820x1180, desktop 1440x900. ` +
	`Colors are #hex, and #0000 is transparent. Text is centered in the element, except that type text starts at the top left and input at the left. Text wraps inside w, at about 0.55 x size per character and 1.35 x size per line, so leave room for it. ` +
	`Use real, plausible text, one accent color, and consistent margins.`

func (b *toolbox) mockups() {
	type listInput struct {
		Search string `json:"search,omitempty" jsonschema:"Words from the title"`
	}
	add(b, "list_mockups", "Find mockups", "Lists this project's interface mockups, newest first.",
		reads, nil, func(c *session, in listInput) (string, error) {
			lines := []string{}
			for _, m := range c.mockups(false) {
				if strings.Contains(plain(m.Title), plain(strings.TrimSpace(in.Search))) {
					lines = append(lines, quote(sprintf("mockup:%d %q, version %d, %d screens, by %s, %s",
						m.ID, m.Title, m.Rev, m.Screens, c.who(m.UpdatedBy), date(m.UpdatedAt))))
				}
			}
			if len(lines) == 0 {
				return "No mockups found.", nil
			}
			return strings.Join(lines, "\n"), nil
		})

	type readInput struct {
		MockupID int64  `json:"mockup_id"`
		Screen   string `json:"screen,omitempty" jsonschema:"ID of the only screen to read in full. The others are listed without their elements."`
	}
	add(b, "read_mockup", "Read a mockup", "Reads a mockup as JSON, with the version edit_mockup needs. Also use it to build the real interface from a mockup.",
		reads, nil, func(c *session, in readInput) (string, error) {
			m, err := c.mockup(in.MockupID)
			if err != nil {
				return "", err
			}
			if in.Screen != "" {
				if !slices.ContainsFunc(m.Design.Screens, func(s Screen) bool { return s.ID == in.Screen }) {
					return "", fail("not_found", 404, sprintf("There is no screen %q in this mockup.", in.Screen))
				}
				for i := range m.Design.Screens {
					if s := &m.Design.Screens[i]; s.ID != in.Screen {
						s.Elements = []Element{}
					}
				}
			}
			// Its text is what someone drew, so it stays inside quoted JSON.
			return sprintf("mockup:%d %q\nVersion: %d\nLast edited by %s, %s\n%s\n\n%s", m.ID, m.Title, m.Rev,
				c.who(m.UpdatedBy), date(m.UpdatedAt), howToDraw, toJSON(m.Design)), nil
		})

	type createInput struct {
		Title   string   `json:"title"`
		Screens []Screen `json:"screens"`
	}
	add(b, "create_mockup", "Draw a mockup", "Draws an interface mockup that people can then edit on a canvas, from your user's description. Put several screens side by side and use link to connect them, so the preview is clickable. "+howToDraw,
		writes, limits{"screens": maxItems(maxScreens)}, func(c *session, in createInput) (string, error) {
			title, err := singleLine(in.Title, maxTitle, true)
			if err != nil {
				return "", err
			}
			design := Design{Screens: in.Screens}
			if err := design.check(); err != nil {
				return "", err
			}
			design.spread()
			m, err := c.createMockup(c.agent, title, design)
			return sprintf("Created mockup:%d, version 1. Your user can open it in the app, under Mockups.%s", m.ID, design.advice()), err
		})

	type placed struct {
		Screen string `json:"screen" jsonschema:"ID of the screen it goes on"`
		Element
	}
	type editInput struct {
		MockupID int64    `json:"mockup_id"`
		Version  int64    `json:"version" jsonschema:"The version you read. The edit is refused if the mockup changed since."`
		Title    string   `json:"title,omitempty" jsonschema:"Set only to rename it."`
		Remove   []string `json:"remove,omitempty" jsonschema:"IDs of screens and elements to remove. Done first."`
		Screens  []Screen `json:"screens,omitempty" jsonschema:"Whole screens, elements included. One with a known ID is replaced, any other is added."`
		Elements []placed `json:"elements,omitempty" jsonschema:"Whole elements. One with a known ID is replaced where it is, any other is added on top. Best for small changes."`
		Note     string   `json:"note,omitempty" jsonschema:"What you changed, in a few words"`
	}
	add(b, "edit_mockup", "Edit a mockup", "Changes parts of a mockup and leaves the rest as it is. Read it first. Every version is kept, so an edit can be undone.",
		writes, limits{"remove": maxItems(maxElements), "screens": maxItems(maxScreens), "elements": maxItems(maxElements)},
		func(c *session, in editInput) (string, error) {
			m, err := c.mockupAt(in.MockupID, in.Version)
			if err != nil {
				return "", err
			}
			title, err := singleLine(in.Title, maxTitle, false)
			if err != nil {
				return "", err
			}
			if title == "" {
				title = m.Title
			}
			note, err := singleLine(in.Note, 200, false)
			if err != nil {
				return "", err
			}
			design := m.Design
			for _, id := range in.Remove {
				if !design.remove(id) {
					return "", fail("not_found", 404, sprintf("Nothing to remove has the ID %q.", id))
				}
			}
			for _, s := range in.Screens {
				design.putScreen(s)
			}
			if err := design.checkElementCount(); err != nil {
				return "", err
			}
			for _, e := range in.Elements {
				if !design.putElement(e.Screen, e.Element) {
					return "", fail("not_found", 404, sprintf("There is no screen %q in this mockup.", e.Screen))
				}
			}
			if err := design.check(); err != nil {
				return "", err
			}
			design.spread()
			m, err = c.saveMockup(c.agent, in.MockupID, in.Version, title, design, note)
			return sprintf("Saved mockup:%d, version %d.%s", m.ID, m.Rev, design.advice()), err
		})
}

func (d *Design) remove(id string) bool {
	screens := len(d.Screens)
	d.Screens = slices.DeleteFunc(d.Screens, func(s Screen) bool { return s.ID == id })
	found := len(d.Screens) < screens
	for i := range d.Screens {
		s := &d.Screens[i]
		before := len(s.Elements)
		s.Elements = slices.DeleteFunc(s.Elements, func(e Element) bool { return e.ID == id })
		found = found || len(s.Elements) < before
	}
	return found
}

func (d *Design) putScreen(next Screen) {
	for i, s := range d.Screens {
		if next.ID != "" && s.ID == next.ID {
			d.Screens[i] = next
			return
		}
	}
	d.Screens = append(d.Screens, next)
}

// putElement replaces the element in place, or moves it when it was on another screen.
func (d *Design) putElement(screen string, next Element) bool {
	at := slices.IndexFunc(d.Screens, func(s Screen) bool { return s.ID == screen })
	if at < 0 {
		return false
	}
	s := &d.Screens[at]
	for i, e := range s.Elements {
		if next.ID != "" && e.ID == next.ID {
			s.Elements[i] = next
			return true
		}
	}
	if next.ID != "" && next.ID != screen {
		for i := range d.Screens {
			d.Screens[i].Elements = slices.DeleteFunc(d.Screens[i].Elements, func(e Element) bool { return e.ID == next.ID })
		}
	}
	s.Elements = append(s.Elements, next)
	return true
}

const screenGap = 80

// spread moves screens that overlap an earlier one to the right of everything. Agents often leave them
// all at 0, 0.
func (d *Design) spread() {
	for i := range d.Screens {
		s, right := &d.Screens[i], 0.0
		overlaps := false
		for _, o := range d.Screens[:i] {
			right = max(right, o.X+o.W)
			overlaps = overlaps || (s.X < o.X+o.W && o.X < s.X+s.W && s.Y < o.Y+o.H && o.Y < s.Y+s.H)
		}
		if overlaps {
			s.X, s.Y = min(right+screenGap, maxCoordinate), d.Screens[0].Y
		}
	}
}

// advice tells an agent, which cannot see the result, about its likely mistakes.
func (d *Design) advice() string {
	outside, lost := []string{}, []string{}
	for _, s := range d.Screens {
		for _, e := range s.Elements {
			if e.X < 0 || e.Y < 0 || e.X+e.W > s.W || e.Y+e.H > s.H {
				outside = append(outside, e.ID)
			}
			if e.Link != "" && !slices.ContainsFunc(d.Screens, func(s Screen) bool { return s.ID == e.Link }) {
				lost = append(lost, e.ID)
			}
		}
	}
	advice := ""
	if len(outside) > 0 {
		advice += "\nPartly outside their screen, so cut off: " + strings.Join(outside[:min(len(outside), 20)], ", ") + "."
	}
	if len(lost) > 0 {
		advice += "\nTheir link is not the ID of a screen: " + strings.Join(lost[:min(len(lost), 20)], ", ") + "."
	}
	return advice
}
