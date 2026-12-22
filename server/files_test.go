package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type downloadWriter struct {
	*httptest.ResponseRecorder
	deadline time.Time
	onWrite  func()
}

func (w *downloadWriter) SetWriteDeadline(deadline time.Time) error {
	w.deadline = deadline
	return nil
}

func (w *downloadWriter) Write(body []byte) (int, error) {
	if w.onWrite != nil {
		w.onWrite()
	}
	return w.ResponseRecorder.Write(body)
}

func TestDownloadLimits(t *testing.T) {
	s := &Server{hubs: &Hubs{dir: t.TempDir(), open: map[string]*Hub{}}, setupCode: "right"}
	defer s.hubs.close()
	handler := s.handler(http.NotFoundHandler())
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("POST", "/api/spaces", strings.NewReader(`{"name":"Greg","spaceName":"Test","setupCode":"right"}`)))
	if w.Code != 200 {
		t.Fatal(w.Body)
	}
	cookie := w.Result().Cookies()[0]
	upload := httptest.NewRequest("POST", "/api/rooms/1/files?name=test", strings.NewReader("hello"))
	upload.AddCookie(cookie)
	w = httptest.NewRecorder()
	handler.ServeHTTP(w, upload)
	if w.Code != 200 {
		t.Fatal(w.Body)
	}
	var download func(int)
	download = func(active int) {
		r := httptest.NewRequest("GET", "/api/files/1", nil)
		r.AddCookie(cookie)
		w := &downloadWriter{ResponseRecorder: httptest.NewRecorder()}
		if active < 8 {
			w.onWrite = func() { download(active + 1) }
		}
		handler.ServeHTTP(w, r)
		if active == 8 {
			if w.Code != 503 {
				t.Errorf("busy: %d", w.Code)
			}
		} else if w.Code != 200 || w.Body.String() != "hello" || !w.deadline.After(time.Now()) {
			t.Errorf("download: %d, deadline %v", w.Code, w.deadline)
		}
	}
	download(0)
}
