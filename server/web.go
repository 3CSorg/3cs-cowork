package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

// page is one file of the exported web app.
type page struct {
	body        []byte
	contentType string
	policy      string
}

// Windows takes types from the registry, where other programs change them.
var contentTypes = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".txt": "text/plain; charset=utf-8", ".sh": "text/plain; charset=utf-8", ".json": "application/json",
	".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
	".woff2": "font/woff2",
}

var inlineScript = regexp.MustCompile(`(?s)<script([^>]*)>(.*?)</script>`)

// policyOf: Next.js puts small scripts in each page, so the security policy lists their hashes. Any
// other script, such as one hidden in a message, is blocked.
func policyOf(html []byte) string {
	allowed := []string{"'self'"}
	for _, m := range inlineScript.FindAllSubmatch(html, -1) {
		if strings.Contains(string(m[1]), " src=") {
			continue
		}
		sum := sha256.Sum256(m[2])
		if hash := "'sha256-" + base64.StdEncoding.EncodeToString(sum[:]) + "'"; !slices.Contains(allowed, hash) {
			allowed = append(allowed, hash)
		}
	}
	return strings.Join([]string{
		"default-src 'self'",
		"script-src " + strings.Join(allowed, " "),
		"style-src 'self' 'unsafe-inline'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self' https://github.com", // Creating the GitHub App is a form sent there.
		"frame-ancestors 'none'",
	}, "; ")
}

// loadWeb reads the web app that `next build` wrote. In development there is none, as Next.js serves it.
func loadWeb(dir string) (http.Handler, error) {
	pages := map[string]page{}
	err := filepath.WalkDir(dir, func(file string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		body, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		name, err := filepath.Rel(dir, file)
		if err != nil {
			return err
		}
		p := page{body: body, contentType: contentTypes[path.Ext(file)]}
		if p.contentType == "" {
			p.contentType = "application/octet-stream"
		}
		if path.Ext(file) == ".html" {
			p.policy = policyOf(body)
		}
		if path.Ext(file) == ".sh" {
			p.body = bytes.ReplaceAll(body, []byte("\r\n"), []byte("\n"))
		}
		pages["/"+filepath.ToSlash(name)] = p
		return nil
	})
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		for _, name := range []string{r.URL.Path, r.URL.Path + ".html", path.Join(r.URL.Path, "index.html")} {
			if p, ok := pages[name]; ok {
				p.serve(w, r)
				return
			}
		}
		missing, ok := pages["/404.html"]
		if !ok {
			http.NotFound(w, r)
			return
		}
		missing.headers(w)
		w.WriteHeader(http.StatusNotFound)
		w.Write(missing.body)
	}), nil
}

func (p page) headers(w http.ResponseWriter) {
	w.Header().Set("Content-Type", p.contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	if p.policy != "" {
		w.Header().Set("Content-Security-Policy", p.policy)
	}
}

func (p page) serve(w http.ResponseWriter, r *http.Request) {
	p.headers(w)
	sum := sha256.Sum256(p.body)
	w.Header().Set("ETag", `"`+hex.EncodeToString(sum[:8])+`"`)
	w.Header().Set("Cache-Control", "no-cache")
	if strings.HasPrefix(r.URL.Path, "/_next/static/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable") // Their names change with their content.
	}
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(p.body))
}
