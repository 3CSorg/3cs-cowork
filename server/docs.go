package main

import (
	"regexp"
	"strings"
)

const selectDocs = "SELECT d.id, d.folder, d.title, d.rev, d.updated_by, d.updated_at, d.archived"

func (d *DocSummary) fields() []any {
	return []any{&d.ID, &d.Folder, &d.Title, &d.Rev, &d.UpdatedBy, &d.UpdatedAt, &d.Archived}
}

var word = regexp.MustCompile(`[\p{L}\p{N}]+`)

// searchQuery matches every word, as a prefix. It is empty when there is nothing to look for.
func searchQuery(query string) string {
	words := word.FindAllString(clip(query, 1024), 32)
	for i, w := range words {
		words[i] = `"` + w + `"*`
	}
	return strings.Join(words, " ")
}

// docs lists docs, newest first, or searches them. A nil folder means all of them.
func (t *tx) docs(query string, archived bool, folder *string) []DocSummary {
	read := func(scan scanner) (d DocSummary) {
		scan(d.fields()...)
		return d
	}
	complete := func(docs []DocSummary) []DocSummary {
		for i := range docs {
			t.addUpkeep(&docs[i])
		}
		return docs
	}
	const filter = "WHERE d.archived = ?1 AND (?2 IS NULL OR d.folder = ?2) "
	if strings.TrimSpace(query) == "" {
		return complete(list(t, read, selectDocs+" FROM docs d "+filter+"ORDER BY d.updated_at DESC, d.id DESC", archived, folder))
	}
	match := searchQuery(query)
	if match == "" {
		return []DocSummary{}
	}
	return complete(list(t, read, selectDocs+" FROM docs d JOIN docs_fts ON d.id = docs_fts.rowid "+filter+
		"AND docs_fts MATCH ?3 ORDER BY rank LIMIT 30", archived, folder, match))
}

func (t *tx) doc(id int64) (Doc, error) {
	doc, ok := first(t, func(scan scanner) (d Doc) {
		scan(append(d.fields(), &d.Body)...)
		return d
	}, selectDocs+", d.body FROM docs d WHERE d.id = ?", id)
	if !ok {
		return doc, fail("not_found", 404, sprintf("There is no doc %d.", id))
	}
	t.addUpkeep(&doc.DocSummary)
	return doc, nil
}

// docAt returns the doc, provided nobody saved a newer version than the one the caller has read.
func (t *tx) docAt(id, rev int64) (Doc, error) {
	doc, err := t.doc(id)
	if err == nil && doc.Rev != rev {
		err = fail("doc_conflict", 409, sprintf(
			"Doc %d is now at version %d, not %d. Read it again, then redo your edit.", id, doc.Rev, rev))
	}
	return doc, err
}

func (t *tx) checkDocTitle(title, folder string, except int64) error {
	id, found := value[int64](t, "SELECT id FROM docs WHERE folder = ? AND title = ? COLLATE NOCASE AND id <> ? LIMIT 1",
		folder, title, except)
	if found {
		return fail("doc_exists", 409, sprintf(
			"This folder already has doc:%d with this title. Read it before editing.", id))
	}
	return nil
}

type docEdit struct {
	title, body, note string
	// nil keeps what the doc has.
	folder *string
	covers *[]string
	// Someone is typing, and the editor saves as they go.
	live bool
	// Where comments are now, as the text they are on can change.
	anchors []docAnchor
}

func (t *tx) createDoc(author Member, doc docEdit) (Doc, error) {
	folder := ""
	if doc.folder != nil {
		folder = *doc.folder
	}
	if err := t.checkDocTitle(doc.title, folder, 0); err != nil {
		return Doc{}, err
	}
	id := t.insert("INSERT INTO docs (title, body, folder, rev, updated_by, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
		doc.title, doc.body, folder, author.ID, now())
	t.exec("INSERT INTO docs_fts (rowid, title, body) VALUES (?, ?, ?)", id, doc.title, doc.body)
	t.vouch(id, author)
	if doc.covers != nil {
		if err := t.setCovers(id, *doc.covers); err != nil {
			return Doc{}, err
		}
	}
	return t.saved(id, author, docEdit{})
}

