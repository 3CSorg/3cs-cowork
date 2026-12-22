package main

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/gobolditalic"
	"golang.org/x/image/font/gofont/goitalic"
	"golang.org/x/image/font/gofont/gomono"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/sfnt"
	"golang.org/x/image/math/fixed"
	"golang.org/x/image/vector"
)

// Draws a screen as a picture, so that agents can see what they made. The web app draws for people, in
// web/mockups.tsx and web/design.ts: this one is close to it, not exact.

type looks struct {
	fill, color, border string
	radius, size, pad   float64
	bold                bool
	align               string
}

var usualLooks = map[string]looks{
	"text":     {fill: "#0000", align: "left"},
	"button":   {fill: "#1f2937", color: "#ffffff", radius: 10, bold: true},
	"input":    {fill: "#ffffff", color: "#6b7280", border: "#d1d5db", radius: 10, align: "left", pad: 12},
	"image":    {color: "#6b7280", size: 14},
	"icon":     {fill: "#0000"},
	"path":     {fill: "#0000"},
	"instance": {fill: "#0000"},
}

func (e *Element) look() looks {
	l := usualLooks[e.Type]
	pick := func(own, usual, otherwise string) string {
		for _, v := range []string{own, usual} {
			if v != "" {
				return v
			}
		}
		return otherwise
	}
	l.fill, l.color, l.border = pick(e.Fill, l.fill, "#e5e7eb"), pick(e.Color, l.color, "#1f2937"), pick(e.Border, l.border, "#0000")
	l.align = pick(e.Align, l.align, "center")
	if e.Picture != "" && e.Fill == "" {
		l.fill = "#0000" // It can be see-through.
	}
	if l.pad == 0 && e.Type != "text" {
		l.pad = 8
	}
	if e.Radius != nil {
		l.radius = *e.Radius
	}
	if e.Size > 0 {
		l.size = e.Size
	} else if l.size == 0 {
		l.size = 16
	}
	if e.Bold != nil {
		l.bold = *e.Bold
	}
	return l
}

// ---------- text ----------

var typefaces = sync.OnceValue(func() map[string]*sfnt.Font {
	all := map[string]*sfnt.Font{}
	for name, data := range map[string][]byte{
		"": goregular.TTF, "b": gobold.TTF, "i": goitalic.TTF, "bi": gobolditalic.TTF, "mono": gomono.TTF,
	} {
		f, err := sfnt.Parse(data)
		if err != nil {
			panic(err)
		}
		all[name] = f
	}
	return all
})

// writer measures text. It is not safe to share.
type writer struct {
	face    *sfnt.Font
	buffer  sfnt.Buffer
	size    float64
	spacing float64
}

func (e *Element) writer(l looks) *writer {
	name := ""
	if l.bold {
		name += "b"
	}
	if e.Italic {
		name += "i"
	}
	if e.Font == "mono" {
		name = "mono"
	}
	return &writer{face: typefaces()[name], size: l.size, spacing: e.Spacing}
}

func (w *writer) advance(r rune) float64 {
	glyph, err := w.face.GlyphIndex(&w.buffer, r)
	if err != nil || glyph == 0 {
		return w.size + w.spacing // Such as an emoji.
	}
	// Measured large, because small sizes round.
	n, err := w.face.GlyphAdvance(&w.buffer, glyph, fixed.I(1000), font.HintingNone)
	if err != nil {
		return w.size
	}
	return float64(n)/64*w.size/1000 + w.spacing
}

func (w *writer) width(text string) (sum float64) {
	for _, r := range text {
		sum += w.advance(r)
	}
	return sum
}

// wrap breaks text into lines as a browser does: between words, and inside one only when it is too long.
func (w *writer) wrap(text string, width float64) (lines []string, broken bool) {
	for paragraph := range strings.SplitSeq(text, "\n") {
		line, used := "", 0.0
		for _, word := range strings.SplitAfter(paragraph, " ") {
			long := w.width(strings.TrimRight(word, " "))
			if line != "" && used+long > width {
				lines, line, used = append(lines, strings.TrimRight(line, " ")), "", 0
			}
			if long <= width {
				line, used = line+word, used+w.width(word)
				continue
			}
			broken = true
			for _, r := range word {
				step := w.advance(r)
				if line != "" && used+step > width {
					lines, line, used = append(lines, line), "", 0
				}
				line, used = line+string(r), used+step
			}
		}
		lines = append(lines, strings.TrimRight(line, " "))
	}
	return lines, broken
}

