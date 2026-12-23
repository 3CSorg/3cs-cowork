package main

import (
	"cmp"
	"math"
	"slices"
)

// Rows and columns whose elements make room for each other, and texts that follow a shared style. The canvas
// settles them itself, with the same rules in web/stacks.ts. Here it is for what agents draw.

const (
	maxStyles = 50
	maxStacks = 500
)

var stackAligns = []string{"", "start", "center", "end", "stretch"}

// Stack puts the elements of a group in a row or a column.
type Stack struct {
	ID    string  `json:"id" jsonschema:"The group its elements have"`
	Down  bool    `json:"down,omitempty" jsonschema:"True for a column, false for a row"`
	Gap   float64 `json:"gap,omitempty" jsonschema:"Space between them, in pixels"`
	Align string  `json:"align,omitempty" jsonschema:"Across the row or column: start (the default), center, end or stretch"`
	Frame string  `json:"frame,omitempty" jsonschema:"ID of the box behind them, in the same group. It becomes as large as they need."`
	Pad   float64 `json:"pad,omitempty" jsonschema:"Space inside the frame"`
}

// TextStyle is a look that texts share.
type TextStyle struct {
	ID         string  `json:"id" jsonschema:"Such as title. Elements use it as their style."`
	Name       string  `json:"name,omitempty"`
	Size       float64 `json:"size,omitempty"`
	Bold       *bool   `json:"bold,omitempty"`
	Italic     bool    `json:"italic,omitempty"`
	Underline  bool    `json:"underline,omitempty"`
	Font       string  `json:"font,omitempty" jsonschema:"sans, serif, mono or round"`
	LineHeight float64 `json:"lineHeight,omitempty"`
	Spacing    float64 `json:"spacing,omitempty"`
}

func (d *Design) checkStyles() (err error) {
	if len(d.Styles) > maxStyles {
		return fail("too_long", 400, sprintf("A mockup has at most %d text styles.", maxStyles))
	}
	used := map[string]bool{}
	for i := range d.Styles {
		s := &d.Styles[i]
		if s.ID == "" {
			return fail("bad_request", 400, "A text style needs an ID, such as title.")
		}
		if err := claimID(used, s.ID); err != nil {
			return err
		}
		if s.Name, err = singleLine(s.Name, maxName, false); err != nil {
			return err
		}
		if err := oneOf(s.ID, "font", s.Font, fonts); err != nil {
			return err
		}
		if s.Size < 0 || s.Size > 400 || s.LineHeight < 0 || s.LineHeight > 5 || math.Abs(s.Spacing) > 100 {
			return fail("bad_request", 400, sprintf("%s: size goes up to 400, lineHeight to 5 and spacing to 100.", s.ID))
		}
	}
	return nil
}

func (s *Screen) checkStacks() error {
	if len(s.Stacks) > maxStacks {
		return fail("too_long", 400, sprintf("%s: at most %d rows and columns.", s.ID, maxStacks))
	}
	used := map[string]bool{}
	for i := range s.Stacks {
		stack := &s.Stacks[i]
		if stack.ID == "" || (stack.Frame != "" && !elementIDPattern.MatchString(stack.Frame)) {
			return fail("bad_request", 400, sprintf("%s: a stack needs the group of its elements as its id, and an element as its frame.", s.ID))
		}
		if err := claimID(used, stack.ID); err != nil {
			return err
		}
		if err := oneOf(stack.ID, "align", stack.Align, stackAligns); err != nil {
			return err
		}
		if stack.Gap, stack.Pad = math.Round(stack.Gap), math.Round(stack.Pad); math.Abs(stack.Gap) > 5000 || stack.Pad < 0 || stack.Pad > 5000 {
			return fail("bad_request", 400, sprintf("%s: gap and pad go up to 5000.", stack.ID))
		}
	}
	return nil
}

// settle puts everything where its row or column wants it, and gives texts their shared style. before is the
// design before the change: it tells what was moved from what only has to make room.
func (d *Design) settle(before *Design) {
	d.dress(before)
	for i := range d.Screens {
		var old *Screen
		if before != nil {
			old = before.screen(d.Screens[i].ID)
		}
		d.Screens[i].settle(old)
	}
}

func (e *Element) wears(s *TextStyle) bool {
	return e.Size == s.Size && same(e.Bold, s.Bold) && e.Italic == s.Italic && e.Underline == s.Underline &&
		e.Font == s.Font && e.LineHeight == s.LineHeight && e.Spacing == s.Spacing
}

func same(a, b *bool) bool {
	return a == b || (a != nil && b != nil && *a == *b)
}

func (d *Design) style(id string) *TextStyle {
	if i := slices.IndexFunc(d.Styles, func(s TextStyle) bool { return s.ID == id }); i >= 0 {
		return &d.Styles[i]
	}
	return nil
}

