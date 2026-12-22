// Cowork is the 3CS Cowork server: one program and one folder of SQLite files, a file per project.
package main

import (
	"bufio"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func main() {
	if err := run(); err != nil {
		slog.Error("stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	if err := loadEnv(".env"); err != nil {
		return err
	}
	var (
		addr = env("COWORK_ADDR", "localhost:3000")
		data = env("COWORK_DATA", "data")
		old  = env("COWORK_IMPORT", "hub/.cloudflare/state/v3/do/3cs-cowork-Hub")
	)
	if err := os.MkdirAll(data, 0o700); err != nil {
		return err
	}
	if err := importCloudflare(old, data); err != nil {
		return err
	}
	web, err := loadWeb(env("COWORK_WEB", "out"))
	if err != nil {
		return err
	}
	github, err := openGitHub(filepath.Join(data, "github.json"))
	if err != nil {
		return err
	}
	s := &Server{
		github:    github,
		hubs:      &Hubs{dir: data, open: map[string]*Hub{}},
		publicURL: strings.TrimSuffix(os.Getenv("COWORK_URL"), "/"),
		setupCode: os.Getenv("SETUP_CODE"),
		devOrigin: os.Getenv("DEV_WEB_ORIGIN"),
	}
	defer s.hubs.close()
	if err := s.hubs.startNotifications(s.publicURL); err != nil {
		return err
	}
	defer s.hubs.notifications.stop()

	server := httpServer(addr, s.handler(web))
	stop, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	slog.Info("3CS Cowork is running", "open", "http://"+addr, "data", data)
	select {
	case err := <-failed:
		return err
	case <-stop.Done():
	}
	finish, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(finish); err != nil && !errors.Is(err, context.DeadlineExceeded) {
		return err
	}
	return nil
}

func httpServer(addr string, handler http.Handler) *http.Server {
	// Allow slow uploads. net/http clears these deadlines when the WebSocket takes over the connection.
	return &http.Server{
		Addr: addr, Handler: handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       10 * time.Minute,
		IdleTimeout:       time.Minute,
	}
}

func env(name, otherwise string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return otherwise
}

// loadEnv reads NAME=value lines. Variables that are already set win.
func loadEnv(file string) error {
	f, err := os.Open(file)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	lines := bufio.NewScanner(f)
	for lines.Scan() {
		name, value, ok := strings.Cut(strings.TrimSpace(lines.Text()), "=")
		name = strings.TrimSpace(name)
		if _, set := os.LookupEnv(name); !ok || set || strings.HasPrefix(name, "#") {
			continue
		}
		os.Setenv(name, strings.Trim(strings.TrimSpace(value), `"'`))
	}
	return lines.Err()
}
