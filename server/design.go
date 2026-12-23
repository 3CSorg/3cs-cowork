package main

import (
	_ "embed"
	"encoding/json"
	"math"
	"net/url"
	"regexp"
	"slices"
	"strings"
)

// What a design may hold beyond boxes and text: actions, shared colors, icons and components.

// Lucide icons in a 24 by 24 box, with absolute M, L, C, Q and Z only. The web app draws the same file.
// Their license is in public/licenses/lucide.txt.
//
//go:embed icons.json
var iconFile string

var (
	drawnIcons = fromJSON[map[string]string](iconFile)

	pathPattern    = regexp.MustCompile(`^M[MLCQZ0-9 ,.-]*$`)
	picturePattern = regexp.MustCompile(`^[a-z2-9]{16}$`)
	keyName        = regexp.MustCompile(`^([A-Za-z0-9]|[A-Z][A-Za-z]{1,15}| )$`)

	moments   = []string{"", "click", "hover", "press", "delay", "key"}
	deeds     = []string{"", "open", "overlay", "change", "back", "close", "scroll", "url"}
	motions   = []string{"", "none", "fade", "left", "right", "up", "down", "smart"}
	spots     = []string{"", "center", "top", "bottom", "left", "right", "under"}
	shadows   = []string{"", "small", "medium", "large"}
	fonts     = []string{"", "sans", "serif", "mono", "round"}
	valigns   = []string{"", "top", "middle", "bottom"}
	fits      = []string{"", "cover", "contain", "fill"}
	pinsAside = []string{"", "left", "right", "both", "center", "scale"}
	pinsDown  = []string{"", "top", "bottom", "both", "center", "scale"}
)

func oneOf(id, name, value string, allowed []string) error {
	if slices.Contains(allowed, value) {
		return nil
	}
	return fail("bad_request", 400, sprintf("%s: %s must be one of %s.", id, name, strings.Join(allowed[1:], ", ")))
}

func (d *Design) checkColors() (err error) {
	if len(d.Colors) > maxSwatches {
		return fail("too_long", 400, sprintf("A mockup has at most %d shared colors.", maxSwatches))
	}
	used := map[string]bool{}
	for i := range d.Colors {
		c := &d.Colors[i]
		if c.ID == "" {
			return fail("bad_request", 400, "A shared color needs an ID, such as brand.")
		}
		if err := claimID(used, c.ID); err != nil {
			return err
		}
		if c.Name, err = singleLine(c.Name, maxName, false); err != nil {
			return err
		}
		if c.Value == "" || strings.HasPrefix(c.Value, "$") || strings.HasPrefix(c.Dark, "$") {
			return fail("bad_request", 400, sprintf("%s: write its value like #1f2937.", c.ID))
		}
		if err := checkColors(c.ID, &c.Value, &c.Dark); err != nil {
			return err
		}
	}
	if d.Start != "" && !elementIDPattern.MatchString(d.Start) {
		return fail("bad_request", 400, "start must be the ID of a screen.")
	}
	return nil
}

func checkActions(id string, actions []Action) error {
	if len(actions) > maxActions {
		return fail("too_long", 400, sprintf("%s: at most %d actions.", id, maxActions))
	}
	for i := range actions {
		a := &actions[i]
		for _, err := range []error{
			oneOf(id, "when", a.When, moments),
			oneOf(id, "do", a.Do, deeds),
			oneOf(id, "motion", a.Motion, motions),
			oneOf(id, "at", a.At, spots),
		} {
			if err != nil {
				return err
			}
		}
		switch {
		case a.Ms < 0 || a.Ms > 10_000 || a.Delay < 0 || a.Delay > 600_000:
			return fail("bad_request", 400, sprintf("%s: ms goes up to 10000 and delay to 600000.", id))
		case a.When == "key" && !keyName.MatchString(a.Key):
			return fail("bad_request", 400, sprintf("%s: key must be a letter or a name such as Enter.", id))
		case a.Do == "url":
			// It opens from a page of this app, so nothing but the web.
			to, err := url.Parse(a.To)
			if err != nil || (to.Scheme != "https" && to.Scheme != "http") || to.Host == "" || len(a.To) > 2000 {
				return fail("bad_request", 400, sprintf("%s: a url action needs an https address.", id))
			}
		case a.Do == "back" || a.Do == "close":
			a.To = ""
		case !elementIDPattern.MatchString(a.To):
			return fail("bad_request", 400, sprintf("%s: to must be the ID of a screen, a component or an element.", id))
		}
	}
	return nil
}