// saveDoc saves a new version. It refuses if someone else saved since baseRev, so no edit is lost.
func (t *tx) saveDoc(author Member, id, baseRev int64, next docEdit) (Doc, error) {
	doc, err := t.docAt(id, baseRev)
	if err != nil {
		return doc, err
	}
	if next.covers != nil {
		if err := t.setCovers(id, *next.covers); err != nil {
			return doc, err
		}
	}
	t.moveAnchors(id, next.anchors)
	folder := doc.Folder
	if next.folder != nil {
		folder = *next.folder
	}
	moved := doc.Title != next.title || doc.Folder != folder
	if moved {
		if err := t.checkDocTitle(next.title, folder, id); err != nil {
			return doc, err
		}
	} else if doc.Body == next.body {
		if next.covers != nil {
			return t.announceDoc(id)
		}
		return doc, nil
	}
	if doc.Body != next.body {
		t.vouch(id, author)
	}
	t.exec("UPDATE docs SET title = ?, body = ?, folder = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE id = ?",
		next.title, next.body, folder, author.ID, now(), id)
	t.exec("UPDATE docs_fts SET title = ?, body = ? WHERE rowid = ?", next.title, next.body, id)
	return t.saved(id, author, next)
}

// saved records the current version in the history and tells everyone. What one person types within some time
// is one version, unless an answer relied on the doc meanwhile: it has to know that the doc changed since.
func (t *tx) saved(id int64, author Member, edit docEdit) (Doc, error) {
	if edit.live && edit.note == "" && t.exec(`UPDATE doc_revisions SET (rev, title, body, folder) =
			(SELECT rev, title, body, folder FROM docs WHERE id = ?1)
		WHERE doc_id = ?1 AND rev = (SELECT rev - 1 FROM docs WHERE id = ?1) AND author_id = ?2 AND note = ''
			AND created_at > ?3 AND NOT EXISTS (SELECT 1 FROM messages m, json_each(m.sources) s
				WHERE m.kind = 'answer' AND (m.created_at >= doc_revisions.created_at OR EXISTS
					(SELECT 1 FROM answer_checks WHERE message_id = m.id AND created_at >= doc_revisions.created_at))
				AND json_extract(s.value, '$.type') = 'doc' AND json_extract(s.value, '$.ref') = ?4)`,
		id, author.ID, now()-sameSitting, sprintf("%d", id)) > 0 {
		return t.announceDoc(id)
	}
	t.exec(`INSERT INTO doc_revisions (doc_id, rev, title, body, folder, author_id, note, created_at)
		SELECT id, rev, title, body, folder, ?, ?, updated_at FROM docs WHERE id = ?`, author.ID, edit.note, id)
	// SQLite can count bytes from the record header without loading the text. An error rolls back the edit too.
	full, _ := value[bool](t, "SELECT count(*) > 50000 OR sum(octet_length(body)) > ? FROM doc_revisions", int64(2)<<30)
	if full {
		return Doc{}, fail("doc_limit", 413, "This project's doc history is full (2 GiB or 50,000 versions).")
	}
	return t.announceDoc(id)
}

func (t *tx) announceDoc(id int64) (Doc, error) {
	doc, err := t.doc(id)
	if err == nil {
		t.broadcast(event{"type": "doc", "doc": doc.DocSummary})
	}
	return doc, err
}

func (t *tx) docHistory(id int64) ([]DocRevision, error) {
	if _, err := t.doc(id); err != nil {
		return nil, err
	}
	return list(t, func(scan scanner) (r DocRevision) {
		scan(&r.Rev, &r.Title, &r.AuthorID, &r.Note, &r.CreatedAt)
		return r
	}, `SELECT rev, title, author_id, note, created_at FROM doc_revisions
		WHERE doc_id = ? ORDER BY rev DESC LIMIT 100`, id), nil
}

func (t *tx) docRevision(id, rev int64) (DocText, error) {
	revision, ok := first(t, func(scan scanner) (r DocText) {
		scan(&r.Title, &r.Body, &r.Folder)
		return r
	}, "SELECT title, body, folder FROM doc_revisions WHERE doc_id = ? AND rev = ?", id, rev)
	if !ok {
		return revision, fail("not_found", 404)
	}
	return revision, nil
}

func (t *tx) archiveDoc(id int64, archived bool) (Doc, error) {
	t.exec("UPDATE docs SET archived = ? WHERE id = ?", archived, id)
	return t.announceDoc(id)
}

func (t *tx) folders() []string {
	return values[string](t, "SELECT DISTINCT folder FROM docs WHERE folder <> '' ORDER BY folder COLLATE NOCASE")
}

// markdown keeps the text exactly as written, spaces and line endings included.
func markdown(v any) (string, error) {
	if v == nil {
		return "", nil
	}
	body, ok := v.(string)
	if !ok {
		return "", fail("bad_request", 400)
	}
	if length(body) > maxDoc {
		return "", fail("too_long", 400, "The doc would be too long.")
	}
	return body, nil
}