func (e *Element) lineHeight() float64 {
	if e.LineHeight > 0 {
		return e.LineHeight
	}
	return 1.35
}

func (e *Element) writes() bool {
	return e.Text != "" && !e.Hidden && !slices.Contains([]string{"icon", "path", "instance"}, e.Type)
}

// textTrouble finds texts that need more room than they have, and texts drawn over others.
func (d *Design) textTrouble() (tight, covered []string) {
	budget := 200_000 // Characters. Measuring more would take long.
	for _, s := range d.Screens {
		type area struct {
			id         string
			x, y, w, h float64
		}
		areas := []area{}
		for i := range s.Elements {
			e := &s.Elements[i]
			if budget -= len(e.Text); !e.writes() || budget < 0 {
				continue
			}
			l := e.look()
			w := e.writer(l)
			lines, broken := w.wrap(e.Text, max(1, e.W-2*l.pad)*1.04) // People's fonts are a little narrower or wider.
			high := float64(len(lines)) * l.size * e.lineHeight()
			if broken || high > e.H+l.size*0.6 {
				tight = append(tight, e.ID)
			}
			if e.Type != "text" || e.Rotate != 0 {
				continue
			}
			widest := 0.0
			for _, line := range lines {
				widest = max(widest, w.width(line))
			}
			a := area{e.ID, e.X, e.Y, min(widest, e.W), high}
			switch l.align {
			case "center":
				a.x += (e.W - a.w) / 2
			case "right":
				a.x += e.W - a.w
			}
			for _, o := range areas[max(0, len(areas)-300):] {
				across := min(a.x+a.w, o.x+o.w) - max(a.x, o.x)
				down := min(a.y+a.h, o.y+o.h) - max(a.y, o.y)
				if across > 4 && down > l.size*0.4 {
					covered = append(covered, o.id+" and "+a.id)
				}
			}
			areas = append(areas, a)
		}
	}
	return tight, covered
}

// ---------- shapes ----------

// matrix maps x, y to a*x + c*y + e, b*x + d*y + f.
type matrix struct{ a, b, c, d, e, f float64 }

func (m matrix) apply(x, y float64) (float64, float64) {
	return m.a*x + m.c*y + m.e, m.b*x + m.d*y + m.f
}

// then is what m does to the result of n.
func (m matrix) then(n matrix) matrix {
	e, f := m.apply(n.e, n.f)
	return matrix{m.a*n.a + m.c*n.b, m.b*n.a + m.d*n.b, m.a*n.c + m.c*n.d, m.b*n.c + m.d*n.d, e, f}
}

func (m matrix) back(x, y float64) (float64, float64) {
	det := m.a*m.d - m.b*m.c
	if det == 0 {
		return 0, 0
	}
	x, y = x-m.e, y-m.f
	return (m.d*x - m.c*y) / det, (m.a*y - m.b*x) / det
}

func moveBy(x, y float64) matrix { return matrix{1, 0, 0, 1, x, y} }

func turn(degrees float64) matrix {
	sin, cos := math.Sincos(degrees * math.Pi / 180)
	return matrix{cos, sin, -sin, cos, 0, 0}
}

type point struct{ x, y float64 }

// outline is a list of closed polygons.
type outline [][]point

func roundBox(x, y, w, h, r float64) []point {
	r = max(0, min(r, w/2, h/2))
	if r == 0 {
		return []point{{x, y}, {x + w, y}, {x + w, y + h}, {x, y + h}}
	}
	return corners(x, y, w, h, r, r)
}

func oval(x, y, w, h float64) []point { return corners(x, y, w, h, w/2, h/2) }