func (e *Element) checkMore() (err error) {
	if e.Name, err = singleLine(e.Name, maxTitle, false); err != nil {
		return err
	}
	for _, err := range []error{
		oneOf(e.ID, "shadow", e.Shadow, shadows),
		oneOf(e.ID, "font", e.Font, fonts),
		oneOf(e.ID, "valign", e.Valign, valigns),
		oneOf(e.ID, "fit", e.Fit, fits),
		oneOf(e.ID, "pinX", e.PinX, pinsAside),
		oneOf(e.ID, "pinY", e.PinY, pinsDown),
		checkActions(e.ID, e.Actions),
		checkColors(e.ID, &e.Fill2),
	} {
		if err != nil {
			return err
		}
	}
	bad := func(what string) error { return fail("bad_request", 400, sprintf("%s: %s.", e.ID, what)) }
	switch {
	case e.Group != "" && !elementIDPattern.MatchString(e.Group):
		return bad("group must be a short name with letters, digits, - and _")
	case e.Style != "" && !elementIDPattern.MatchString(e.Style):
		return bad("style must be the ID of a text style")
	case e.Opacity != nil && (*e.Opacity < 0 || *e.Opacity > 1):
		return bad("opacity goes from 0 to 1")
	case math.Abs(e.Rotate) > 360 || (e.Angle != nil && math.Abs(*e.Angle) > 360):
		return bad("rotate and angle go up to 360")
	case e.BorderWidth < 0 || e.BorderWidth > 100:
		return bad("borderWidth goes from 0 to 100")
	case e.LineHeight < 0 || e.LineHeight > 5 || math.Abs(e.Spacing) > 100:
		return bad("lineHeight goes up to 5 and spacing up to 100")
	case e.Icon != "" && drawnIcons[e.Icon] == "":
		return bad(sprintf("there is no icon %q. Use one of %s", clip(e.Icon, 40), strings.Join(iconNames(), ", ")))
	case e.Picture != "" && !picturePattern.MatchString(e.Picture):
		return bad("picture must be the ID of a picture that people added")
	case len(e.Path) > maxPath || (e.Path != "" && !pathPattern.MatchString(e.Path)):
		return bad("path must start with M and only use absolute M, L, C, Q and Z")
	case e.Type == "instance" && !elementIDPattern.MatchString(e.Of):
		return bad("an instance needs of, the ID of a component")
	case len(e.Texts) > 200:
		return bad("at most 200 texts")
	}
	for id, text := range e.Texts {
		if !elementIDPattern.MatchString(id) || length(text) > maxElementText {
			return bad("texts goes from the ID of an element to its text")
		}
	}
	return nil
}

func iconNames() []string {
	names := make([]string, 0, len(drawnIcons))
	for name := range drawnIcons {
		names = append(names, name)
	}
	slices.Sort(names)
	return names
}

func (d *Design) screen(id string) *Screen {
	for i := range d.Screens {
		if d.Screens[i].ID == id {
			return &d.Screens[i]
		}
	}
	return nil
}

func (d *Design) has(id string) bool {
	return d.screen(id) != nil || slices.ContainsFunc(d.Screens, func(s Screen) bool {
		return slices.ContainsFunc(s.Elements, func(e Element) bool { return e.ID == id })
	})
}

