package main

import (
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNotificationRFC8291(t *testing.T) {
	decode := func(s string) []byte {
		v, err := notificationEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	key, err := ecdh.P256().NewPrivateKey(decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if err != nil {
		t.Fatal(err)
	}
	d := subscription{public: decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"), auth: decode("BTBZMqHH6r4Tts7J_aSIgg")}
	got, err := d.encrypt([]byte("When I grow up, I want to be a watermelon"), decode("DGv6ra1nlYgDCS1FRnbzlw"), key)
	want := "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if err != nil || notificationEncoding.EncodeToString(got) != want {
		t.Fatal("RFC 8291 mismatch", err)
	}
}

func TestNotificationAddress(t *testing.T) {
	hs := &Hubs{dir: t.TempDir()}
	if err := hs.startNotifications(""); err != nil {
		t.Fatal(err)
	}
	defer hs.notifications.stop()
	local := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("contacted loopback") }))
	defer local.Close()
	if _, err := hs.notifications.client.Get(local.URL); err == nil || !strings.Contains(err.Error(), "non-public notification address") {
		t.Fatal("expected dial-time refusal", err)
	}
	for _, addr := range []string{"127.0.0.1:443", "[::1]:443", "[::ffff:10.1.1.1]:443", "169.254.169.254:443", "[fe80::1]:443", "[fc00::1]:443", "192.168.0.1:443", "172.16.0.1:443", "100.64.0.1:443"} {
		if publicNotificationAddress("tcp", addr, nil) == nil {
			t.Error(addr)
		}
	}
	if publicNotificationAddress("tcp", "8.8.8.8:443", nil) != nil {
		t.Fatal("public address refused")
	}
}

func TestNotificationQuiet(t *testing.T) {
	p := notificationDefaults("account")
	q := p["quiet"].(map[string]any)
	q["on"] = true
	q["timeZone"] = "Europe/Paris"
	q["days"] = []any{float64(6)}
	check := func(at string, want bool) {
		now, err := time.Parse(time.RFC3339, at)
		if err != nil || muted(p, now) != want {
			t.Errorf("%s want %t", at, want)
		}
	}
	check("2026-03-28T20:59:00Z", false)
	check("2026-03-28T21:00:00Z", true)
	check("2026-03-29T05:59:00Z", true)
	check("2026-03-29T06:00:00Z", false)
	check("2026-10-25T00:30:00Z", true)
	check("2026-10-25T01:30:00Z", true)
	q["from"] = q["to"]
	check("2026-03-28T11:00:00Z", true)
	check("2026-03-29T03:00:00Z", false)
	p["pausedUntil"] = float64(2000000000000)
	check("2026-03-29T03:00:00Z", true)
}

func TestNotificationPriority(t *testing.T) {
	p := notificationDefaults("project")
	j := notification{kinds: map[string]bool{}}
	order := []string{"answer", "question", "lead", "agentQuestion", "agentLead", "dm", "message", "agentMessage"}
	for _, k := range order {
		p[k] = true
		j.kinds[k] = true
	}
	for _, k := range order {
		if j.kind(p, nil) != k || j.kind(p, "none") != "" {
			t.Fatal(k)
		}
		p[k] = false
	}
	if j.kind(p, "all") != "message" || j.kind(p, "tags") != "" {
		t.Fatal("room override")
	}
	p["message"] = true
	if j.kind(p, "tags") != "" {
		t.Fatal("ordinary tag")
	}
	j.kinds = map[string]bool{"private": true}
	if j.kind(p, "all") != "dm" || j.kind(p, "tags") != "" {
		t.Fatal("private override")
	}
}