func corners(x, y, w, h, rx, ry float64) (all []point) {
	const steps = 12
	centers := []point{{x + w - rx, y + ry}, {x + w - rx, y + h - ry}, {x + rx, y + h - ry}, {x + rx, y + ry}}
	for corner, c := range centers {
		for i := range steps + 1 {
			sin, cos := math.Sincos((float64(corner-1) + float64(i)/steps) * math.Pi / 2)
			all = append(all, point{c.x + rx*cos, c.y + ry*sin})
		}
	}
	return all
}

func reversed(line []point) []point {
	line = slices.Clone(line)
	slices.Reverse(line)
	return line
}

// readPath turns a checked path into lines. Curves become short straight pieces.
func readPath(d string) (all [][]point) {
	numbers := []float64{}
	command, line, at := byte('M'), []point{}, point{}
	flush := func() {
		if len(line) > 1 {
			all = append(all, line)
		}
		line = nil
	}
	curve := func(p ...point) {
		const steps = 10
		for i := 1; i <= steps; i++ {
			t, q := float64(i)/steps, slices.Clone(p)
			for n := len(q) - 1; n > 0; n-- {
				for j := range n {
					q[j] = point{q[j].x + (q[j+1].x-q[j].x)*t, q[j].y + (q[j+1].y-q[j].y)*t}
				}
			}
			line = append(line, q[0])
		}
	}
	use := func() {
		need := map[byte]int{'M': 2, 'L': 2, 'Q': 4, 'C': 6}[command]
		if need == 0 || len(numbers) < need {
			return
		}
		p := []point{at}
		for i := 0; i < need; i += 2 {
			p = append(p, point{numbers[i], numbers[i+1]})
		}
		numbers, at = numbers[:0], p[len(p)-1]
		if command == 'M' {
			flush()
			line, command = []point{at}, 'L'
			return
		}
		if len(line) == 0 {
			line = []point{p[0]}
		}
		if command == 'L' {
			line = append(line, at)
		} else {
			curve(p...)
		}
	}
	for i := 0; i < len(d); {
		switch c := d[i]; {
		case strings.IndexByte("MLCQZ", c) >= 0:
			numbers, command = numbers[:0], c
			if c == 'Z' && len(line) > 0 {
				at = line[0]
				line = append(line, at)
				flush()
			}
			i++
		case c == ' ' || c == ',':
			i++
		default:
			end, dot := i+1, c == '.'
			for end < len(d) && (d[end] >= '0' && d[end] <= '9' || d[end] == '.' && !dot) {
				dot = dot || d[end] == '.'
				end++
			}
			n, _ := strconv.ParseFloat(d[i:end], 64)
			numbers = append(numbers, max(-1e4, min(1e4, n)))
			use()
			i = end
		}
	}
	flush()
	return all
}

// stroke is the outline of a line drawn with a round pen.
func stroke(lines [][]point, width float64) (all outline) {
	r := width / 2
	for _, line := range lines {
		for i := range line {
			a := line[i]
			all = append(all, oval(a.x-r, a.y-r, width, width))
			if i == 0 {
				continue
			}
			b := line[i-1]
			dx, dy := a.x-b.x, a.y-b.y
			if long := math.Hypot(dx, dy); long > 0 {
				nx, ny := -dy/long*r, dx/long*r
				// The same direction as the ovals: opposite ones would cancel out.
				all = append(all, []point{{b.x - nx, b.y - ny}, {a.x - nx, a.y - ny}, {a.x + nx, a.y + ny}, {b.x + nx, b.y + ny}})
			}
		}
	}
	return all
}

// ---------- painting ----------

type paper struct {
	*image.RGBA
	design   *Design
	dark     bool
	pictures map[string]image.Image
	parts    int
	until    time.Time
}

// paint is a color for each point of the element.
type paint func(x, y float64) color.NRGBA

func plainPaint(c color.NRGBA) paint { return func(float64, float64) color.NRGBA { return c } }

type source struct {
	paint
	m      matrix
	bounds image.Rectangle
}

func (s source) ColorModel() color.Model { return color.NRGBAModel }
func (s source) Bounds() image.Rectangle { return s.bounds }
func (s source) At(x, y int) color.Color {
	return s.paint(s.m.back(float64(x)+0.5, float64(y)+0.5))
}

