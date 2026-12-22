package main

import (
	"bytes"
	"encoding/xml"
	"io"
	"net/http"
	"slices"
	"strings"
)

// ---------- pictures ----------

// Everyone in the project sees every mockup, so its pictures belong to the project too. Copying an element
// into another mockup then keeps its picture.

func (s *Server) addMockupPicture(w http.ResponseWriter, r *http.Request) error {
	h, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	if _, err := ask(h, enter); err != nil {
		return err
	}
	free, err := uploadSlot(r.Context())
	if err != nil {
		return err
	}
	defer free()
	body, err := readUpload(w, r)
	if err != nil {
		return err
	}
	kind := http.DetectContentType(body)
	if !slices.Contains(shownTypes, kind) {
		if err := checkSVG(body); err != nil {
			return err
		}
		kind = svgType
	}
	id, err := ask(h, func(t *tx) (string, error) {
		me, err := enter(t)
		if err != nil {
			return "", err
		}
		if err := t.checkRoom(int64(len(body))); err != nil {
			return "", err
		}
		id := randomID(16)
		t.exec("INSERT INTO mockup_pictures (id, kind, size, body, owner_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
			id, kind, len(body), body, me.ID, now())
		return id, nil
	})
	if err == nil {
		reply(w, map[string]string{"id": id}, nil)
	}
	return err
}

const (
	svgType = "image/svg+xml"
	maxSVG  = 2 << 20 // bytes
)

// checkSVG refuses drawings that could do more than show a picture. The app only puts them in an <img>, where
// nothing runs, and mockupPicture keeps that so for someone who opens one by itself.
func checkSVG(body []byte) error {
	bad := func(why string) error {
		return fail("bad_image", 400, "Expected a PNG, JPEG, WebP, GIF or SVG picture. "+why)
	}
	if len(body) > maxSVG {
		return bad("An SVG is at most 2 MB.")
	}
	read := xml.NewDecoder(bytes.NewReader(body))
	read.Strict = false
	root := true
	for {
		token, err := read.Token()
		if err == io.EOF && !root {
			return nil
		}
		if err != nil {
			return bad("This is not one.")
		}
		tag, ok := token.(xml.StartElement)
		if !ok {
			continue
		}
		name := strings.ToLower(tag.Name.Local)
		if root && name != "svg" {
			return bad("This is not one.")
		}
		root = false
		if slices.Contains([]string{"script", "foreignobject", "iframe", "object", "embed", "handler"}, name) {
			return bad("This SVG holds more than a drawing.")
		}
		for _, a := range tag.Attr {
			attribute, value := strings.ToLower(a.Name.Local), strings.ToLower(strings.TrimSpace(a.Value))
			if strings.HasPrefix(attribute, "on") || strings.Contains(value, "javascript:") {
				return bad("This SVG holds scripts.")
			}
		}
	}
}

func (t *tx) pictureIn(id string) (p picture, ok bool) {
	return first(t, func(scan scanner) (p picture) {
		scan(&p.kind, &p.body)
		return p
	}, "SELECT kind, body FROM mockup_pictures WHERE id = ?", id)
}

func (s *Server) mockupPicture(w http.ResponseWriter, r *http.Request) error {
	h, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	sent, err := downloadSlot(r)
	if err != nil {
		return err
	}
	defer sent()
	p, err := ask(h, func(t *tx) (picture, error) {
		if _, err := enter(t); err != nil {
			return picture{}, err
		}
		p, ok := t.pictureIn(r.PathValue("id"))
		if !ok {
			return p, fail("not_found", 404)
		}
		return p, nil
	})
	if err == nil {
		serveFile(w, "picture", p.kind, p.body)
	}
	return err
}

// ---------- comments ----------

const (
	maxMockupComment  = 2000
	maxMockupComments = 20_000
)

const selectMockupComments = "SELECT id, parent_id, target, x, y, author_id, body, resolved, created_at FROM mockup_comments "

func readMockupComment(scan scanner) (c MockupComment) {
	scan(&c.ID, &c.ParentID, &c.Target, &c.X, &c.Y, &c.AuthorID, &c.Body, &c.Resolved, &c.CreatedAt)
	return c
}

func (t *tx) mockupComments(id int64) ([]MockupComment, error) {
	if _, err := t.mockup(id); err != nil {
		return nil, err
	}
	return list(t, readMockupComment, selectMockupComments+"WHERE mockup_id = ? ORDER BY id", id), nil
}

