package main

import (
	"database/sql"
	"log/slog"
	"os"
	"path/filepath"
)

// importCloudflare copies projects from the local Cloudflare server this app used before. It only
// reads them, and skips projects that are already here.
func importCloudflare(from, to string) error {
	files, err := filepath.Glob(filepath.Join(from, "*.sqlite"))
	if err != nil {
		return err
	}
	for _, file := range files {
		if filepath.Base(file) == "metadata.sqlite" {
			continue
		}
		if err := importProject(file, to); err != nil {
			return err
		}
	}
	return nil
}

func importProject(file, to string) error {
	path, err := filepath.Abs(file)
	if err != nil {
		return err
	}
	old, err := sql.Open("sqlite", "file:///"+filepath.ToSlash(path)+"?mode=ro")
	if err != nil {
		return err
	}
	defer old.Close()
	var id string
	if err := old.QueryRow("SELECT name FROM __miniflare_do_name").Scan(&id); err != nil || !spacePattern.MatchString(id) {
		slog.Warn("skipped an old database that is not a project", "file", file, "error", err)
		return nil
	}
	target := filepath.Join(to, id+".db")
	if _, err := os.Stat(target); err == nil {
		return nil
	}
	partial := target + ".partial"
	os.Remove(partial) // Left by an import that was cut short.
	if _, err := old.Exec("VACUUM INTO ?", partial); err != nil {
		return err
	}
	slog.Info("imported a project from the old server", "project", id)
	return os.Rename(partial, target)
}