func (p *paper) color(value string, alpha float64) color.NRGBA {
	if name, shared := strings.CutPrefix(value, "$"); shared {
		value = "#9ca3af"
		for _, s := range p.design.Colors {
			if s.ID == name {
				if value = s.Value; p.dark && s.Dark != "" {
					value = s.Dark
				}
			}
		}
	}
	digits := strings.TrimPrefix(value, "#")
	if len(digits) < 6 {
		long := ""
		for _, d := range digits {
			long += string(d) + string(d)
		}
		digits = long
	}
	if len(digits) == 6 {
		digits += "ff"
	}
	n, _ := strconv.ParseUint(digits, 16, 32)
	return color.NRGBA{uint8(n >> 24), uint8(n >> 16), uint8(n >> 8), uint8(float64(uint8(n)) * alpha)}
}

func (p *paper) fill(shape outline, m matrix, clip image.Rectangle, with paint, flat *color.NRGBA) {
	if flat != nil && flat.A == 0 {
		return
	}
	low, high := point{math.Inf(1), math.Inf(1)}, point{math.Inf(-1), math.Inf(-1)}
	placed := make(outline, len(shape))
	for i, polygon := range shape {
		placed[i] = make([]point, len(polygon))
		for j, q := range polygon {
			x, y := m.apply(q.x, q.y)
			placed[i][j] = point{x, y}
			low, high = point{min(low.x, x), min(low.y, y)}, point{max(high.x, x), max(high.y, y)}
		}
	}
	if !(low.x < 1e5 && low.y < 1e5 && high.x > -1e5 && high.y > -1e5) {
		return
	}
	limit := func(n float64) int { return int(max(-1e5, min(1e5, n))) }
	area := image.Rect(limit(math.Floor(low.x)), limit(math.Floor(low.y)), limit(math.Ceil(high.x)), limit(math.Ceil(high.y))).Intersect(clip)
	if area.Empty() {
		return
	}
	brush := vector.NewRasterizer(area.Dx(), area.Dy())
	for _, polygon := range placed {
		for j, q := range polygon {
			x, y := float32(q.x-float64(area.Min.X)), float32(q.y-float64(area.Min.Y))
			if j == 0 {
				brush.MoveTo(x, y)
			} else {
				brush.LineTo(x, y)
			}
		}
		brush.ClosePath()
	}
	if flat != nil {
		brush.Draw(p.RGBA, area, image.NewUniform(*flat), image.Point{})
	} else {
		brush.Draw(p.RGBA, area, source{with, m, p.Bounds()}, area.Min)
	}
}

func (p *paper) flat(shape outline, m matrix, clip image.Rectangle, c color.NRGBA) {
	p.fill(shape, m, clip, nil, &c)
}

func (p *paper) elements(all []Element, m matrix, alpha float64, depth int) {
	for i := range all {
		if p.parts++; p.parts > maxParts || time.Now().After(p.until) {
			return
		}
		if e := &all[i]; !e.Hidden {
			p.element(e, m, alpha, depth)
		}
	}
}

