package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

var notificationEncoding = base64.RawURLEncoding

type notifications struct {
	hubs            *Hubs
	key             *ecdsa.PrivateKey
	public, subject string
	client          *http.Client
	subscriptions   sync.Mutex
	queue           chan notification
	queueMu         sync.Mutex
	waiting         map[string][]notification
	outstanding     int
	ctx             context.Context
	cancel          context.CancelFunc
	workers         sync.WaitGroup
}

func vapidKey(file string) (*ecdsa.PrivateKey, error) {
	data, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return nil, err
		}
		data, err = x509.MarshalECPrivateKey(key)
		if err != nil {
			return nil, err
		}
		f, err := os.CreateTemp(filepath.Dir(file), ".vapid-*")
		if err != nil {
			return nil, err
		}
		defer os.Remove(f.Name())
		_, err = f.Write(data)
		closeErr := f.Close()
		if err != nil {
			return nil, err
		}
		if closeErr != nil {
			return nil, closeErr
		}
		if err = os.Link(f.Name(), file); errors.Is(err, os.ErrExist) {
			return vapidKey(file)
		} else if err != nil {
			return nil, err
		}
		return key, nil
	}
	if err != nil {
		return nil, err
	}
	key, err := x509.ParseECPrivateKey(data)
	if err != nil || key.Curve != elliptic.P256() {
		return nil, errors.New("invalid VAPID key")
	}
	return key, nil
}

// Control runs for each numeric address after DNS resolution, before connect.
func publicNotificationAddress(network, address string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(address)
	if err != nil {
		return err
	}
	ip := ap.Addr().Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" {
		return errors.New("non-public notification address")
	}
	for _, block := range []string{"0.0.0.0/8", "100.64.0.0/10", "198.18.0.0/15", "192.0.0.0/24", "64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "::/96", "fec0::/10"} {
		if netip.MustParsePrefix(block).Contains(ip) {
			return errors.New("reserved notification address")
		}
	}
	return nil
}

func (hs *Hubs) startNotifications(origin string) error {
	key, err := vapidKey(filepath.Join(hs.dir, "vapid.key"))
	if err != nil {
		return err
	}
	subject := "https://example.com"
	if u, err := url.Parse(origin); err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil {
		subject = "https://" + u.Host
	}
	pub, err := key.PublicKey.ECDH()
	if err != nil {
		return err
	}
	dial := net.Dialer{Control: publicNotificationAddress}
	client := &http.Client{
		Timeout:       6 * time.Second,
		Transport:     &http.Transport{DialContext: dial.DialContext, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	ctx, cancel := context.WithCancel(context.Background())
	n := &notifications{
		hubs: hs, key: key, subject: subject, public: notificationEncoding.EncodeToString(pub.Bytes()),
		ctx: ctx, cancel: cancel, client: client, queue: make(chan notification, 512),
	}
	hs.notifications = n
	for range 3 {
		n.workers.Go(func() {
			for {
				select {
				case <-ctx.Done():
					return
				case job := <-n.queue:
					n.deliver(job)
				}
			}
		})
	}
	return nil
}

// Keep only one job per account ready or running, across all its projects.
func (n *notifications) enqueue(j notification) {
	n.queueMu.Lock()
	defer n.queueMu.Unlock()
	if n.waiting == nil {
		n.waiting = make(map[string][]notification)
	}
	pending, busy := n.waiting[j.account]
	if n.outstanding >= cap(n.queue) || len(pending) >= 31 {
		return
	}
	n.outstanding++
	if busy {
		n.waiting[j.account] = append(pending, j)
	} else {
		n.waiting[j.account] = nil
		n.queue <- j
	}
}

func (n *notifications) finished(account string) {
	n.queueMu.Lock()
	defer n.queueMu.Unlock()
	n.outstanding--
	if pending := n.waiting[account]; len(pending) > 0 {
		n.queue <- pending[0]
		n.waiting[account] = pending[1:]
	} else {
		delete(n.waiting, account)
	}
}

func (n *notifications) stop() {
	n.cancel()
	n.workers.Wait()
	n.client.CloseIdleConnections()
}

type subscription struct {
	endpoint, version string
	public, auth      []byte
}

// RFC 8291, section 3.4. The browser key comes first in the HKDF context.
func notificationCipher(secret, ua, server, auth, salt []byte) (cipher.AEAD, []byte, error) {
	ikm, err := hkdf.Key(sha256.New, secret, auth, "WebPush: info\x00"+string(ua)+string(server), 32)
	if err != nil {
		return nil, nil, err
	}
	key, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, nil, err
	}
	nonce, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, err
	}
	gcm, err := cipher.NewGCM(block)
	return gcm, nonce, err
}

func (d subscription) encrypt(body, salt []byte, key *ecdh.PrivateKey) ([]byte, error) {
	ua, err := ecdh.P256().NewPublicKey(d.public)
	if err != nil {
		return nil, err
	}
	secret, err := key.ECDH(ua)
	if err != nil {
		return nil, err
	}
	server := key.PublicKey().Bytes()
	gcm, nonce, err := notificationCipher(secret, d.public, server, d.auth, salt)
	if err != nil {
		return nil, err
	}
	header := append(salt, 0, 0, 16, 0, 65)
	return gcm.Seal(append(header, server...), nonce, append(body, 2), nil), nil
}

func (n *notifications) send(d subscription, payload []byte) int {
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return 0
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	body, err := d.encrypt(payload, salt, key)
	if err != nil {
		return 0
	}
	req, err := http.NewRequestWithContext(n.ctx, "POST", d.endpoint, bytes.NewReader(body))
	if err != nil {
		return 0
	}
	encode := notificationEncoding.EncodeToString
	claims := fields{"aud": "https://" + req.URL.Host, "exp": time.Now().Add(time.Hour).Unix(), "sub": n.subject}
	token := "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9." + encode([]byte(toJSON(claims)))
	digest := sha256.Sum256([]byte(token))
	r, s, err := ecdsa.Sign(rand.Reader, n.key, digest[:])
	if err != nil {
		return 0
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	req.Header.Set("Authorization", "vapid t="+token+"."+encode(sig)+", k="+n.public)
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", "300")
	resp, err := n.client.Do(req)
	if err != nil {
		return 0
	}
	resp.Body.Close()
	return resp.StatusCode
}