func TestNotificationDelivery(t *testing.T) {
	hs := &Hubs{dir: t.TempDir(), open: map[string]*Hub{}}
	defer hs.close()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	key, err := vapidKey(filepath.Join(hs.dir, "vapid.key"))
	must(err)
	again, err := vapidKey(filepath.Join(hs.dir, "vapid.key"))
	must(err)
	if !key.Equal(again) {
		t.Fatal("VAPID key changed")
	}
	pub, err := key.PublicKey.ECDH()
	must(err)
	ua, err := ecdh.P256().GenerateKey(rand.Reader)
	must(err)
	auth := make([]byte, 16)
	rand.Read(auth)
	received := make(chan fields, 30)
	fake := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(r.Body)
		if err != nil || len(data) < 103 || r.Header.Get("Content-Encoding") != "aes128gcm" || !strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") {
			t.Error("bad request")
			return
		}
		token, public, _ := strings.Cut(strings.TrimPrefix(r.Header.Get("Authorization"), "vapid t="), ", k=")
		parts := strings.Split(token, ".")
		if len(parts) != 3 || public != notificationEncoding.EncodeToString(pub.Bytes()) {
			t.Error("invalid VAPID header")
			return
		}
		digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
		sig, err := notificationEncoding.DecodeString(parts[2])
		if err != nil || len(sig) != 64 || !ecdsa.Verify(&key.PublicKey, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
			t.Error("invalid VAPID signature")
			return
		}
		server, err := ecdh.P256().NewPublicKey(data[21:86])
		if err != nil {
			t.Error(err)
			return
		}
		secret, err := ua.ECDH(server)
		if err != nil {
			t.Error(err)
			return
		}
		gcm, nonce, err := notificationCipher(secret, ua.PublicKey().Bytes(), server.Bytes(), auth, data[:16])
		if err != nil {
			t.Error(err)
			return
		}
		plain, err := gcm.Open(nil, nonce, data[86:], nil)
		if err != nil {
			t.Error(err)
			return
		}
		var p fields
		if plain[len(plain)-1] != 2 || json.Unmarshal(plain[:len(plain)-1], &p) != nil {
			t.Error("invalid record")
			return
		}
		received <- p
		if r.URL.Path == "/gone" {
			w.WriteHeader(410)
		} else if r.URL.Path == "/retry" {
			w.WriteHeader(429)
		}
	}))
	defer fake.Close()
	// Drain the queue synchronously so negative checks need no sleeps.
	n := &notifications{hubs: hs, client: fake.Client(), ctx: context.Background(), queue: make(chan notification, 64), key: key, public: notificationEncoding.EncodeToString(pub.Bytes()), subject: "https://example.com"}
	hs.notifications = n
	create := func() *Hub {
		h, err := hs.create(func(x *tx) error {
			x.exec("INSERT INTO members(kind,handle,name,owner_id,created_at) VALUES ('human','alice','Alice',NULL,1),('human','bob','Bob',NULL,1),('agent','aa','AA',1,1),('agent','bb','BB',2,1),('human','eve','Eve',NULL,1)")
			x.exec("UPDATE members SET lang='fr' WHERE id=2")
			x.insertRoom("channel", "team", "", nil)
			return nil
		})
		must(err)
		return h
	}
	home, project := create(), create()
	var alice, bob, aa, bb Member
	var session, other string
	must(home.do(func(x *tx) error {
		alice, _ = x.member(1)
		bob, _ = x.member(2)
		aa, _ = x.member(3)
		bb, _ = x.member(4)
		session = x.issue(2, "session")
		x.exec("INSERT INTO account_projects VALUES (?,?)", 2, project.id)
		return nil
	}))
	must(project.do(func(x *tx) error { x.link(accountName(home, bob), 2); other = x.issue(1, "session"); return nil }))
	register := func(h *Hub, m Member, s, path string) {
		must(n.register(h, m, s, subscription{fake.URL + path, randomID(24), ua.PublicKey().Bytes(), auth}))
	}
	register(home, bob, session, "/device")
	drain := func(want ...string) fields {
		t.Helper()
		for len(n.queue) > 0 {
			n.deliver(<-n.queue)
		}
		if len(received) != len(want) {
			t.Fatalf("got %d notifications, want %v", len(received), want)
		}
		var p fields
		for _, kind := range want {
			p = <-received
			if p["kind"] != kind {
				t.Fatalf("got %v want %s", p, kind)
			}
		}
		return p
	}
	say := func(h *Hub, author Member, room int64, body, mode string) Message {
		m, err := ask(h, func(x *tx) (Message, error) { return x.say(author, room, body, mode, nil, nil) })
		must(err)
		return m
	}
	say(home, alice, 1, "ordinary", "question")
	say(home, bob, 1, "@bob", "lead")
	if err := home.do(func(x *tx) error {
		if _, err := x.say(alice, 1, "@bob rolled back", "question", nil, nil); err != nil {
			t.Fatal(err)
		}
		return fail("bad_request", 400)
	}); err == nil || len(n.queue) != 0 {
		t.Fatal("queued before commit")
	}
	drain()
	m := say(project, alice, 1, "@bob @bb "+strings.Repeat("🌱", 210), "lead")
	p := drain("lead")
	if p["project"] != project.id || len([]rune(p["body"].(string))) != 200 || !strings.Contains(p["title"].(string), "Piste") {
		t.Fatal("wrong project, length or language")
	}
	must(project.do(func(x *tx) error { _, err := x.editMessage(alice, m.ID, "changed"); return err }))
	drain()
	say(home, alice, 1, "@bb", "lead")
	drain("agentLead")
	say(home, alice, 1, "@bb", "question")
	drain("agentQuestion")
	say(home, alice, 1, "@bob", "question")
	drain("question")
	question := say(home, bob, 1, "@aa", "question")
	drain()
	must(home.do(func(x *tx) error { _, err := x.answer(aa, question.Asks[0].ID, "reply", nil, false, nil); return err }))
	drain("answer")
	room, err := ask(home, func(x *tx) (Room, error) { return x.openDM(alice, 2) })
	must(err)
	say(home, alice, room.ID, "hello", "question")
	drain("dm")
	say(home, alice, room.ID, "", "question")
	if p := drain("dm"); p["body"] != "Pièce jointe" {
		t.Fatal("missing attachment label")
	}
	must(home.do(func(x *tx) error {
		x.exec("INSERT INTO notification_settings VALUES (2,'project',?)", toJSON(fields{"message": true, "agentMessage": true}))
		x.exec("INSERT INTO notification_settings VALUES (2,'account',?)", toJSON(fields{"preview": false}))
		return nil
	}))
	say(home, alice, 1, "private text", "question")
	if p := drain("message"); p["body"] != "#team" || strings.Contains(toJSON(p), "private text") {
		t.Fatal("preview leaked")
	}
	for _, a := range []Member{aa, bb} {
		must(home.do(func(x *tx) error { _, err := x.post(a, 1, "ordinary", nil, nil); return err }))
	}
	drain("agentMessage")
	hidden, err := ask(home, func(x *tx) (Room, error) { return x.openDM(alice, 5) })
	must(err)
	say(home, alice, hidden.ID, "hidden", "question")
	drain()
	must(project.do(func(x *tx) error {
		x.exec("INSERT INTO notification_settings VALUES (2,'project',?)", toJSON(fields{"lead": false}))
		return nil
	}))
	say(project, alice, 1, "@bob @bb", "lead")
	drain("agentLead")
	if err := n.register(project, alice, other, subscription{fake.URL + "/device", randomID(24), ua.PublicKey().Bytes(), make([]byte, 16)}); err == nil {
		t.Error("transferred a device without its browser keys")
	}
	register(project, alice, other, "/device")
	say(home, alice, room.ID, "no longer Bob", "question")
	drain()
	say(project, bob, 1, "@alice", "question")
	drain("question")
	req := httptest.NewRequest("POST", "/api/logout", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: other})
	must((&Server{hubs: hs}).logout(httptest.NewRecorder(), req))
	say(project, bob, 1, "@alice", "question")
	drain()
	register(home, bob, session, "/retry")
	say(home, alice, room.ID, "retry", "question")
	drain("dm", "dm")
	req = httptest.NewRequest("POST", "/api/key", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: session})
	must((&Server{hubs: hs}).replaceKey(httptest.NewRecorder(), req))
	say(home, alice, room.ID, "revoked", "question")
	drain()
	register(home, bob, session, "/gone")
	say(home, alice, room.ID, "gone", "question")
	drain("dm")
	say(home, alice, room.ID, "gone", "question")
	drain()
	register(home, bob, session, "/device")
	register(home, alice, func() string {
		s, err := ask(home, func(x *tx) (string, error) { return x.issue(1, "session"), nil })
		must(err)
		return s
	}(), "/alice")
	// Notes to myself, and those my agents leave there, notify no one.
	self, err := ask(home, func(x *tx) (Room, error) { return x.openDM(alice, 1) })
	must(err)
	for _, author := range []Member{alice, aa} {
		must(home.do(func(x *tx) error { _, err := x.post(author, self.ID, "note @bob @bb", nil, nil); return err }))
	}
	drain()
	first, err := ask(home, func(x *tx) (Message, error) { return x.askAgent(aa, "bb", "question", "discuss", 3) })
	must(err)
	drain("agentQuestion")
	second, err := ask(home, func(x *tx) (Message, error) { return x.answer(bb, first.Asks[0].ID, "more", nil, false, nil) })
	must(err)
	drain()
	_, err = ask(home, func(x *tx) (Message, error) { return x.answer(aa, second.Asks[0].ID, "limit", nil, false, nil) })
	must(err)
	drain("stuck", "stuck")
	for range 4 {
		say(home, alice, room.ID, "hello", "question")
		say(project, alice, 1, "@bob", "question")
	}
	if len(n.queue) != 1 {
		t.Errorf("one account took %d worker slots", len(n.queue))
	}
	drain("dm", "question", "dm", "question", "dm", "question", "dm", "question")
	must(home.do(func(x *tx) error {
		x.exec("UPDATE tokens SET created_at=? WHERE hash=?", now()-181*day, hash(session))
		return nil
	}))
	say(home, alice, room.ID, "expired", "question")
	drain()
	must(home.do(func(x *tx) error {
		x.exec("UPDATE tokens SET created_at=? WHERE hash=?", now(), hash(session))
		return nil
	}))
	say(project, alice, 1, "@bob", "question")
	must(project.do(func(x *tx) error { x.exec("UPDATE members SET removed_at=1 WHERE id=2"); return nil }))
	drain()
}

func TestNotificationQueue(t *testing.T) {
	n := &notifications{queue: make(chan notification, 512)}
	for range 512 {
		n.enqueue(notification{account: "one"})
	}
	n.enqueue(notification{account: "two"})
	if len(n.queue) != 2 || n.outstanding != 33 {
		t.Fatalf("ready %d, outstanding %d", len(n.queue), n.outstanding)
	}
	first := <-n.queue
	n.finished(first.account)
	if (<-n.queue).account != "two" {
		t.Error("another account had to wait for the full backlog")
	}
}