func (p *paper) element(e *Element, m matrix, alpha float64, depth int) {
	m = m.then(moveBy(e.X+e.W/2, e.Y+e.H/2)).then(turn(e.Rotate)).then(moveBy(-e.W/2, -e.H/2))
	if e.Opacity != nil {
		alpha *= *e.Opacity
	}
	l, all := e.look(), p.Bounds()
	body := outline{roundBox(0, 0, e.W, e.H, l.radius)}
	if e.Type == "ellipse" {
		body = outline{oval(0, 0, e.W, e.H)}
	}
	width := e.BorderWidth
	if e.Shadow != "" {
		deep := map[string]float64{"small": 3, "medium": 10, "large": 24}[e.Shadow]
		for i := 4; i > 0; i-- {
			grow := deep * float64(i) / 4
			soft := outline{roundBox(-grow, -grow+deep/3, e.W+2*grow, e.H+2*grow, l.radius+grow)}
			p.flat(soft, m, all, p.color("#0f172a", 0.045*alpha))
		}
	}
	switch e.Type {
	case "instance":
		component := p.design.screen(e.Of)
		if component == nil || !component.Component || depth >= maxDepth {
			p.flat(body, m, all, p.color("#e5e7eb", alpha))
			return
		}
		p.flat(body, m, all, p.color(first1(e.Fill, component.Fill, "#0000"), alpha))
		p.elements(e.inside(component), m, alpha, depth+1)
		return
	case "icon", "path":
		p.flat(body, m, all, p.color(l.fill, alpha))
		if width == 0 {
			width = 2
		}
		lines, box := readPath(e.Path), 100.0
		if e.Type == "icon" {
			lines, box = readPath(drawnIcons[first1(e.Icon, "star")]), 24
			// An icon keeps its proportions, and its lines grow with it.
			side := min(e.W, e.H)
			m = m.then(moveBy((e.W-side)/2, (e.H-side)/2)).then(matrix{side / box, 0, 0, side / box, 0, 0})
		} else {
			for i := range lines {
				for j := range lines[i] {
					lines[i][j].x, lines[i][j].y = lines[i][j].x*e.W/box, lines[i][j].y*e.H/box
				}
			}
			if e.Fill != "" {
				p.flat(lines, m, all, p.color(l.fill, alpha))
			}
		}
		p.flat(stroke(lines, width), m, all, p.color(l.color, alpha))
		return
	}
	from := p.color(l.fill, alpha)
	switch picture := p.pictures[e.Picture]; {
	case e.Type == "image" && picture != nil:
		p.flat(body, m, all, from)
		p.fill(body, m, all, showing(picture, e, alpha), nil)
	case e.Fill2 != "":
		p.fill(body, m, all, gradient(from, p.color(e.Fill2, alpha), e), nil)
	default:
		p.flat(body, m, all, from)
		if e.Type == "image" {
			if e.Picture != "" {
				p.flat(body, m, all, p.color("#e5e7eb", alpha)) // An SVG, or one too many.
			}
			cross := [][]point{{{0, 0}, {e.W, e.H}}, {{e.W, 0}, {0, e.H}}}
			p.flat(stroke(cross, 1), m, all, p.color("#0000001f", alpha))
		}
	}
	if width == 0 {
		width = 1
	}
	width = min(width, e.W/2, e.H/2)
	inner := roundBox(width, width, e.W-2*width, e.H-2*width, l.radius-width)
	if e.Type == "ellipse" {
		inner = oval(width, width, e.W-2*width, e.H-2*width)
	}
	p.flat(outline{body[0], reversed(inner)}, m, all, p.color(l.border, alpha))
	if e.Text != "" && !(e.Type == "image" && e.Picture != "") {
		p.write(e, l, m, p.color(l.color, alpha))
	}
}

func first1(all ...string) string {
	for _, s := range all {
		if s != "" {
			return s
		}
	}
	return ""
}

func gradient(from, to color.NRGBA, e *Element) paint {
	angle := 180.0
	if e.Angle != nil {
		angle = *e.Angle
	}
	sin, cos := math.Sincos(angle * math.Pi / 180)
	dx, dy := sin, -cos
	long := math.Abs(e.W*dx) + math.Abs(e.H*dy)
	mix := func(a, b uint8, t float64) uint8 { return uint8(float64(a) + (float64(b)-float64(a))*t) }
	return func(x, y float64) color.NRGBA {
		t := max(0, min(1, ((x-e.W/2)*dx+(y-e.H/2)*dy)/long+0.5))
		return color.NRGBA{mix(from.R, to.R, t), mix(from.G, to.G, t), mix(from.B, to.B, t), mix(from.A, to.A, t)}
	}
}

