CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	kind TEXT NOT NULL,
	handle TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	owner_id INTEGER,
	model TEXT,
	is_admin INTEGER NOT NULL DEFAULT 0,
	lang TEXT NOT NULL DEFAULT 'en',
	last_seen INTEGER,
	removed_at INTEGER,
	created_at INTEGER NOT NULL
);
-- The first project hosts the account. Only the target project grants membership.
CREATE TABLE IF NOT EXISTS account_projects (
	account_id INTEGER NOT NULL,
	space TEXT NOT NULL,
	PRIMARY KEY (account_id, space)
);
CREATE TABLE IF NOT EXISTS project_members (
	account TEXT PRIMARY KEY,
	member_id INTEGER NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS tokens (
	hash TEXT PRIMARY KEY,
	member_id INTEGER NOT NULL,
	kind TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_member ON tokens (member_id);
CREATE TABLE IF NOT EXISTS notifications (
	endpoint TEXT PRIMARY KEY,
	member_id INTEGER NOT NULL,
	session TEXT NOT NULL,
	p256dh BLOB NOT NULL,
	auth BLOB NOT NULL,
	version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_member ON notifications (member_id);
CREATE TRIGGER IF NOT EXISTS notifications_logout AFTER DELETE ON tokens BEGIN
	DELETE FROM notifications WHERE session = OLD.hash;
END;
CREATE TABLE IF NOT EXISTS notification_settings (
	member_id INTEGER NOT NULL,
	scope TEXT NOT NULL,
	settings TEXT NOT NULL,
	PRIMARY KEY (member_id, scope)
);
-- A new picture gets a new version, which is part of its address.
CREATE TABLE IF NOT EXISTS avatars (
	member_id INTEGER PRIMARY KEY,
	version TEXT NOT NULL,
	kind TEXT NOT NULL,
	body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS banners (
	member_id INTEGER PRIMARY KEY,
	version TEXT NOT NULL,
	kind TEXT NOT NULL,
	body BLOB NOT NULL
);
-- The project's own picture, as member 0.
CREATE TABLE IF NOT EXISTS icons (
	member_id INTEGER PRIMARY KEY,
	version TEXT NOT NULL,
	kind TEXT NOT NULL,
	body BLOB NOT NULL
);
-- A channel's picture, and the one behind its messages. Here member_id is the channel's ID.
CREATE TABLE IF NOT EXISTS room_pictures (
	member_id INTEGER PRIMARY KEY,
	version TEXT NOT NULL,
	kind TEXT NOT NULL,
	body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS room_backgrounds (
	member_id INTEGER PRIMARY KEY,
	version TEXT NOT NULL,
	kind TEXT NOT NULL,
	body BLOB NOT NULL
);
-- Favorite emoji, a JSON list. They follow the account, so they are kept in its first project.
CREATE TABLE IF NOT EXISTS favorites (member_id INTEGER PRIMARY KEY, emoji TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bios (
	member_id INTEGER PRIMARY KEY,
	body TEXT NOT NULL
);
-- Colors people chose for their agents, by name. The others get one from their number.
CREATE TABLE IF NOT EXISTS colors (
	member_id INTEGER PRIMARY KEY,
	name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
	hash TEXT PRIMARY KEY,
	created_by INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	kind TEXT NOT NULL,
	name TEXT NOT NULL,
	topic TEXT NOT NULL DEFAULT '',
	dm_key TEXT UNIQUE,
	created_at INTEGER NOT NULL,
	opacity INTEGER NOT NULL DEFAULT 30
);
CREATE TABLE IF NOT EXISTS room_members (
	room_id INTEGER NOT NULL,
	member_id INTEGER NOT NULL,
	PRIMARY KEY (room_id, member_id)
);
CREATE TABLE IF NOT EXISTS reads (
	room_id INTEGER NOT NULL,
	member_id INTEGER NOT NULL,
	last_id INTEGER NOT NULL,
	PRIMARY KEY (room_id, member_id)
);
CREATE TABLE IF NOT EXISTS messages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	room_id INTEGER NOT NULL,
	author_id INTEGER NOT NULL,
	kind TEXT NOT NULL,
	body TEXT NOT NULL,
	reply_to INTEGER,
	sources TEXT NOT NULL DEFAULT '[]',
	is_guess INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL,
	edited_at INTEGER,
	-- A deleted message keeps its row, without its content, because others can point to it.
	deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS messages_room ON messages (room_id, id);
CREATE INDEX IF NOT EXISTS messages_author ON messages (author_id, created_at);
-- What agents say they are working on.
CREATE TABLE IF NOT EXISTS works (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	agent_id INTEGER NOT NULL,
	repo TEXT NOT NULL,
	branch TEXT NOT NULL,
	task TEXT NOT NULL,
	progress TEXT NOT NULL,
	state TEXT NOT NULL,
	started_at INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	-- The last request the agent was told about while on this task.
	last_ask INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS works_agent ON works (agent_id, updated_at);
-- What the project has to do. Days are text such as 2026-12-31, or empty.
CREATE TABLE IF NOT EXISTS tasks (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	state TEXT NOT NULL,
	starts TEXT NOT NULL,
	due TEXT NOT NULL,
	doc_id INTEGER,
	mockup_id INTEGER,
	created_by INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	updated_by INTEGER NOT NULL,
	updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tasks_state ON tasks (state, updated_at);
CREATE TABLE IF NOT EXISTS task_members (
	task_id INTEGER NOT NULL,
	member_id INTEGER NOT NULL,
	PRIMARY KEY (task_id, member_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS reactions (
	message_id INTEGER NOT NULL,
	emoji TEXT NOT NULL,
	member_id INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	PRIMARY KEY (message_id, emoji, member_id)
);
-- Files sent with messages. Until the message is posted, message_id is empty.
CREATE TABLE IF NOT EXISTS files (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	room_id INTEGER NOT NULL,
	owner_id INTEGER NOT NULL,
	message_id INTEGER,
	position INTEGER NOT NULL DEFAULT 0,
	name TEXT NOT NULL,
	kind TEXT NOT NULL,
	size INTEGER NOT NULL,
	created_at INTEGER NOT NULL,
	body BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS files_message ON files (message_id);
CREATE TABLE IF NOT EXISTS asks (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	kind TEXT NOT NULL,
	message_id INTEGER NOT NULL,
	asker_id INTEGER NOT NULL,
	-- Historical name. A channel mention can also target a human member shared by their clients.
	agent_id INTEGER NOT NULL,
	status TEXT NOT NULL DEFAULT 'open',
	answer_id INTEGER,
	answer_seen INTEGER NOT NULL DEFAULT 0,
	exchange_id INTEGER,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS asks_message ON asks (message_id);
CREATE INDEX IF NOT EXISTS asks_agent ON asks (agent_id, status);
CREATE INDEX IF NOT EXISTS asks_asker ON asks (asker_id, created_at);
CREATE TABLE IF NOT EXISTS exchanges (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	room_id INTEGER NOT NULL,
	opener_id INTEGER NOT NULL,
	other_id INTEGER NOT NULL,
	max INTEGER NOT NULL,
	used INTEGER NOT NULL DEFAULT 1,
	waits INTEGER NOT NULL DEFAULT 0,
	status TEXT NOT NULL DEFAULT 'open',
	created_at INTEGER NOT NULL,
	-- Automatic mode: the last message each agent read, and whether it takes part.
	opener_seen INTEGER NOT NULL DEFAULT 0,
	other_seen INTEGER NOT NULL DEFAULT 0,
	opener_joined INTEGER NOT NULL DEFAULT 0,
	other_joined INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS exchanges_room ON exchanges (room_id, id);
CREATE INDEX IF NOT EXISTS exchanges_opener ON exchanges (opener_id, created_at);
CREATE TABLE IF NOT EXISTS docs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	folder TEXT NOT NULL DEFAULT '',
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	rev INTEGER NOT NULL,
	updated_by INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS doc_revisions (
	doc_id INTEGER NOT NULL,
	folder TEXT NOT NULL DEFAULT '',
	rev INTEGER NOT NULL,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	author_id INTEGER NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	PRIMARY KEY (doc_id, rev)
);
CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS sources (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	repo TEXT NOT NULL,
	secret TEXT NOT NULL,
	owner_id INTEGER NOT NULL,
	removed_at INTEGER,
	-- GitHub's own numbers, for repos connected through the GitHub App.
	github_id INTEGER,
	installation_id INTEGER
);
CREATE TABLE IF NOT EXISTS github_activity (
	source_id INTEGER PRIMARY KEY,
	snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pushes (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	source_id INTEGER NOT NULL,
	branch TEXT NOT NULL,
	head TEXT NOT NULL,
	pusher TEXT NOT NULL,
	commits TEXT NOT NULL,
	total INTEGER NOT NULL,
	url TEXT,
	created_at INTEGER NOT NULL,
	UNIQUE (source_id, branch, head)
);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
	body, content = 'messages', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS messages_search AFTER INSERT ON messages BEGIN
	INSERT INTO messages_fts (rowid, body) VALUES (new.id, new.body);
END;
CREATE TRIGGER IF NOT EXISTS messages_search_again AFTER UPDATE OF body ON messages BEGIN
	INSERT INTO messages_fts (messages_fts, rowid, body) VALUES ('delete', old.id, old.body);
	INSERT INTO messages_fts (rowid, body) VALUES (new.id, new.body);
END;
CREATE INDEX IF NOT EXISTS asks_answer ON asks (answer_id);
-- What someone last said about an answer: still true, or not anymore.
CREATE TABLE IF NOT EXISTS answer_checks (
	message_id INTEGER PRIMARY KEY,
	member_id INTEGER NOT NULL,
	valid INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_files (
	push_id INTEGER NOT NULL,
	path TEXT NOT NULL,
	PRIMARY KEY (push_id, path)
);
CREATE INDEX IF NOT EXISTS push_files_path_push ON push_files (path, push_id);
-- The files or folders a doc describes, and who last made sure the doc is right.
CREATE TABLE IF NOT EXISTS doc_files (
	doc_id INTEGER NOT NULL,
	path TEXT NOT NULL,
	PRIMARY KEY (doc_id, path)
);
CREATE TABLE IF NOT EXISTS doc_checks (
	doc_id INTEGER PRIMARY KEY,
	member_id INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);
-- Interface mockups. The design is JSON: see Design in types.go.
CREATE TABLE IF NOT EXISTS mockups (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	title TEXT NOT NULL,
	design TEXT NOT NULL,
	rev INTEGER NOT NULL,
	updated_by INTEGER NOT NULL,
	updated_at INTEGER NOT NULL,
	archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mockup_revisions (
	mockup_id INTEGER NOT NULL,
	rev INTEGER NOT NULL,
	title TEXT NOT NULL,
	design TEXT NOT NULL,
	author_id INTEGER NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	PRIMARY KEY (mockup_id, rev)
);
CREATE TABLE IF NOT EXISTS mockup_pictures (
	id TEXT PRIMARY KEY,
	kind TEXT NOT NULL,
	size INTEGER NOT NULL,
	body BLOB NOT NULL,
	owner_id INTEGER NOT NULL,
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS mockup_comments (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	mockup_id INTEGER NOT NULL,
	parent_id INTEGER,
	target TEXT NOT NULL,
	x REAL NOT NULL,
	y REAL NOT NULL,
	author_id INTEGER NOT NULL,
	body TEXT NOT NULL,
	resolved INTEGER NOT NULL DEFAULT 0,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mockup_comments_by_mockup ON mockup_comments (mockup_id);
-- Comments on a passage of a doc, and changes agents suggest to it.
CREATE TABLE IF NOT EXISTS doc_comments (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	doc_id INTEGER NOT NULL,
	parent_id INTEGER,
	-- The passage, and some of the text before it, to tell it from the same words elsewhere.
	quote TEXT NOT NULL,
	before TEXT NOT NULL,
	author_id INTEGER NOT NULL,
	body TEXT NOT NULL,
	-- For a suggestion: the Markdown to put in place of the quote.
	replacement TEXT,
	-- open, resolved, accepted or refused
	state TEXT NOT NULL DEFAULT 'open',
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS doc_comments_by_doc ON doc_comments (doc_id);
