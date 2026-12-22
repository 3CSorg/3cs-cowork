package main

import (
	"bytes"
	"image"
	"image/png"
	"testing"
)

func TestImagesForAgents(t *testing.T) {
	var large bytes.Buffer
	if err := png.Encode(&large, image.NewRGBA(image.Rect(0, 0, 4000, 1000))); err != nil {
		t.Fatal(err)
	}
	shown, kind, err := forModel(large.Bytes(), "image/png")
	if err != nil {
		t.Fatal(err)
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(shown))
	if err != nil || kind != "image/jpeg" || format != "jpeg" || config.Width != shownSide || config.Height != 392 {
		t.Errorf("%s %s %dx%d %v", kind, format, config.Width, config.Height, err)
	}
	// A GIF header can announce a huge image in a few bytes.
	if _, _, err := forModel([]byte("GIF89a\xff\xff\xff\xff\x00\x00\x00"), "image/gif"); err == nil {
		t.Error("accepted a huge image")
	}
}

func TestAgentPictures(t *testing.T) {
	// Noise, which compresses badly.
	from := image.NewRGBA(image.Rect(0, 0, 3000, 900))
	for i := range from.Pix {
		from.Pix[i] = byte(i * i >> 3)
	}
	for y := range 900 {
		for x := range 3000 {
			from.Pix[from.PixOffset(x, y)+3] = 255
		}
	}
	var large bytes.Buffer
	if err := png.Encode(&large, from); err != nil {
		t.Fatal(err)
	}
	var clear bytes.Buffer
	if err := png.Encode(&clear, image.NewRGBA(image.Rect(0, 0, 100, 40))); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		kind          pictureKind
		body          []byte
		format        string
		width, height int
	}{
		{avatars, large.Bytes(), "jpeg", 512, 512},
		{banners, large.Bytes(), "jpeg", 1200, 480},
		{avatars, clear.Bytes(), "png", 40, 40},
		{banners, clear.Bytes(), "png", 100, 40},
	} {
		p, err := test.kind.fit(test.body)
		if err != nil {
			t.Fatal(err)
		}
		config, format, err := image.DecodeConfig(bytes.NewReader(p.body))
		if err != nil || format != test.format || p.kind != "image/"+format || config.Width != test.width || config.Height != test.height || len(p.body) > test.kind.bytes {
			t.Errorf("%s: %s %dx%d, %d bytes, %v", test.kind.table, format, config.Width, config.Height, len(p.body), err)
		}
	}
}