func showing(picture image.Image, e *Element, alpha float64) paint {
	size := picture.Bounds()
	w, h := float64(size.Dx()), float64(size.Dy())
	sx, sy := e.W/w, e.H/h
	switch e.Fit {
	case "fill":
	case "contain":
		sx = min(sx, sy)
		sy = sx
	default:
		sx = max(sx, sy)
		sy = sx
	}
	return func(x, y float64) color.NRGBA {
		at := image.Pt(size.Min.X+int(math.Floor((x-e.W/2)/sx+w/2)), size.Min.Y+int(math.Floor((y-e.H/2)/sy+h/2)))
		if !at.In(size) {
			return color.NRGBA{}
		}
		c := color.NRGBAModel.Convert(picture.At(at.X, at.Y)).(color.NRGBA)
		c.A = uint8(float64(c.A) * alpha)
		return c
	}
}

func (p *paper) write(e *Element, l looks, m matrix, ink color.NRGBA) {
	w := e.writer(l)
	lines, _ := w.wrap(e.Text, e.W-2*l.pad+0.5)
	step := l.size * e.lineHeight()
	high, y := float64(len(lines))*step, 0.0
	switch valign := first1(e.Valign, map[bool]string{true: "top", false: "middle"}[e.Type == "text"]); valign {
	case "middle":
		y = (e.H - high) / 2
	case "bottom":
		y = e.H - high
	}
	clip := p.Bounds()
	if e.Type != "text" && e.Rotate == 0 {
		x0, y0 := m.apply(0, 0)
		x1, y1 := m.apply(e.W, e.H)
		clip = clip.Intersect(image.Rect(int(x0), int(y0), int(math.Ceil(x1)), int(math.Ceil(y1))))
	}
	for _, line := range lines {
		_, down := m.apply(0, y)
		if e.Rotate == 0 && down > float64(clip.Max.Y) {
			return
		}
		wide := w.width(line)
		x := l.pad
		switch l.align {
		case "center":
			x = (e.W - wide) / 2
		case "right":
			x = e.W - l.pad - wide
		}
		base := y + step/2 + l.size*0.36
		if e.Underline {
			p.flat(outline{roundBox(x, base+l.size*0.1, wide, max(1, l.size*0.06), 0)}, m, clip, ink)
		}
		for _, r := range line {
			p.flat(w.glyph(r), m.then(moveBy(x, base)), clip, ink)
			x += w.advance(r)
		}
		y += step
	}
}

// glyph is a character with its baseline at 0.
func (w *writer) glyph(r rune) (all outline) {
	index, err := w.face.GlyphIndex(&w.buffer, r)
	if err != nil || index == 0 {
		if r < 0x2000 || r == 0xFE0F || r == 0x200D {
			return nil
		}
		// These fonts have no emoji. A ring shows that something is there.
		s := w.size * 0.8
		return outline{oval(s*0.1, -s*0.95, s, s), reversed(oval(s*0.2, -s*0.85, s*0.8, s*0.8))}
	}
	segments, err := w.face.LoadGlyph(&w.buffer, index, fixed.I(1000), nil)
	if err != nil {
		return nil
	}
	scale := w.size / 1000 / 64
	at := func(p fixed.Point26_6) point { return point{float64(p.X) * scale, float64(p.Y) * scale} }
	mix := func(a, b point, t float64) point { return point{a.x + (b.x-a.x)*t, a.y + (b.y-a.y)*t} }
	for _, s := range segments {
		last := len(all) - 1
		switch s.Op {
		case sfnt.SegmentOpMoveTo:
			all = append(all, []point{at(s.Args[0])})
		case sfnt.SegmentOpLineTo:
			all[last] = append(all[last], at(s.Args[0]))
		case sfnt.SegmentOpQuadTo:
			a, b, c := all[last][len(all[last])-1], at(s.Args[0]), at(s.Args[1])
			for i := 1; i <= 4; i++ {
				t := float64(i) / 4
				all[last] = append(all[last], mix(mix(a, b, t), mix(b, c, t), t))
			}
		}
	}
	return all
}

// ---------- the tool ----------

// One at a time per processor core would still be a lot. Drawing is short, so the others wait.
var drawSlots = make(chan struct{}, 2)

const drawTime = 4 * time.Second