func (d *Design) dress(before *Design) {
	was := map[string]*Element{}
	if before != nil {
		for i := range before.Screens {
			for j := range before.Screens[i].Elements {
				was[before.Screens[i].Elements[j].ID] = &before.Screens[i].Elements[j]
			}
		}
	}
	for i := range d.Screens {
		for j := range d.Screens[i].Elements {
			e := &d.Screens[i].Elements[j]
			if e.Style == "" {
				continue
			}
			style := d.style(e.Style)
			if style == nil {
				e.Style = ""
				continue
			}
			// Changing the size of one text by hand takes it out of its style.
			if last := was[e.ID]; last != nil && last.Style == e.Style {
				old := before.style(e.Style)
				kept := TextStyle{Size: last.Size, Bold: last.Bold, Italic: last.Italic, Underline: last.Underline,
					Font: last.Font, LineHeight: last.LineHeight, Spacing: last.Spacing}
				if old != nil && toJSON(old) == toJSON(style) && !e.wears(&kept) {
					e.Style = ""
					continue
				}
			}
			e.Size, e.Bold, e.Italic, e.Underline = style.Size, style.Bold, style.Italic, style.Underline
			e.Font, e.LineHeight, e.Spacing = style.Font, style.LineHeight, style.Spacing
		}
	}
}

func (s *Screen) settle(before *Screen) {
	s.Stacks = slices.DeleteFunc(s.Stacks, func(stack Stack) bool {
		return !slices.ContainsFunc(s.Elements, stack.has)
	})
	for i := range s.Stacks {
		stack := &s.Stacks[i]
		if !slices.ContainsFunc(s.Elements, func(e Element) bool { return e.ID == stack.Frame }) {
			stack.Frame, stack.Pad = "", 0
		}
		stack.layOut(s, before)
	}
}

func (stack *Stack) has(e Element) bool {
	return e.Group == stack.ID && e.ID != stack.Frame && !e.Hidden
}

type box struct{ x, y, w, h float64 }

func around(boxes []box) box {
	a := boxes[0]
	for _, b := range boxes[1:] {
		x, y := min(a.x, b.x), min(a.y, b.y)
		a = box{x, y, max(a.x+a.w, b.x+b.w) - x, max(a.y+a.h, b.y+b.h) - y}
	}
	return a
}

// turned swaps the sides, so that a column can be laid out as a row.
func (b box) turned(yes bool) box {
	if yes {
		return box{b.y, b.x, b.h, b.w}
	}
	return b
}

func (stack *Stack) layOut(s *Screen, before *Screen) {
	at := func(e *Element) box { return box{e.X, e.Y, e.W, e.H}.turned(stack.Down) }
	put := func(e *Element, b box) {
		b = b.turned(stack.Down)
		e.X, e.Y, e.W, e.H = b.x, b.y, b.w, b.h
	}
	var parts []*Element
	var frame *Element
	for i := range s.Elements {
		switch e := &s.Elements[i]; {
		case e.ID == stack.Frame:
			frame = e
		case stack.has(*e):
			parts = append(parts, e)
		}
	}
	old, was := map[string]box{}, []box{}
	if before != nil {
		for i := range before.Elements {
			if e := &before.Elements[i]; stack.has(*e) {
				old[e.ID] = at(e)
				was = append(was, at(e))
			}
		}
	}
	still := func(e *Element) bool {
		b, ok := old[e.ID]
		return ok && b.x == at(e).x && b.y == at(e).y
	}
	all := !slices.ContainsFunc(parts, still)
	// What was moved goes where its middle is, among the places of the others before that.
	spot := func(e *Element) float64 {
		b := at(e)
		if all {
			return b.x
		}
		if still(e) {
			b = old[e.ID]
		}
		return b.x + b.w/2
	}
	now, room, resized := []box{}, 0.0, 0.0
	for _, e := range parts {
		now = append(now, at(e))
		room = max(room, at(e).h)
		if b, ok := old[e.ID]; ok && b.h != at(e).h && resized == 0 {
			resized = at(e).h
		}
	}
	slices.SortStableFunc(parts, func(a, b *Element) int {
		return cmp.Or(cmp.Compare(spot(a), spot(b)), cmp.Compare(at(a).y, at(b).y))
	})
	from := around(now)
	switch {
	case frame != nil:
		from = at(frame)
		from.x, from.y = from.x+stack.Pad, from.y+stack.Pad
		if stack.Align == "stretch" {
			room = max(1, from.h-2*stack.Pad)
		}
	case !all && len(was) > 0:
		from = around(was)
	}
	if frame == nil && stack.Align == "stretch" && resized > 0 {
		room = resized
	}
	next := from.x
	for _, e := range parts {
		b := at(e)
		b.x, b.y = next, from.y
		switch stack.Align {
		case "center":
			b.y = math.Floor(from.y + (room-b.h)/2 + 0.5) // As JavaScript rounds.
		case "end":
			b.y = from.y + room - b.h
		case "stretch":
			b.h = room
		}
		next += b.w + stack.Gap
		put(e, b)
	}
	if frame != nil {
		b := at(frame)
		b.w, b.h = max(1, next-stack.Gap-from.x+2*stack.Pad), room+2*stack.Pad
		put(frame, b)
	}
}
