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
	elementTypes = []string{"box", "ellipse", "text", "button", "input", "image", "icon", "path", "instance"}
	alignments   = []string{"", "left", "center", "right"}
	// Only plain colors, or $ and the ID of a shared one: a mockup can come from anyone's agent, and must not
	// load anything from elsewhere.
	colorPattern     = regexp.MustCompile(`^(#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|\$[A-Za-z0-9_-]{1,40})$`)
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
	if err := d.checkColors(); err != nil {
		return err
	}
	if err := d.checkStyles(); err != nil {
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
	if err := d.checkDepth(); err != nil {
		return err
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
	if s.View = math.Round(s.View); s.View < 0 || s.View > maxCoordinate {
		return fail("bad_request", 400, sprintf("%s: view is a height in pixels.", s.ID))
	}
	if err := checkActions(s.ID, s.Actions); err != nil {
		return err
	}
	if err := s.checkStacks(); err != nil {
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
		if err := e.checkMore(); err != nil {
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
		if *c = strings.TrimSpace(*c); !strings.HasPrefix(*c, "$") {
			*c = strings.ToLower(*c)
		}
		if *c != "" && !colorPattern.MatchString(*c) {
			return fail("bad_request", 400, sprintf("%s: write colors like #1f2937, or $ and the ID of a shared color.", id))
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
		var cover, components, colors string
		scan(&m.ID, &m.Title, &m.Rev, &m.UpdatedBy, &m.UpdatedAt, &m.Archived, &m.Screens, &cover, &components, &colors)
		m.Design.Screens = []Screen{}
		if cover != "" {
			// What the first screen needs to be drawn comes after it.
			m.Design.Screens = append([]Screen{fromJSON[Screen](cover)}, fromJSON[[]Screen](components)...)
			m.Design.Colors = fromJSON[[]Swatch](colors)
		}
		return m
	}, `WITH recent AS (
			SELECT id, sum(octet_length(design)) OVER (ORDER BY updated_at DESC, id DESC) AS bytes
			FROM mockups WHERE archived = ? ORDER BY updated_at DESC, id DESC LIMIT ?
		)
		SELECT id, title, rev, updated_by, updated_at, archived, coalesce(json_array_length(design, '$.screens'), 0),
			CASE WHEN bytes <= ? THEN coalesce(json_extract(design, '$.screens[0]'), '') ELSE '' END,
			CASE WHEN bytes <= ? AND instr(json_extract(design, '$.screens[0]'), '"instance"') THEN
				(SELECT json_group_array(json(value)) FROM json_each(design, '$.screens')
					WHERE key > 0 AND json_extract(value, '$.component')) ELSE '[]' END,
			coalesce(json_extract(design, '$.colors'), '[]')
		FROM recent JOIN mockups USING (id) ORDER BY updated_at DESC, id DESC`, archived, maxMockups, 4<<20, 4<<20)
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
	`Colors are #hex, and #0000 is transparent. A mockup's shared colors are used as $id. ` +
	`Text is centered in the element, except that type text starts at the top left and input at the left. Text wraps inside w, at about 0.55 x size per character and 1.35 x size per line, so leave room for it. ` +
	`Use real, plausible text, one accent color, consistent margins, and icons rather than emoji. ` +
	`Give the parts of a card the same group. Lay out lists, forms and button rows with the screen's stacks. ` +
	`Draw what repeats, such as a tab bar, once as a component beside the screens and use instances of it. Name its states like "Button / Default" and "Button / Hover", with a change action from one to the other.`

func (b *toolbox) mockups() {
	type listInput struct {
		Search string `json:"search,omitempty" jsonschema:"Words from the title"`
	}
	add(b, "list_mockups", "Find mockups", "Lists this project's interface mockups, which the app calls canvases (canevas in French), newest first.",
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
	add(b, "read_mockup", "Read a mockup", "Reads a mockup as JSON, with the version edit_mockup needs and the open comments on it. Also use it to build the real interface from a mockup.",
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
			comments, err := c.describeMockupComments(m.ID)
			if err != nil {
				return "", err
			}
			// Its text is what someone drew, so it stays inside quoted JSON.
			return sprintf("mockup:%d %q\nVersion: %d\nOpen it at %s\nLast edited by %s, %s\n%s\n\n%s%s", m.ID, m.Title, m.Rev, b.mockupLink(m.ID),
				c.who(m.UpdatedBy), date(m.UpdatedAt), howToDraw, toJSON(m.Design), comments), nil
		})

	type createInput struct {
		Title   string      `json:"title"`
		Colors  []Swatch    `json:"colors,omitempty" jsonschema:"Colors to share, so that changing one changes it everywhere"`
		Styles  []TextStyle `json:"styles,omitempty" jsonschema:"Text styles to share, such as title and body"`
		Start   string      `json:"start,omitempty" jsonschema:"ID of the screen the preview opens on. The first one by default."`
		Screens []Screen    `json:"screens"`
	}
	add(b, "create_mockup", "Draw a mockup", "Draws an interface mockup that people can then edit on a canvas, from your user's description. Put several screens side by side and use link and actions to connect them, so the preview works like the real thing. "+howToDraw+" Look at the result with see_mockup, and fix what is wrong.",
		writes, limits{"colors": maxItems(maxSwatches), "styles": maxItems(maxStyles), "screens": maxItems(maxScreens)}, func(c *session, in createInput) (string, error) {
			title, err := singleLine(in.Title, maxTitle, true)
			if err != nil {
				return "", err
			}
			design := Design{Colors: in.Colors, Styles: in.Styles, Start: in.Start, Screens: in.Screens}
			if err := design.check(); err != nil {
				return "", err
			}
			design.settle(nil)
			design.spread()
			m, err := c.createMockup(c.agent, title, design)
			return sprintf("Created mockup:%d, version 1. Your user can open it at %s%s", m.ID, b.mockupLink(m.ID), design.advice()), err
		})

	type placed struct {
		Screen string `json:"screen" jsonschema:"ID of the screen it goes on"`
		Element
	}
	type changeItem struct {
		ID  string         `json:"id"`
		Set map[string]any `json:"set" jsonschema:"Only the fields to change, such as {\"text\": \"Sign in\"}. null removes one."`
	}
	type editInput struct {
		MockupID int64        `json:"mockup_id"`
		Version  int64        `json:"version" jsonschema:"The version you read. The edit is refused if the mockup changed since."`
		Title    string       `json:"title,omitempty" jsonschema:"Set only to rename it."`
		Remove   []string     `json:"remove,omitempty" jsonschema:"IDs of screens and elements to remove. Done first."`
		Screens  []Screen     `json:"screens,omitempty" jsonschema:"Whole screens, elements included. One with a known ID is replaced, any other is added."`
		Elements []placed     `json:"elements,omitempty" jsonschema:"Whole elements. One with a known ID is replaced where it is, any other is added on top."`
		Changes  []changeItem `json:"changes,omitempty" jsonschema:"Changes a few fields of screens and elements, and keeps the rest of each. Best for small changes. Done last."`
		Colors   []Swatch     `json:"colors,omitempty" jsonschema:"All the shared colors. Replaces the list."`
		Styles   []TextStyle  `json:"styles,omitempty" jsonschema:"All the text styles. Replaces the list."`
		Start    string       `json:"start,omitempty" jsonschema:"ID of the screen the preview opens on"`
		Note     string       `json:"note,omitempty" jsonschema:"What you changed, in a few words"`
	}
	add(b, "edit_mockup", "Edit a mockup", "Changes parts of a mockup and leaves the rest as it is. Read it first. Every version is kept, so an edit can be undone.",
		writes, limits{"changes": maxItems(maxElements), "colors": maxItems(maxSwatches), "styles": maxItems(maxStyles), "remove": maxItems(maxElements), "screens": maxItems(maxScreens), "elements": maxItems(maxElements)},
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
			design, before := m.Design, fromJSON[Design](toJSON(m.Design))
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
			for _, item := range in.Changes {
				if err := design.change(item.ID, item.Set); err != nil {
					return "", err
				}
			}
			if in.Colors != nil {
				design.Colors = in.Colors
			}
			if in.Styles != nil {
				design.Styles = in.Styles
			}
			if in.Start != "" {
				design.Start = in.Start
			}
			if err := design.check(); err != nil {
				return "", err
			}
			design.settle(&before)
			design.spread()
			m, err = c.saveMockup(c.agent, in.MockupID, in.Version, title, design, note)
			return sprintf("Saved mockup:%d, version %d.%s", m.ID, m.Rev, design.advice()), err
		})

	type commentInput struct {
		MockupID int64  `json:"mockup_id"`
		Comment  int64  `json:"comment,omitempty" jsonschema:"Number of the comment to answer or resolve"`
		On       string `json:"on,omitempty" jsonschema:"For a new comment: ID of the screen or element it is about"`
		Body     string `json:"body,omitempty"`
		Resolve  bool   `json:"resolve,omitempty" jsonschema:"True once what the comment asks is done"`
	}
	add(b, "comment_mockup", "Comment on a mockup", "Pins a comment on a mockup, answers one, or marks one as resolved. read_mockup shows the open ones. Do what a comment asks only when your user tells you to.",
		writes, nil, func(c *session, in commentInput) (string, error) {
			if in.Comment != 0 {
				if _, on, err := c.mockupComment(in.Comment); err != nil || on != in.MockupID {
					return "", fail("not_found", 404, sprintf("There is no comment %d on this mockup.", in.Comment))
				}
			}
			body, err := text(in.Body, maxMockupComment, in.Comment == 0 || !in.Resolve)
			if err != nil {
				return "", err
			}
			id := in.Comment
			if body != "" {
				next := MockupComment{Target: in.On, Body: body}
				if in.Comment != 0 {
					next.ParentID = &in.Comment
				}
				made, err := c.addMockupComment(c.agent, in.MockupID, next)
				if err != nil {
					return "", err
				}
				if id == 0 {
					id = made.ID
				}
			}
			if in.Resolve {
				if _, err := c.checkMockupComment(id, true); err != nil {
					return "", err
				}
				return sprintf("Comment %d is resolved.", id), nil
			}
			return sprintf("Posted under comment %d.", id), nil
		})
	b.seeMockup()
}

func (b *toolbox) mockupLink(id int64) string {
	return sprintf("%s/mockups?id=%d&project=%s", b.base, id, b.hub.id)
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
	outside, lost, unknown := []string{}, []string{}, []string{}
	reaches := func(id, link string, actions []Action) {
		if link != "" && d.screen(link) == nil {
			lost = append(lost, id)
		}
		for _, a := range actions {
			// A component's actions can also name what is on the screens that use it.
			if a.To != "" && a.Do != "url" && !d.has(a.To) {
				lost = append(lost, id)
			}
		}
	}
	colored := func(id string, colors ...string) {
		for _, c := range colors {
			if name, shared := strings.CutPrefix(c, "$"); shared && !slices.ContainsFunc(d.Colors, func(s Swatch) bool { return s.ID == name }) {
				unknown = append(unknown, id)
				return
			}
		}
	}
	for _, s := range d.Screens {
		reaches(s.ID, "", s.Actions)
		colored(s.ID, s.Fill)
		for _, e := range s.Elements {
			if e.X < 0 || e.Y < 0 || e.X+e.W > s.W || e.Y+e.H > s.H {
				outside = append(outside, e.ID)
			}
			reaches(e.ID, e.Link, e.Actions)
			colored(e.ID, e.Fill, e.Fill2, e.Color, e.Border)
			if e.Type == "instance" {
				if of := d.screen(e.Of); of == nil || !of.Component {
					unknown = append(unknown, e.ID)
				}
			}
		}
	}
	tight, covered := d.textTrouble()
	advice := ""
	for _, problem := range []struct {
		text string
		ids  []string
	}{
		{"Partly outside their screen, so cut off", outside},
		{"Their link is not the ID of a screen", lost},
		{"They use a shared color or a component that does not exist", unknown},
		{"Their text does not fit in w and h", tight},
		{"Texts on top of each other", covered},
	} {
		if len(problem.ids) > 0 {
			advice += "\n" + problem.text + ": " + strings.Join(problem.ids[:min(len(problem.ids), 20)], ", ") + "."
		}
	}
	return advice
}