// mockupComment returns the comment and the mockup it is on.
func (t *tx) mockupComment(id int64) (c MockupComment, mockup int64, err error) {
	c, ok := first(t, readMockupComment, selectMockupComments+"WHERE id = ?", id)
	if !ok {
		return c, 0, fail("not_found", 404, sprintf("There is no comment %d.", id))
	}
	mockup, _ = value[int64](t, "SELECT mockup_id FROM mockup_comments WHERE id = ?", id)
	return c, mockup, nil
}

func (t *tx) announceMockupComments(mockup int64) {
	t.broadcast(event{"type": "mockupComments", "id": mockup})
}

// addMockupComment pins a comment, or answers the one named by parent.
func (t *tx) addMockupComment(author Member, mockup int64, c MockupComment) (MockupComment, error) {
	m, err := t.mockup(mockup)
	if err != nil {
		return c, err
	}
	if n, _ := value[int](t, "SELECT count(*) FROM mockup_comments"); n >= maxMockupComments {
		return c, fail("comment_limit", 413, "This project already has 20,000 comments on mockups.")
	}
	if c.ParentID != nil {
		parent, on, err := t.mockupComment(*c.ParentID)
		if err != nil {
			return c, err
		}
		if on != mockup || parent.ParentID != nil {
			return c, fail("not_found", 404, "Answer the first comment of a conversation.")
		}
		c.Target, c.X, c.Y = parent.Target, 0, 0
		// There is something new to read.
		t.exec("UPDATE mockup_comments SET resolved = 0 WHERE id = ?", parent.ID)
	} else {
		if !m.Design.has(c.Target) {
			return c, fail("not_found", 404, sprintf("There is no screen or element %q in this mockup.", clip(c.Target, 40)))
		}
		one := 1.0
		if err := checkBox(c.Target, &c.X, &c.Y, &one, &one); err != nil {
			return c, err
		}
	}
	id := t.insert(`INSERT INTO mockup_comments (mockup_id, parent_id, target, x, y, author_id, body, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, mockup, c.ParentID, c.Target, c.X, c.Y, author.ID, c.Body, now())
	t.announceMockupComments(mockup)
	c, _, err = t.mockupComment(id)
	return c, err
}

func (t *tx) checkMockupComment(id int64, resolved bool) (MockupComment, error) {
	c, mockup, err := t.mockupComment(id)
	if err != nil {
		return c, err
	}
	if c.ParentID != nil {
		return c, fail("bad_request", 400, "Resolve the first comment of a conversation.")
	}
	t.exec("UPDATE mockup_comments SET resolved = ? WHERE id = ?", resolved, id)
	t.announceMockupComments(mockup)
	c.Resolved = resolved
	return c, nil
}

// removeMockupComment removes your own comment, or your agent's. The answers to it go too.
func (t *tx) removeMockupComment(me Member, id int64) error {
	c, mockup, err := t.mockupComment(id)
	if err != nil {
		return err
	}
	author, err := t.member(c.AuthorID)
	if err != nil {
		return err
	}
	if author.ID != me.ID && !author.ownedBy(me.ID) {
		return fail("forbidden", 403)
	}
	t.exec("DELETE FROM mockup_comments WHERE id = ? OR parent_id = ?", id, id)
	t.announceMockupComments(mockup)
	return nil
}

func (c *call) addedMockupComment() (any, error) {
	body, err := text(c.body["body"], maxMockupComment, true)
	if err != nil {
		return nil, err
	}
	next := MockupComment{Body: body}
	next.Target, _ = c.body["target"].(string)
	next.X, _ = c.body["x"].(float64)
	next.Y, _ = c.body["y"].(float64)
	if parent := c.body.number("parentId"); parent != 0 {
		next.ParentID = &parent
	}
	return c.addMockupComment(c.me, c.id(), next)
}

func (c *call) checkedMockupComment() (any, error) {
	return c.checkMockupComment(c.id(), c.body["resolved"] != false)
}

// describeMockupComments lists open conversations for an agent. Their text is what others wrote, so it is quoted.
func (c *session) describeMockupComments(id int64) (string, error) {
	all, err := c.mockupComments(id)
	if err != nil {
		return "", err
	}
	out := strings.Builder{}
	for _, first := range all {
		if first.ParentID != nil || first.Resolved {
			continue
		}
		out.WriteString(sprintf("\n\nComment %d on %s, by %s\n%s", first.ID, first.Target, c.who(first.AuthorID), quote(first.Body)))
		for _, answer := range all {
			if answer.ParentID != nil && *answer.ParentID == first.ID {
				out.WriteString(sprintf("\nAnswer by %s\n%s", c.who(answer.AuthorID), quote(answer.Body)))
			}
		}
		if out.Len() > 20_000 {
			out.WriteString("\n\nThere are more. Settle these first.")
			break
		}
	}
	return out.String(), nil
}
