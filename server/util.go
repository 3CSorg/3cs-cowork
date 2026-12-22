package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf16"

	"golang.org/x/text/unicode/norm"
)

// Error is a problem the caller can act on. Detail is English, for agents and logs; the web app
// translates Code.
type Error struct {
	Code   string
	Status int
	Detail string
}

func (e *Error) Error() string { return e.Detail }

func fail(code string, status int, detail ...string) error {
	e := &Error{Code: code, Status: status, Detail: code}
	if len(detail) > 0 {
		e.Detail = detail[0]
	}
	return e
}

func asError(err error) (*Error, bool) {
	var e *Error
	ok := errors.As(err, &e)
	return e, ok
}

func now() int64 { return time.Now().UnixMilli() }

const alphabet = "abcdefghijkmnpqrstuvwxyz23456789" // 32 characters, no look-alikes

func randomID(length int) string {
	id := make([]byte, length)
	rand.Read(id) // Never fails: crypto/rand stops the program instead.
	for i, b := range id {
		id[i] = alphabet[b%32]
	}
	return string(id)
}

func hash(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

// validSignature checks a GitHub-style `sha256=<hex>` signature in constant time.
func validSignature(secret string, body []byte, header string) bool {
	signature, err := hex.DecodeString(strings.TrimPrefix(header, "sha256="))
	if err != nil || !strings.HasPrefix(header, "sha256=") {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return hmac.Equal(signature, mac.Sum(nil))
}

var (
	spacePattern = regexp.MustCompile(`^[a-z2-9]{12}$`)
	keyPattern   = regexp.MustCompile(`^3cs_([a-z2-9]{12})_[a-z2-9]{32}$`)
)

// newKey makes a key like `3cs_<space>_<secret>`, so a request finds its space without a lookup.
func newKey(space string) string { return "3cs_" + space + "_" + randomID(32) }

func spaceOf(key string) string {
	if m := keyPattern.FindStringSubmatch(key); m != nil {
		return m[1]
	}
	return ""
}

// plain drops accents and case, so @Grégoire finds gregoire.
func plain(text string) string {
	return strings.ToLower(strings.Map(func(r rune) rune {
		if r >= 0x300 && r <= 0x36F {
			return -1
		}
		return r
	}, norm.NFD.String(text)))
}

var notHandle = regexp.MustCompile(`[^a-z0-9]+`)

func slug(name string) string {
	s := strings.Trim(notHandle.ReplaceAllString(plain(name), "-"), "-")
	return strings.TrimRight(s[:min(len(s), 30)], "-")
}

// text reads a trimmed string from a JSON body.
func text(value any, max int, required bool) (string, error) {
	if value == nil {
		if required {
			return "", fail("empty", 400, "A required text value is missing.")
		}
		return "", nil
	}
	s, ok := value.(string)
	if !ok {
		return "", fail("bad_request", 400)
	}
	s = strings.TrimSpace(s)
	if required && s == "" {
		return "", fail("empty", 400, "The text is empty.")
	}
	if length(s) > max {
		return "", fail("too_long", 400, sprintf("The text is too long (%d characters at most).", max))
	}
	return s, nil
}

// length counts like JavaScript does, so the web app and the server agree on every limit.
func length(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
	}
	return n
}

// clip keeps at most max characters.
func clip(s string, max int) string {
	n := 0
	for i := range s {
		if n == max {
			return s[:i]
		}
		n++
	}
	return s
}

var newLine = regexp.MustCompile(`(\r)?\n|[\r\v\f\x1c-\x1e\x{85}\x{2028}\x{2029}]`)

func singleLine(value any, max int, required bool) (string, error) {
	if s, ok := value.(string); ok && newLine.MatchString(s) {
		return "", fail("bad_request", 400, "Use a single line.")
	}
	return text(value, max, required)
}

func firstLine(s string) string {
	if at := newLine.FindStringIndex(s); at != nil {
		s = s[:at[0]]
	}
	return clip(s, 200)
}
