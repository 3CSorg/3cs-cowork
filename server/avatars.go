package main

import (
	"bytes"
	"encoding/base64"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"strconv"
)

const (
	maxAvatar     = 300_000 // bytes
	maxAvatarSide = 512     // pixels
)

type avatar struct {
	kind string
	body []byte
}

// parseAvatar accepts small PNG and JPEG images only: SVG can carry scripts. The app shrinks and crops
// pictures before sending them.
func parseAvatar(v any) (avatar, error) {
	bad := fail("bad_image", 400, "Expected a base64 PNG or JPEG, at most 512 pixels wide and high.")
	encoded, _ := v.(string)
	body, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(body) > maxAvatar {
		return avatar{}, bad
	}
	// Check the size before decoding: a tiny file can announce a huge image.
	config, _, err := image.DecodeConfig(bytes.NewReader(body))
	if err != nil || config.Width > maxAvatarSide || config.Height > maxAvatarSide {
		return avatar{}, bad
	}
	_, format, err := image.Decode(bytes.NewReader(body))
	if err != nil {
		return avatar{}, bad
	}
	return avatar{"image/" + format, body}, nil
}

// checkAvatarOwner: you choose your own picture and your agents'.
func (t *tx) checkAvatarOwner(me Member, id int64) error {
	target, err := t.member(id)
	if err != nil {
		return err
	}
	if target.Removed || (target.ID != me.ID && !target.ownedBy(me.ID)) {
		return fail("forbidden", 403)
	}
	return nil
}

func (t *tx) setAvatar(me Member, id int64, v any) error {
	if err := t.checkAvatarOwner(me, id); err != nil {
		return err
	}
	picture, err := parseAvatar(v)
	if err != nil {
		return err
	}
	t.exec("INSERT OR REPLACE INTO avatars (member_id, version, kind, body) VALUES (?, ?, ?, ?)",
		id, randomID(12), picture.kind, picture.body)
	t.announceMembers()
	return nil
}

func (t *tx) removeAvatar(me Member, id int64) error {
	if err := t.checkAvatarOwner(me, id); err != nil {
		return err
	}
	t.exec("DELETE FROM avatars WHERE member_id = ?", id)
	t.announceMembers()
	return nil
}

// avatar serves a picture to the members of its project.
func (s *Server) avatar(w http.ResponseWriter, r *http.Request) error {
	h, enter, err := s.enter(r)
	if err != nil {
		return err
	}
	picture, err := ask(h, func(t *tx) (avatar, error) {
		if _, err := enter(t); err != nil {
			return avatar{}, err
		}
		a, ok := first(t, func(scan scanner) (a avatar) {
			scan(&a.kind, &a.body)
			return a
		}, "SELECT kind, body FROM avatars WHERE member_id = ?", pathNumber(r, "id"))
		if !ok {
			return a, fail("not_found", 404)
		}
		return a, nil
	})
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", picture.kind)
	w.Header().Set("Content-Length", strconv.Itoa(len(picture.body)))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// Each picture has its own address, so browsers can keep it. Shared caches must not.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Write(picture.body)
	return nil
}
