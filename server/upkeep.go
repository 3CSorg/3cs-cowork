package main

import (
	"path"
	"slices"
	"strings"
)

// Keeping docs true: a doc says which files it describes, and a push that touches them puts it in doubt.

const maxCovers = 50

// repoPath cleans the path of a file or folder, counted from the root of its repo.
func repoPath(raw string) (string, error) {
	name := strings.TrimRight(strings.ReplaceAll(strings.TrimSpace(raw), `\`, "/"), "/*")
	source, ok := fileSource("file:" + name)
	if newLine.MatchString(raw) || !ok || source.Ref == "." || strings.Contains(source.Ref, "*") {
		return "", fail("bad_path", 400, sprintf(
			`"%s" is not a file or folder of the repo. Write it from the root of the repo, such as server/hub.go or web.`, inline(clip(raw, 80))))
	}
	return source.Ref, nil
}

func (t *tx) setCovers(docID int64, paths []string) error {
	if len(paths) > maxCovers {
		return fail("too_long", 400, sprintf("A doc can cover up to %d paths. Use folders.", maxCovers))
	}
	t.exec("DELETE FROM doc_files WHERE doc_id = ?", docID)
	for _, raw := range paths {
		name, err := repoPath(raw)
		if err != nil {
			return err
		}
		t.exec("INSERT OR IGNORE INTO doc_files (doc_id, path) VALUES (?, ?)", docID, name)
	}
	t.exec("DELETE FROM doc_files AS c WHERE c.doc_id=? AND "+nestedCover, docID)
	return nil
}

// Older docs can still have both a folder and paths inside it.
const nestedCover = `EXISTS (SELECT 1 FROM doc_files parent WHERE parent.doc_id=c.doc_id
	AND substr(c.path,1,length(parent.path)+1)=parent.path||'/')`

// vouch records that someone made sure the doc is right, by writing it or by checking it.
func (t *tx) vouch(docID int64, by Member) {
	t.exec("INSERT OR REPLACE INTO doc_checks (doc_id, member_id, created_at) VALUES (?, ?, ?)", docID, by.ID, now())
}

func (t *tx) confirmDoc(me Member, id int64) (Doc, error) {
	if _, err := t.doc(id); err != nil {
		return Doc{}, err
	}
	t.vouch(id, me)
	return t.announceDoc(id)
}

// addUpkeep fills in what a doc covers, and which of those files changed since someone vouched for it.
func (t *tx) addUpkeep(d *DocSummary) {
	d.Covers = values[string](t, "SELECT path FROM doc_files WHERE doc_id = ? ORDER BY path", d.ID)
	d.Outdated = []Change{}
	if len(d.Covers) == 0 || d.Archived {
		return
	}
	type vouched struct{ by, at int64 }
	last, _ := first(t, func(scan scanner) (v vouched) {
		scan(&v.by, &v.at)
		return v
	}, `SELECT COALESCE(m.owner_id, c.member_id), c.created_at FROM doc_checks c
		LEFT JOIN members m ON m.id = c.member_id WHERE c.doc_id = ?`, d.ID)
	// '0' is the character after '/', so the range holds everything inside a folder.
	const touching = ` FROM (SELECT path FROM doc_files c WHERE c.doc_id=?1 AND NOT ` + nestedCover + ` LIMIT 50) c CROSS JOIN push_files f ON f.path = c.path OR (f.path > c.path || '/' AND f.path < c.path || '0')
		JOIN pushes p ON p.id = f.push_id JOIN sources s ON s.id = p.source_id WHERE p.created_at > ?2 `
	// People update the doc, then push the code it describes. That push is no reason to doubt it.
	expected, _ := first(t, func(scan scanner) (id int64) {
		var owner, at int64
		scan(&id, &owner, &at)
		if owner != last.by || at-last.at > day {
			return 0
		}
		return id
	}, "SELECT p.id, s.owner_id, p.created_at"+touching+"ORDER BY p.id LIMIT 1", d.ID, last.at)
	d.Outdated = list(t, func(scan scanner) Change {
		c := Change{Type: "file"}
		scan(&c.Label, &c.Ref, &c.At)
		return c
	}, "SELECT f.path, MAX(p.id), MAX(p.created_at)"+touching+
		"AND p.id <> ?3 GROUP BY f.path ORDER BY MAX(p.id) DESC, f.path LIMIT 5", d.ID, last.at, expected)
}

// ---------- for agents ----------

// Too common to tell which file a doc is talking about.
var commonNames = []string{"index", "main", "page", "layout", "route", "mod", "readme", "package", "types", "utils", "__init__"}

// affected finds the docs that describe a file, and says why each one is there.
func (t *tx) affected(files []string) (map[int64]string, error) {
	why := map[int64]string{}
	// Check every explicit cover, even when a large change exceeds the
	// incidental mention budget. Read each table just once.
	paths := map[string]string{}
	exact := map[string]bool{}
	mentions := []string{}
	for _, raw := range files {
		name, err := repoPath(raw)
		if err != nil {
			return nil, err
		}
		if exact[name] {
			continue
		}
		exact[name] = true
		for p := name; p != "." && p != "/"; p = path.Dir(p) {
			if paths[p] == "" {
				paths[p] = name
			}
		}
		short := path.Base(name)
		stem, _, isFile := strings.Cut(strings.ToLower(short), ".")
		if !isFile || slices.Contains(commonNames, stem) {
			short = name
		}
		if len(mentions) < 32 && !slices.Contains(mentions, short) {
			mentions = append(mentions, short)
		}
	}
	if len(mentions) == 0 {
		return why, nil
	}
	list(t, func(scan scanner) int64 {
		var id int64
		var cover string
		scan(&id, &cover)
		if name := paths[cover]; name != "" {
			why[id] = "covers " + name
		} else {
			for p := path.Dir(cover); p != "." && p != "/"; p = path.Dir(p) {
				if exact[p] {
					why[id] = "covers " + p
					break
				}
			}
		}
		return id
	}, "SELECT doc_id,path FROM doc_files")
	list(t, func(scan scanner) int64 {
		var id int64
		var body string
		scan(&id, &body)
		if why[id] == "" {
			for _, short := range mentions {
				if strings.Contains(body, short) {
					why[id] = "mentions " + short
					break
				}
			}
		}
		return id
	}, "SELECT id,body FROM docs WHERE NOT archived")
	return why, nil
}

func (b *toolbox) upkeep() {
	type updateInput struct {
		Files []string `json:"files" jsonschema:"Every file you changed, added or removed, from the root of the repo"`
	}
	add(b, "docs_to_update", "Find docs to update", "Lists the docs that describe the files you changed. Call it by default before finishing any task that changed code, without being asked, then bring those docs up to date.",
		reads, limits{"files": maxItems(500)}, func(c *session, in updateInput) (string, error) {
			why, err := c.affected(in.Files)
			if err != nil {
				return "", err
			}
			lines, others := []string{}, []string{}
			for _, d := range c.docs("", false, nil) {
				if reason := why[d.ID]; reason != "" {
					lines = append(lines, c.docLine(d)+". It "+reason)
				} else if len(d.Outdated) > 0 {
					others = append(others, docTitle(d))
				}
			}
			out := "No doc is linked to these files. Search list_docs for the feature you changed. If a doc describes it, update it and set its covers, so it is found next time. If none does, suggest one to your user."
			if len(lines) > 0 {
				out = strings.Join(lines, "\n") + "\n\nRead each one. Fix what your change made wrong with edit_doc, or use confirm_doc if it is all still right. If one only mentions a file it describes, set its covers."
			}
			if len(others) > 0 {
				out += "\n\nPossibly out of date for other reasons, so only tell your user: " + strings.Join(others, ", ")
			}
			return out, nil
		})

	type confirmInput struct {
		DocID   int64 `json:"doc_id"`
		Version int64 `json:"version" jsonschema:"The version you read"`
	}
	add(b, "confirm_doc", "Confirm a doc is right", "Says a doc is still right after a code change, which removes its out of date mark. Only after reading it and comparing it with the code.",
		writes, nil, func(c *session, in confirmInput) (string, error) {
			if _, err := c.docAt(in.DocID, in.Version); err != nil {
				return "", err
			}
			doc, err := c.confirmDoc(c.agent, in.DocID)
			return sprintf("Confirmed doc:%d, version %d.", doc.ID, doc.Rev), err
		})
}

// docLine sums up a doc, with a warning when it may be out of date.
func (c *session) docLine(d DocSummary) string {
	line := sprintf("- %s, version %d, %s, by %s", docTitle(d), d.Rev, date(d.UpdatedAt), c.who(d.UpdatedBy))
	if len(d.Outdated) > 0 {
		line += ". Possibly out of date: " + describeChanges(d.Outdated)
	}
	return line
}

func describeChanges(changes []Change) string {
	reasons := []string{}
	for _, change := range changes {
		switch change.Type {
		case "doc":
			reasons = append(reasons, sprintf(`doc:%s "%s" was edited`, change.Ref, change.Label))
		case "file":
			reasons = append(reasons, sprintf("%s changed in push:%s", change.Label, change.Ref))
		case "question":
			reasons = append(reasons, "the question was edited")
		case "message":
			reasons = append(reasons, sprintf("message:%s is no longer true", change.Ref))
		}
	}
	return inline(strings.Join(reasons, ", "))
}