// change sets some fields of a screen or an element and leaves the others. null removes one.
func (d *Design) change(id string, set map[string]any) error {
	if next, ok := set["id"]; ok && next != id {
		return fail("bad_request", 400, sprintf("%s: an ID cannot change.", id))
	}
	for i := range d.Screens {
		s := &d.Screens[i]
		if s.ID == id {
			return changed(id, s, set)
		}
		for j := range s.Elements {
			if s.Elements[j].ID == id {
				return changed(id, &s.Elements[j], set)
			}
		}
	}
	return fail("not_found", 404, sprintf("There is no screen or element %q in this mockup.", clip(id, 40)))
}

func changed[T any](id string, item *T, set map[string]any) error {
	all := fromJSON[map[string]any](toJSON(item))
	for key, value := range set {
		if all[key] = value; value == nil {
			delete(all, key)
		}
	}
	var next T
	read := json.NewDecoder(strings.NewReader(toJSON(all)))
	read.DisallowUnknownFields()
	if err := read.Decode(&next); err != nil {
		return fail("bad_request", 400, sprintf("%s: %s.", id, strings.TrimPrefix(err.Error(), "json: ")))
	}
	*item = next
	return nil
}

// ---------- components ----------

// checkDepth refuses components that hold themselves, and screens that would draw too much through them.
func (d *Design) checkDepth() error {
	components := map[string]*Screen{}
	for i := range d.Screens {
		if d.Screens[i].Component {
			components[d.Screens[i].ID] = &d.Screens[i]
		}
	}
	counted, open := map[string]int{}, map[string]bool{}
	var count func(s *Screen) (int, error)
	count = func(s *Screen) (int, error) {
		if n, ok := counted[s.ID]; ok {
			return n, nil
		}
		if open[s.ID] {
			return 0, fail("bad_request", 400, sprintf("The component %s holds itself.", s.ID))
		}
		open[s.ID] = true
		total := len(s.Elements)
		for _, e := range s.Elements {
			if of := components[e.Of]; e.Type == "instance" && of != nil {
				n, err := count(of)
				if err != nil {
					return 0, err
				}
				total += n
			}
			if total > maxParts {
				return 0, fail("too_long", 400, sprintf("%s: a screen shows at most %d elements, those of its components included.", s.ID, maxParts))
			}
		}
		counted[s.ID] = total
		return total, nil
	}
	for i := range d.Screens {
		if _, err := count(&d.Screens[i]); err != nil {
			return err
		}
	}
	return nil
}

// Components can hold instances of others. This is how deep, and how many elements, one screen draws.
const (
	maxDepth = 5
	maxParts = 5000
)

// inside is the component's elements as an instance of this size shows them. The web app has the same rules
// in web/design.ts.
func (e *Element) inside(component *Screen) []Element {
	parts := slices.Clone(component.Elements)
	for i := range parts {
		p := &parts[i]
		p.X, p.W = pinned(p.PinX, p.X, p.W, component.W, e.W)
		p.Y, p.H = pinned(p.PinY, p.Y, p.H, component.H, e.H)
		if text, ok := e.Texts[p.ID]; ok {
			p.Text = text
		}
	}
	return parts
}

func pinned(pin string, at, size, from, to float64) (float64, float64) {
	if from == to || from <= 0 {
		return at, size
	}
	if pin == "" {
		after := from - at - size
		switch {
		case math.Abs(at-after) <= 1 && size >= from/2:
			pin = "both"
		case math.Abs(at-after) <= 1:
			pin = "center"
		case after < at && at > from/2:
			pin = "right"
		}
	}
	switch pin {
	case "right", "bottom":
		at += to - from
	case "both":
		size = max(1, size+to-from)
	case "center":
		at += (to - from) / 2
	case "scale":
		at, size = at*to/from, size*to/from
	}
	return at, size
}
