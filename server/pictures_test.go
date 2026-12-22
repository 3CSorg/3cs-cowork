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
