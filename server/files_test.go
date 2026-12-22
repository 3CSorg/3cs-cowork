package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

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
	get := func() *http.Request {
		r := httptest.NewRequest("GET", "/api/files/1", nil)
		r.AddCookie(cookie)
		return r
	}
	wait := downloadWait
	defer func() { downloadWait = wait }()

	// With every slot taken, a download waits. It goes on as soon as one is free, and gives up after a while.
	for range cap(downloadSlots) {
		downloadSlots <- struct{}{}
	}
	downloadWait = 50 * time.Millisecond
	w = httptest.NewRecorder()
	if handler.ServeHTTP(w, get()); w.Code != 503 {
		t.Errorf("no slot: %d", w.Code)
	}
	downloadWait = 10 * time.Second
	time.AfterFunc(50*time.Millisecond, func() { <-downloadSlots })
	w = httptest.NewRecorder()
	if handler.ServeHTTP(w, get()); w.Code != 200 || w.Body.String() != "hello" {
		t.Errorf("after waiting: %d %s", w.Code, w.Body)
	}
	for len(downloadSlots) > 0 {
		<-downloadSlots
	}
}