// drawScreen returns a PNG at most 1000 pixels wide and 1400 high.
func drawScreen(d *Design, s *Screen, dark bool, pictures map[string]image.Image) (body []byte, whole bool, err error) {
	scale := min(1.5, 1000/s.W, 1400/s.H)
	size := image.Rect(0, 0, max(1, int(math.Round(s.W*scale))), max(1, int(math.Round(s.H*scale))))
	p := &paper{RGBA: image.NewRGBA(size), design: d, dark: dark, pictures: pictures, until: time.Now().Add(drawTime)}
	draw.Draw(p.RGBA, size, image.NewUniform(p.color(first1(s.Fill, "#ffffff"), 1)), image.Point{}, draw.Src)
	p.elements(s.Elements, matrix{scale, 0, 0, scale, 0, 0}, 1, 0)
	out := bytes.Buffer{}
	err = png.Encode(&out, p.RGBA)
	return out.Bytes(), p.parts <= maxParts && time.Now().Before(p.until), err
}

// picturesOn finds the pictures a screen shows, its components' included.
func (d *Design) picturesOn(s *Screen) map[string]bool {
	found, seen := map[string]bool{}, map[string]bool{}
	var look func(*Screen)
	look = func(s *Screen) {
		if s == nil || seen[s.ID] {
			return
		}
		seen[s.ID] = true
		for _, e := range s.Elements {
			if e.Type == "image" && e.Picture != "" {
				found[e.Picture] = true
			}
			if e.Type == "instance" {
				look(d.screen(e.Of))
			}
		}
	}
	look(s)
	return found
}

const (
	maxShownPictures = 12
	maxShownPixels   = 12_000_000
)

func (b *toolbox) seeMockup() {
	type seeInput struct {
		MockupID int64  `json:"mockup_id"`
		Screen   string `json:"screen" jsonschema:"ID of the screen to look at"`
		Dark     bool   `json:"dark,omitempty" jsonschema:"With the dark values of the shared colors"`
	}
	type loaded struct {
		design   Design
		pictures map[string][]byte
	}
	addContent(b, "see_mockup", "Look at a mockup", "Shows one screen of a mockup as a picture. Use it after drawing, to check spacing, overlaps and colors. Fonts and emoji look a little different to people.",
		reads, nil, func(ctx context.Context, in seeInput) ([]mcp.Content, error) {
			found, err := ask(b.hub, func(t *tx) (found loaded, err error) {
				if _, err := t.authenticate(b.key, "agent"); err != nil {
					return found, err
				}
				m, err := t.mockup(in.MockupID)
				if err != nil {
					return found, err
				}
				s := m.Design.screen(in.Screen)
				if s == nil {
					return found, fail("not_found", 404, sprintf("There is no screen %q in this mockup.", clip(in.Screen, 40)))
				}
				found = loaded{m.Design, map[string][]byte{}}
				for id := range m.Design.picturesOn(s) {
					if p, ok := t.pictureIn(id); ok && len(found.pictures) < maxShownPictures {
						found.pictures[id] = p.body
					}
				}
				return found, nil
			})
			if err != nil {
				return nil, err
			}
			select {
			case drawSlots <- struct{}{}:
				defer func() { <-drawSlots }()
			case <-ctx.Done():
				return nil, ctx.Err()
			}
			pictures, room := map[string]image.Image{}, maxShownPixels
			for id, body := range found.pictures {
				// Check the size before decoding: a tiny file can announce a huge image.
				config, _, err := image.DecodeConfig(bytes.NewReader(body))
				if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > room/config.Height {
					continue
				}
				if picture, _, err := image.Decode(bytes.NewReader(body)); err == nil {
					pictures[id] = picture
					room -= config.Width * config.Height
				}
			}
			s := found.design.screen(in.Screen)
			body, whole, err := drawScreen(&found.design, s, in.Dark, pictures)
			if err != nil {
				return nil, err
			}
			note := sprintf("Screen %s of mockup:%d, %v by %v pixels.", s.ID, in.MockupID, s.W, s.H)
			if !whole {
				note += " It holds too much to draw it all here, so the top elements are missing."
			}
			return []mcp.Content{&mcp.TextContent{Text: note}, &mcp.ImageContent{Data: body, MIMEType: "image/png"}}, nil
		})
}
