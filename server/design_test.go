package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"os"
	"strings"
	"testing"
)

func ptr[T any](v T) *T { return &v }

func sample() Design {
	return Design{
		Colors: []Swatch{{ID: "brand", Value: "#c2542d", Dark: "#ffb08a"}},
		Screens: []Screen{
			{ID: "home", Name: "Home", W: 390, H: 500, Fill: "#fff8f0", Elements: []Element{
				{ID: "card", Type: "box", X: 20, Y: 20, W: 350, H: 120, Fill: "#ffffff", Border: "#eadfd2", Radius: ptr(16.0), Shadow: "medium"},
				{ID: "photo", Type: "image", X: 32, Y: 32, W: 96, H: 96, Radius: ptr(12.0), Picture: "abcdefghijkmnpqr"},
				{ID: "title", Type: "text", X: 140, Y: 40, W: 200, H: 26, Text: "Lemon chicken", Size: 18, Bold: ptr(true)},
				{ID: "sub", Type: "text", X: 140, Y: 70, W: 200, H: 44, Text: "45 min for four people, and it keeps well", Size: 14, Color: "#7a6a58"},
				{ID: "go", Type: "button", X: 20, Y: 160, W: 350, H: 52, Text: "Cook it", Fill: "$brand", Fill2: "#7a2f8f", Angle: ptr(90.0)},
				{ID: "heart", Type: "icon", X: 330, Y: 30, W: 28, H: 28, Icon: "heart", Color: "$brand"},
				{ID: "turned", Type: "box", X: 60, Y: 250, W: 80, H: 80, Rotate: 30, Opacity: ptr(0.5), Text: "Turned"},
				{ID: "wave", Type: "path", X: 180, Y: 250, W: 180, H: 80, Path: "M0 50C25 0 25 0 50 50C75 100 75 100 100 50", Color: "#2563eb", BorderWidth: 4},
				{ID: "tabs", Type: "instance", Of: "bar", X: 0, Y: 436, W: 390, H: 64, Texts: map[string]string{"bar-b": "Saved"}},
			}},
			{ID: "bar", Name: "Tab bar", Component: true, X: 500, W: 300, H: 64, Fill: "#ffffff", Elements: []Element{
				{ID: "bar-line", Type: "box", X: 0, Y: 0, W: 300, H: 1, Fill: "#eadfd2"},
				{ID: "bar-i", Type: "icon", X: 40, Y: 10, W: 24, H: 24, Icon: "house"},
				{ID: "bar-a", Type: "text", X: 22, Y: 38, W: 60, H: 18, Text: "Home", Size: 12, Align: "center"},
				{ID: "bar-j", Type: "icon", X: 236, Y: 10, W: 24, H: 24, Icon: "bookmark"},
				{ID: "bar-b", Type: "text", X: 218, Y: 38, W: 60, H: 18, Text: "Later", Size: 12, Align: "center"},
			}},
		},
	}
}

func TestDrawScreen(t *testing.T) {
	d := sample()
	if err := d.check(); err != nil {
		t.Fatal(err)
	}
	photo := image.NewRGBA(image.Rect(0, 0, 40, 20))
	for x := range 40 {
		for y := range 20 {
			photo.Set(x, y, color.RGBA{uint8(x * 6), 180, uint8(y * 12), 255})
		}
	}
	shades := map[bool]color.Color{}
	for _, dark := range []bool{false, true} {
		body, whole, err := drawScreen(&d, &d.Screens[0], dark, map[string]image.Image{"abcdefghijkmnpqr": photo})
		if err != nil || !whole {
			t.Fatal(whole, err)
		}
		if path := os.Getenv("DRAWN"); path != "" && !dark {
			os.WriteFile(path, body, 0o600)
		}
		picture, err := png.Decode(bytes.NewReader(body))
		if err != nil || picture.Bounds().Dx() != 585 {
			t.Fatal(picture.Bounds(), err)
		}
		shades[dark] = picture.At(45, 280) // The left end of the button.
	}
	if shades[false] == shades[true] {
		t.Error("dark mode should change the shared color")
	}
}

func TestMockupAdvice(t *testing.T) {
	d := sample()
	if advice := d.advice(); advice != "" {
		t.Error("unexpected advice", advice)
	}
	home := &d.Screens[0]
	home.Elements = append(home.Elements,
		Element{ID: "long", Type: "text", X: 140, Y: 72, W: 200, H: 18, Text: "This will never fit on a single line of this size"},
		Element{ID: "odd", Type: "box", X: 0, Y: 0, W: 10, H: 10, Fill: "$nope", Actions: []Action{{Do: "overlay", To: "gone"}}})
	advice := d.advice()
	for _, want := range []string{"not fit in w and h: long.", "sub and long", "does not exist: odd.", "ID of a screen: odd."} {
		if !strings.Contains(advice, want) {
			t.Errorf("wanted %q in %q", want, advice)
		}
	}
}

func TestComponentsDoNotLoop(t *testing.T) {
	loop := Screen{ID: "a", W: 100, H: 100, Component: true}
	for range 50 {
		loop.Elements = append(loop.Elements, Element{Type: "instance", Of: "a", W: 100, H: 100})
	}
	d := Design{Screens: []Screen{loop}}
	if err := d.check(); err == nil {
		t.Error("should refuse a component that holds itself")
	}
	if _, whole, err := drawScreen(&d, &d.Screens[0], false, nil); err != nil || whole {
		t.Error("should stop at the limit", err)
	}
}

func TestPins(t *testing.T) {
	for _, c := range []struct {
		pin              string
		at, size         float64
		wantAt, wantSize float64
	}{
		{"", 10, 20, 10, 20}, {"", 10, 80, 10, 180}, {"", 40, 20, 90, 20}, {"", 70, 20, 170, 20},
		{"scale", 10, 20, 20, 40}, {"left", 70, 20, 70, 20},
	} {
		if at, size := pinned(c.pin, c.at, c.size, 100, 200); at != c.wantAt || size != c.wantSize {
			t.Errorf("%+v gave %v, %v", c, at, size)
		}
	}
}
