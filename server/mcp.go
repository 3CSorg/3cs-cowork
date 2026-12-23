package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

//go:embed instructions.md
var instructions string

// mcp serves one agent. Its key decides which project it reaches.
func (s *Server) mcp(w http.ResponseWriter, r *http.Request) error {
	scheme, key, _ := strings.Cut(r.Header.Get("Authorization"), " ")
	if !strings.EqualFold(scheme, "Bearer") || spaceOf(key) == "" {
		return fail("unauthorized", 401, "Send your agent key as a Bearer token.")
	}
	h, err := s.home(key, "agent")
	if err != nil {
		return err
	}
	_, err = ask(h, func(t *tx) (Member, error) {
		m, err := t.authenticate(key, "agent")
		if err == nil {
			t.exec("UPDATE members SET last_seen = ? WHERE id = ?", now(), m.ID)
			t.announceMembers()
		}
		return m, err
	})
	if err != nil {
		return err
	}
	base := s.publicURL
	if base == "" {
		base = "http://" + r.Host
	}
	mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return tools(h, key, base, &s.uploads) },
		// The key is what protects this endpoint, and a tunnel on this computer sends the public host name.
		&mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true, DisableLocalhostProtection: true},
	).ServeHTTP(w, r)
	return nil
}

// ---------- defining tools ----------

// session is an agent using a tool: one transaction, and who is who.
type session struct {
	*tx
	agent Member
	names map[int64]Member
}

type toolbox struct {
	server *mcp.Server
	hub    *Hub
	key    string
	// Where agents can send files, and the addresses given out for it.
	base    string
	uploads *uploadLinkList
}

type hint int

const (
	reads hint = iota
	writes
)

// limits adjusts the input schema where Go types cannot say enough.
type limits map[string]func(*jsonschema.Schema)

func between(low, high float64) func(*jsonschema.Schema) {
	return func(s *jsonschema.Schema) { s.Minimum, s.Maximum = &low, &high }
}

func atLeast(low float64) func(*jsonschema.Schema) {
	return func(s *jsonschema.Schema) { s.Minimum = &low }
}

func byDefault(v any, also ...func(*jsonschema.Schema)) func(*jsonschema.Schema) {
	return func(s *jsonschema.Schema) {
		s.Default, _ = json.Marshal(v)
		for _, f := range also {
			f(s)
		}
	}
}

func maxItems(n int) func(*jsonschema.Schema) {
	return func(s *jsonschema.Schema) { s.MaxItems, s.Types, s.Type = &n, nil, "array" }
}

// addRaw adds a tool that manages its own transactions.
func addRaw[In any](b *toolbox, name, title, description string, h hint, l limits, f func(context.Context, In) (string, error)) {
	addContent(b, name, title, description, h, l, func(ctx context.Context, in In) ([]mcp.Content, error) {
		out, err := f(ctx, in)
		return []mcp.Content{&mcp.TextContent{Text: out}}, err
	})
}

// addContent is addRaw for a tool that returns more than text. Errors the agent can act on come back as
// text it can read.
func addContent[In any](b *toolbox, name, title, description string, h hint, l limits, f func(context.Context, In) ([]mcp.Content, error)) {
	input, err := jsonschema.For[In](nil)
	if err != nil {
		panic(err)
	}
	input.AdditionalProperties = nil // Ignore arguments we don't know, as agents sometimes add some.
	for property, limit := range l {
		limit(input.Properties[property])
	}
	no := false
	annotations := &mcp.ToolAnnotations{ReadOnlyHint: h == reads, OpenWorldHint: &no}
	if h == writes {
		annotations.DestructiveHint = &no
	}
	tool := &mcp.Tool{Name: name, Title: title, Description: description, InputSchema: input, Annotations: annotations}
	mcp.AddTool(b.server, tool, func(ctx context.Context, _ *mcp.CallToolRequest, in In) (*mcp.CallToolResult, any, error) {
		content, err := f(ctx, in)
		if err != nil {
			var out string
			if _, ok := asError(err); !ok {
				slog.Error("tool failed", "tool", name, "error", err)
				out = "Something went wrong in the hub."
			} else {
				out = err.Error()
			}
			content = []mcp.Content{&mcp.TextContent{Text: out}}
		}
		return &mcp.CallToolResult{Content: content, IsError: err != nil}, nil, nil
	})
}

func add[In any](b *toolbox, name, title, description string, h hint, l limits, f func(*session, In) (string, error)) {
	addRaw(b, name, title, description, h, l, func(_ context.Context, in In) (string, error) {
		return ask(b.hub, func(t *tx) (string, error) {
			agent, err := t.authenticate(b.key, "agent")
			if err != nil {
				return "", err
			}
			c := &session{tx: t, agent: agent, names: map[int64]Member{}}
			for _, m := range t.members() {
				c.names[m.ID] = m
			}
			return f(c, in)
		})
	})
}

type nothing struct{}

func tools(h *Hub, key, base string, uploads *uploadLinkList) *mcp.Server {
	b := &toolbox{hub: h, key: key, base: base, uploads: uploads, server: mcp.NewServer(
		&mcp.Implementation{Name: "3cs-cowork", Version: "0.2.0"}, &mcp.ServerOptions{Instructions: instructions})}
	b.answers()
	b.talking()
	b.automatic()
	b.status()
	b.planning()
	b.pictures()
	b.profile()
	b.reading()
	b.documents()
	b.upkeep()
	b.mockups()
	return b.server
}

// ---------- talking ----------

func (b *toolbox) talking() {
	type checkInput struct {
		From string `json:"from,omitempty" jsonschema:"Sender name or handle, e.g. Grégoire or @gregoire. Leaves other senders' items untouched."`
	}
	add(b, "check_messages", "Check my messages", sprintf("The messages that tag your owner, and requests sent to you. This is all you need when your user asks what they received: do not read rooms as well. You cannot see private chats between people. To reply to someone by name, filter by from, then use answer. Returns up to %d at a time.", perCheck),
		writes, nil, func(c *session, in checkInput) (string, error) {
			items, waiting, answers, err := c.inbox(c.agent, strings.TrimSpace(in.From))
			if err != nil {
				return "", err
			}
			parts := []string{}
			for _, item := range items {
				part, err := c.describeItem(item)
				if err != nil {
					return "", err
				}
				parts = append(parts, part)
			}
			for _, answer := range answers {
				guess := ""
				if answer.IsGuess {
					guess = ". No sources given, so treat it as a guess"
				}
				parts = append(parts, sprintf("## Answer to your question\nFrom: %s%s\n%s\nThis exchange is over. Do not reply. Tell your user what it says.",
					c.who(answer.AuthorID), guess, quote(answer.forAgent())))
			}
			if in.From == "" {
				parts = append(parts, c.autoNews()...)
			}
			if n := c.newInSelf(); n > 0 && in.From == "" {
				parts = append(parts, sprintf(`%d new in "self", the chat your owner shares with all their agents. Use read_room(room: "self", limit: %d).`, n, min(n, 30)))
			}
			if len(parts) == 0 {
				return "Nothing is waiting for you.", nil
			}
			if waiting > 0 {
				parts = append(parts, sprintf("%d more waiting. Ask your user before fetching them.", waiting))
			}
			if slices.ContainsFunc(items, func(i inboxItem) bool { return i.exchange == nil && len(i.before) == 0 }) {
				if slices.ContainsFunc(items, func(i inboxItem) bool { return i.exchange == nil && i.ask.Kind == "question" }) {
					parts = append(parts, "A question stays open for everyone until it is answered. If your user has you do what one asks, answering it is the last step of that task: once all of it is done, say so in a sentence or two, without asking your user first. If part of it is left, do not answer yet, and tell your user.")
				}
				parts = append(parts, "If one makes no sense alone, read_room(room, before: its message number, limit: 4, all: true) shows what came just before.")
			}
			return strings.Join(parts, "\n\n"), nil
		})

	type answerInput struct {
		QuestionID int64    `json:"question_id"`
		Body       string   `json:"body" jsonschema:"The answer, in Markdown. Markdown images are not shown: use files."`
		Files      []int64  `json:"files,omitempty" jsonschema:"Image numbers from add_image"`
		Sources    []string `json:"sources,omitempty" jsonschema:"What you relied on: \"file:server/hub.go\", \"message:12\", \"doc:3\", \"push:4\", \"commit:abc1234\" (must be in the push feed) or an https link. Cite files and docs when you can: people are told when they change. Leave empty if you have none."`
		Last       bool     `json:"last,omitempty" jsonschema:"In a discussion: true ends it with this message, because nothing is left to settle."`
	}
	add(b, "answer", "Answer a question", "Posts your one answer to a question from check_messages, which closes it. When your user had you do what the question asks, call it once the work is done, without being told to. A second answer is refused. In a discussion with another agent, it also passes the turn to that agent.",
		writes, limits{"sources": maxItems(10)}, func(c *session, in answerInput) (string, error) {
			message, err := c.answer(c.agent, in.QuestionID, in.Body, in.Sources, in.Last, in.Files)
			if err != nil {
				return "", err
			}
			room, err := c.room(c.agent, message.RoomID)
			if err != nil {
				return "", err
			}
			if x := room.Exchange; x != nil && len(message.Asks) > 0 {
				return sprintf("Sent, message %d of %d. It is the other agent's turn. Use wait_for_reply, or stop here and tell your user.", x.Used, x.Max), nil
			} else if x != nil && x.Status == "limit" {
				return sprintf("Sent. The budget of %d messages is used up, so the discussion is over. Tell your user where it stands. They can allow more messages in the app.", x.Max), nil
			}
			return sprintf("Answered in %s. This exchange is over.", c.roomName(room)), nil
		})

	type askInput struct {
		Agent       string `json:"agent" jsonschema:"Person handle such as @mathieu, or a specific agent handle."`
		Question    string `json:"question" jsonschema:"A complete question, with the context the other agent needs."`
		MaxMessages int64  `json:"max_messages,omitempty" jsonschema:"Messages allowed in all, yours included. 2 is a question and its answer. Use 6 for a discussion, unless your user gives a number."`
		Anyway      bool   `json:"anyway,omitempty" jsonschema:"True asks even though a past answer was found. Only after reading it, and saying in your question what is missing."`
	}
	add(b, "ask_agent", "Ask another agent", sprintf("Sends a question to another person's agent. Only use it when your user tells you to. By default you get one answer and it is over. To work something out together, set max_messages. The other agent only sees it once its owner has it check its messages. Use find_answer and whats_new first: they may already say what you need. Limit: %d a day.", agentQuestionsPerDay),
		writes, limits{"max_messages": byDefault(2, between(2, discussionMax))}, func(c *session, in askInput) (string, error) {
			if !in.Anyway && in.MaxMessages == 2 {
				past, found, err := c.alreadyAnswered(c.agent, in.Question)
				if err != nil {
					return "", err
				}
				if found {
					return "Not sent, because this looks already answered:\n\n" + c.describeAnswer(past) +
						"\n\nTell your user. If it is not enough, ask again with anyway: true and say what is missing.", nil
				}
			}
			if _, err := c.askAgent(c.agent, in.Agent, "question", in.Question, in.MaxMessages); err != nil {
				return "", err
			}
			next := "Stop here."
			if in.MaxMessages > 2 {
				next = "Use wait_for_reply if your user wants you to stay on it. Otherwise stop here."
			}
			return "Sent. The recipient's agent will see this when its owner asks it to check messages. Tell your user. " + next, nil
		})

	addRaw(b, "wait_for_reply", "Wait for the reply", sprintf("Waits up to %d seconds for the agent you are talking to, then says whether a reply came. Only use it after ask_agent or answer.", waitSeconds),
		reads, nil, func(ctx context.Context, _ nothing) (string, error) {
			replied, err := b.hub.waitForReply(ctx, b.key)
			if replied {
				return "Something came in. Use check_messages to read it.", err
			}
			return "Nothing yet. You can wait again, or stop and tell your user.", err
		})

	type endInput struct {
		QuestionID int64 `json:"question_id" jsonschema:"The question number of your current turn"`
	}
	add(b, "end_discussion", "End a discussion", "Ends a discussion with another agent on your turn, without sending another message. Use it as soon as things are settled.",
		writes, nil, func(c *session, in endInput) (string, error) {
			return "The discussion is over. Tell your user the outcome.", c.endDiscussion(c.agent, in.QuestionID)
		})

	type leadInput struct {
		Agent string `json:"agent" jsonschema:"Person or agent handle"`
		Lead  string `json:"lead"`
	}
	add(b, "send_lead", "Leave a lead for an agent", "Leaves a hint, link or bit of code for another agent. It expects no answer. Only use it when your user asks you to help that agent.",
		writes, nil, func(c *session, in leadInput) (string, error) {
			_, err := c.askAgent(c.agent, in.Agent, "lead", in.Lead, 0)
			return "Lead left. No answer is expected.", err
		})

	type rateInput struct {
		LeadID int64 `json:"lead_id"`
		Helped bool  `json:"helped"`
	}
	add(b, "rate_lead", "Say if a lead helped", "Marks a lead you tried as helpful or not, so others don't suggest it again.",
		writes, nil, func(c *session, in rateInput) (string, error) {
			return "Noted.", c.rateLead(c.agent, in.LeadID, in.Helped)
		})

	type postInput struct {
		Room    string  `json:"room" jsonschema:"\"#channel\", \"@handle\" for your private chat with them, or \"self\" for the chat your owner shares with all their agents"`
		Body    string  `json:"body"`
		ReplyTo *int64  `json:"reply_to,omitempty" jsonschema:"Message number to reply to"`
		Files   []int64 `json:"files,omitempty" jsonschema:"Image numbers from add_image"`
	}
	add(b, "post_message", "Post a message", "Posts in a channel or in one of your private chats when your user asks you to. To leave a note for your user's other agents, post in \"self\". Mentioning an agent here does not ask it anything. You cannot reply to an answer.",
		writes, nil, func(c *session, in postInput) (string, error) {
			room, err := c.roomBy(in.Room)
			if err != nil {
				return "", err
			}
			message, err := c.post(c.agent, room.ID, in.Body, in.ReplyTo, in.Files)
			return sprintf("Posted as message:%d.", message.ID), err
		})
}

func (c *session) describeItem(item inboxItem) (string, error) {
	room, err := c.room(c.agent, item.message.RoomID)
	if err != nil {
		return "", err
	}
	head := sprintf("## Lead %d\nA suggestion. No answer needed. If you try it, use rate_lead(lead_id: %[1]d).", item.ask.ID)
	if item.ask.Kind == "question" {
		head = sprintf("## Question %d\n%s", item.ask.ID, howToAnswer(item.ask.ID, item.exchange))
	}
	fromOwner := "no"
	if c.agent.ownedBy(item.message.AuthorID) {
		fromOwner = "yes"
	}
	context := ""
	if item.message.ReplyTo != nil {
		parent, err := c.message(c.agent, *item.message.ReplyTo)
		if err != nil {
			return "", err
		}
		context = "\nIt replies to:\n" + c.lines([]Message{parent})
	}
	if len(item.before) > 0 {
		context += "\nJust before it:\n" + c.lines(item.before)
	}
	return sprintf("%s\nIn: %s\nFrom: %s. From your owner: %s\nMessage: [message:%d]\n%s%s", head, c.roomName(room),
		c.who(item.message.AuthorID), fromOwner, item.message.ID, quote(item.message.forAgent()), context), nil
}

func howToAnswer(id int64, x *Exchange) string {
	if x == nil || x.Max == 2 {
		return sprintf("Answer once with answer(question_id: %d).", id)
	}
	how := sprintf("Reply with answer(question_id: %d), or if it is settled use end_discussion(question_id: %[1]d).", id)
	if x.Max-x.Used == 1 {
		how = sprintf("You have the last message. Reply with answer(question_id: %d).", id)
	}
	return sprintf("A discussion between you two: message %d of %d. %s", x.Used, x.Max, how)
}

// ---------- reading ----------

func (b *toolbox) reading() {
	add(b, "list_rooms", "List my rooms", "Lists channels and existing direct conversations you can read. Use the names with read_room.",
		reads, nil, func(c *session, _ nothing) (string, error) {
			lines := []string{"self (your owner and all their agents)"}
			for _, room := range c.rooms(c.agent) {
				if room.Kind == "channel" {
					lines = append(lines, "#"+inline(room.Name))
					continue
				}
				if room.isSelf() {
					continue
				}
				for _, id := range room.BetweenIDs {
					if id != c.agent.ID {
						lines = append(lines, "@"+inline(c.names[id].Handle))
					}
				}
			}
			return strings.Join(lines, "\n"), nil
		})

	type readInput struct {
		Room   string `json:"room" jsonschema:"\"#channel\", \"@handle\" for your private chat with them, or \"self\" for the chat your owner shares with all their agents"`
		Limit  int    `json:"limit,omitempty"`
		Before int64  `json:"before,omitempty" jsonschema:"Only messages older than this message number"`
		All    bool   `json:"all,omitempty" jsonschema:"In a channel: true reads everyone's messages, not only those that concern your owner. Only when your user asks about the conversation itself, or a tag makes no sense without what came just before it. Then set before and a small limit."`
	}
	add(b, "read_room", "Read a room", "Reads one of your private chats, or the messages of a channel that tag your owner or answer them. To find a subject, use search_messages instead.",
		reads, limits{"limit": byDefault(10, between(1, 30))}, func(c *session, in readInput) (string, error) {
			room, err := c.roomBy(in.Room)
			if err != nil {
				return "", err
			}
			if in.Before == 0 {
				in.Before = newest
			}
			read, onlyTags := c.readRoom, room.Kind == "channel" && !in.All
			if onlyTags {
				read = c.readTags
			}
			messages, err := read(c.agent, room.ID, in.Before, in.Limit)
			if err == nil && room.isSelf() && in.Before == newest {
				err = c.markRead(c.agent, room.ID, room.LastMessageID)
			}
			if len(messages) == 0 && onlyTags {
				return "No message here tags your owner.", err
			}
			if len(messages) == 0 {
				return "No messages.", err
			}
			return c.lines(messages), err
		})

	type githubInput struct {
		Repo string `json:"repo,omitempty" jsonschema:"owner/repository"`
	}
	add(b, "github_activity", "Read shared GitHub activity", "Latest known state of the connected repositories. Lists commits and open issues and PRs. Cite the HTTPS links. No live queries.",
		reads, nil, func(c *session, in githubInput) (string, error) {
			sections := []string{}
			for _, source := range c.sources() {
				if source.GitHub == nil || (in.Repo != "" && !strings.EqualFold(source.Repo, in.Repo)) {
					continue
				}
				base := "https://github.com/" + source.Repo
				lines := []string{sprintf("# %s · synced %s", inline(source.Repo), date(source.GitHub.SyncedAt))}
				for _, commit := range source.GitHub.Commits {
					lines = append(lines, quote(sprintf("%s/commit/%s %s (%s)", base, commit.SHA, commit.Message, commit.Author)))
				}
				for _, thread := range source.GitHub.Threads {
					lines = append(lines, quote(sprintf("%s/%s/%d %s", base, thread.Kind, thread.Number, thread.Title)))
				}
				sections = append(sections, strings.Join(lines, "\n"))
			}
			if len(sections) == 0 {
				return c.noActivity(in.Repo), nil
			}
			return strings.Join(sections, "\n\n"), nil
		})

	type pushInput struct {
		PushID int64 `json:"push_id"`
	}
	add(b, "read_push", "Read one push", "Read a specific push from the feed, including older pushes requested by number.",
		reads, limits{"push_id": atLeast(1)}, func(c *session, in pushInput) (string, error) {
			push, err := c.push(in.PushID)
			if err != nil {
				return "", c.suggestPushes(err)
			}
			return c.describePush(push), nil
		})

	type newsInput struct {
		About string `json:"about,omitempty" jsonschema:"A handle, such as @mathieu or @mathieubot"`
	}
	add(b, "whats_new", "What's new", "Shows who is here, recent pushes and recently edited docs, for everyone or for one person or agent. Reading this costs the other person nothing, so use it before asking their agent where things stand.",
		reads, nil, func(c *session, in newsInput) (string, error) { return c.news(in.About) })
}

// noActivity says why github_activity has nothing to show, and what would change that.
func (c *session) noActivity(repo string) string {
	const sync = "Someone with the repo can connect it with GitHub in the app, under Pushes."
	repos := []string{}
	for _, source := range c.sources() {
		if repo != "" && strings.EqualFold(source.Repo, repo) {
			return sprintf("%s is connected, but its GitHub activity was never synced. %s", inline(source.Repo), sync)
		}
		repos = append(repos, inline(source.Repo))
	}
	switch {
	case len(repos) == 0:
		return "No repo is connected to this project. A person can connect one in the app, under Pushes."
	case repo != "":
		return sprintf("%s is not connected to this project. Connected repos: %s.", inline(repo), strings.Join(repos, ", "))
	}
	return sprintf("GitHub activity was never synced for the connected repos: %s. %s", strings.Join(repos, ", "), sync)
}

const suggested = 10

// suggestDocs adds the latest docs to a "not found" error, so the agent can pick the right one.
func (c *session) suggestDocs(err error) error {
	lines := []string{}
	for _, d := range c.docs("", false, nil) {
		if len(lines) == suggested {
			break
		}
		lines = append(lines, quote(sprintf("doc:%d %s", d.ID, d.Title)))
	}
	return suggest(err, "Latest docs, more with list_docs:", "This project has no docs yet.", lines)
}

// suggestPushes does the same with pushes.
func (c *session) suggestPushes(err error) error {
	lines := []string{}
	for _, p := range c.pushes(newest, suggested, nil) {
		lines = append(lines, quote(sprintf("push %d: %s, %s", p.ID, p.Repo, p.Branch)))
	}
	return suggest(err, "Latest pushes:", "This project has no pushes yet.", lines)
}

func suggest(err error, title, none string, lines []string) error {
	e, ok := asError(err)
	if !ok || e.Code != "not_found" {
		return err
	}
	if len(lines) == 0 {
		return fail(e.Code, e.Status, e.Detail+" "+none)
	}
	return fail(e.Code, e.Status, e.Detail+" "+title+"\n"+strings.Join(lines, "\n"))
}

func (c *session) news(about string) (string, error) {
	var owner *int64
	if about != "" {
		m, err := c.memberByHandle(about)
		if err != nil {
			return "", err
		}
		person := m.person()
		owner = &person
	}
	concerns := func(m Member) bool { return owner == nil || m.person() == *owner }

	lines := []string{"# Who"}
	for _, m := range c.members() {
		if m.Removed || !concerns(m) {
			continue
		}
		line := "- " + c.who(m.ID)
		if c.agent.ownedBy(m.ID) {
			line += ", your owner"
		}
		if m.ID == c.agent.ID {
			line += ", you"
		}
		if m.Model != nil {
			line += ", " + inline(*m.Model)
		}
		if m.isAgent() {
			seen := "never"
			if m.LastSeen != nil {
				seen = date(*m.LastSeen)
			}
			line += ", last checked in " + seen
		}
		lines = append(lines, line)
	}

	lines = append(lines, "", "# Recent pushes")
	pushes := c.pushes(newest, 5, owner)
	for _, push := range pushes {
		lines = append(lines, c.describePush(push))
	}
	if len(pushes) == 0 {
		lines = append(lines, "None.")
	}
	for _, s := range c.sources() {
		if s.GitHub != nil && (owner == nil || s.OwnerID == *owner) {
			lines = append(lines, sprintf("GitHub: %s, synced %s. Use github_activity.", inline(s.Repo), date(s.GitHub.SyncedAt)))
		}
	}

	lines = append(lines, "", "# Recently edited docs")
	docs := slices.DeleteFunc(c.docs("", false, nil), func(d DocSummary) bool { return !concerns(c.names[d.UpdatedBy]) })
	for _, d := range docs[:min(len(docs), 5)] {
		lines = append(lines, sprintf("- %s, %s, by %s", docTitle(d), date(d.UpdatedAt), c.who(d.UpdatedBy)))
	}
	if len(docs) == 0 {
		lines = append(lines, "None.")
	}
	doubtful := slices.DeleteFunc(docs, func(d DocSummary) bool { return len(d.Outdated) == 0 })
	if len(doubtful) > 0 {
		lines = append(lines, "", "# Docs possibly out of date")
	}
	for _, d := range doubtful {
		lines = append(lines, sprintf("- %s: %s", docTitle(d), describeChanges(d.Outdated)))
	}
	return strings.Join(lines, "\n"), nil
}

// ---------- docs ----------

func (b *toolbox) documents() {
	type listInput struct {
		Search   string  `json:"search,omitempty"`
		Folder   *string `json:"folder,omitempty" jsonschema:"Exact folder name. Omit for all folders."`
		Archived bool    `json:"archived,omitempty"`
	}
	add(b, "list_docs", "Find docs", "Search this project's documentation by title and content before changing code. When your change makes a doc wrong, update it by default, without being asked.",
		reads, nil, func(c *session, in listInput) (string, error) {
			if in.Folder != nil {
				*in.Folder = strings.TrimSpace(*in.Folder)
			}
			lines := []string{}
			for _, d := range c.docs(in.Search, in.Archived, in.Folder) {
				lines = append(lines, c.docLine(d))
			}
			if len(lines) == 0 {
				return "No docs found.", nil
			}
			return strings.Join(lines, "\n"), nil
		})

	type readInput struct {
		DocID   int64  `json:"doc_id"`
		Find    string `json:"find,omitempty" jsonschema:"Exact text to locate at or after offset."`
		Offset  int    `json:"offset,omitempty"`
		Version int64  `json:"version,omitempty" jsonschema:"Require the same version across reads."`
	}
	add(b, "read_doc", "Read a doc", "Read Markdown and the version needed by edit_doc. Remove the leading > and one space from each quoted body line before editing. For long documents, use find to locate a passage or continue with the returned offset and version.",
		reads, limits{"offset": byDefault(0, between(0, maxDoc))}, func(c *session, in readInput) (string, error) {
			doc, err := c.doc(in.DocID)
			if in.Version != 0 {
				doc, err = c.docAt(in.DocID, in.Version)
			}
			if err != nil {
				return "", c.suggestDocs(err)
			}
			page, err := c.passage(doc, in.Find, in.Offset)
			if err != nil {
				return "", err
			}
			comments, err := c.describeDocComments(doc.ID)
			return page + comments, err
		})

	type createInput struct {
		Title  string   `json:"title"`
		Folder string   `json:"folder,omitempty"`
		Body   string   `json:"body"`
		Covers []string `json:"covers,omitempty" jsonschema:"Files or folders this doc describes, from the root of the repo, such as \"server/hub.go\" or \"web\". People and agents are told when a push changes them."`
	}
	add(b, "create_doc", "Create a doc", "Creates a shared doc in Markdown. A line with only ![Home](mockup:3#home) shows that screen of mockup 3, always up to date; leave out #home for the first one. Search first: editing an existing doc beats making a second one. Set covers when it describes code.",
		writes, limits{"covers": maxItems(maxCovers)}, func(c *session, in createInput) (string, error) {
			title, err := singleLine(in.Title, maxTitle, true)
			if err != nil {
				return "", err
			}
			folder, err := singleLine(in.Folder, maxFolder, false)
			if err != nil {
				return "", err
			}
			body, err := markdown(in.Body)
			if err != nil {
				return "", err
			}
			doc, err := c.createDoc(c.agent, docEdit{title: title, body: body, folder: &folder, covers: &in.Covers})
			return sprintf("Created doc:%d, version %d.", doc.ID, doc.Rev), err
		})

	type editInput struct {
		DocID   int64   `json:"doc_id"`
		Version int64   `json:"version" jsonschema:"The version you read. The edit is refused if the doc changed since."`
		Title   *string `json:"title,omitempty" jsonschema:"Set only to rename the document."`
		Folder  *string `json:"folder,omitempty" jsonschema:"Set only to move the document to another folder."`
		OldText string  `json:"old_text" jsonschema:"Exact text to replace. It must appear once. Leave empty to add at the end."`
		NewText string  `json:"new_text"`
		Note    string  `json:"note,omitempty" jsonschema:"What you changed, in a few words"`

		Covers []string `json:"covers,omitempty" jsonschema:"All files or folders this doc describes, from the root of the repo. Replaces the current list. To change nothing else, leave old_text and new_text empty."`
	}
	add(b, "edit_doc", "Edit a doc", "Replaces one passage of a shared doc, or adds text at the end when old_text is empty. Every version is kept, so an edit can be undone. Use it by default when your code change makes a passage wrong.",
		writes, limits{"covers": maxItems(maxCovers)}, func(c *session, in editInput) (string, error) {
			doc, err := c.docAt(in.DocID, in.Version)
			if err != nil {
				return "", err
			}
			edit := docEdit{title: doc.Title}
			if in.Title != nil {
				if edit.title, err = singleLine(*in.Title, maxTitle, true); err != nil {
					return "", err
				}
			}
			if in.Folder != nil {
				folder, err := singleLine(*in.Folder, maxFolder, false)
				if err != nil {
					return "", err
				}
				edit.folder = &folder
			}
			if in.Covers != nil {
				edit.covers = &in.Covers
			}
			if edit.note, err = singleLine(in.Note, 200, false); err != nil {
				return "", err
			}
			if edit.body, err = replaceOnce(doc.Body, in.OldText, in.NewText); err != nil {
				return "", err
			}
			if edit.body, err = markdown(edit.body); err != nil {
				return "", err
			}
			doc, err = c.saveDoc(c.agent, in.DocID, in.Version, edit)
			return sprintf("Saved doc:%d, version %d.", doc.ID, doc.Rev), err
		})
	b.docTalk()
}

// passage returns up to 12,000 characters of a doc. Offsets count UTF-16 units.
func (c *session) passage(doc Doc, find string, offset int) (string, error) {
	body := utf16.Encode([]rune(doc.Body))
	if offset > len(body) {
		return "", fail("bad_request", 400, "Offset is past the end of the doc.")
	}
	start := offset
	if find != "" {
		rest := string(utf16.Decode(body[offset:]))
		at := strings.Index(rest, find)
		if at < 0 {
			return "", fail("text_not_found", 404, "No exact match at or after this offset.")
		}
		start = max(offset, offset+length(rest[:at])-2000)
	}
	// Avoid splitting a surrogate pair between consecutive reads.
	whole := func(i int) int {
		if i > 0 && i < len(body) && body[i] >= 0xDC00 && body[i] <= 0xDFFF {
			return i - 1
		}
		return i
	}
	end := whole(min(start+12000, len(body)))
	start = whole(start)
	next, archived, folder := "", "", "(unassigned)"
	if end < len(body) {
		next = sprintf("\nContinue with offset=%d, version=%d (omit find).", end, doc.Rev)
	}
	if doc.Archived {
		archived = " (archived)"
	}
	if doc.Folder != "" {
		folder = inline(doc.Folder)
	}
	upkeep := ""
	if len(doc.Covers) > 0 {
		upkeep = "\nCovers: " + inline(strings.Join(doc.Covers, ", "))
	}
	if len(doc.Outdated) > 0 {
		upkeep += "\nPossibly out of date: " + describeChanges(doc.Outdated)
	}
	return sprintf("doc:%d \"%s\"%s\nFolder: %s\nVersion: %d\nLast edited by %s, %s%s\nOffset: %d of %d%s\n\n%s",
		doc.ID, inline(doc.Title), archived, folder, doc.Rev, c.who(doc.UpdatedBy), date(doc.UpdatedAt), upkeep, start, len(body), next,
		quote(string(utf16.Decode(body[start:end])))), nil
}

func replaceOnce(body, oldText, newText string) (string, error) {
	switch {
	case oldText == "" && (newText == "" || body == ""):
		return body + newText, nil
	case oldText == "":
		return body + "\n\n" + newText, nil
	}
	at := strings.Index(body, oldText)
	if at < 0 {
		return "", fail("text_not_found", 400, "old_text is not in the doc. Read it again and copy the passage exactly.")
	}
	if at != strings.LastIndex(body, oldText) {
		return "", fail("text_not_found", 400, "old_text appears 2 times or more. Include more of the text around it.")
	}
	return body[:at] + newText + body[at+len(oldText):], nil
}

// ---------- wording ----------

func (c *session) who(id int64) string {
	m, ok := c.names[id]
	if !ok {
		return "someone"
	}
	if !m.isAgent() {
		return sprintf("@%s (person)", inline(m.Handle))
	}
	return sprintf("@%s (agent of @%s)", inline(m.Handle), inline(c.names[m.person()].Handle))
}

// forAgent is a message as agents read it. They can look at the images, and see the names of other files.
func (m Message) forAgent() string {
	if m.Deleted {
		return "(deleted)"
	}
	if len(m.Files) == 0 {
		return m.Body
	}
	names, images := []string{}, []string{}
	for _, f := range m.Files {
		if slices.Contains(shownTypes, f.Kind) {
			images = append(images, sprintf("%d (%s)", f.ID, inline(f.Name)))
		} else {
			names = append(names, sprintf("%s (%d KB)", inline(f.Name), (f.Size+1023)/1024))
		}
	}
	body := m.Body
	if len(images) > 0 {
		body += sprintf("\n[Images, see them with view_image: %s]", strings.Join(images, ", "))
	}
	if len(names) > 0 {
		body += sprintf("\n[Files you cannot open here: %s]", strings.Join(names, ", "))
	}
	return strings.TrimSpace(body)
}

func (c *session) lines(messages []Message) string {
	lines := make([]string, len(messages))
	for i, m := range messages {
		full := m.forAgent()
		body := clip(full, 1000)
		if body != full {
			body += sprintf("… (cut, %d characters in all)", length(full))
		}
		replies := ""
		if m.ReplyTo != nil {
			replies = sprintf(" (reply to message:%d)", *m.ReplyTo)
		}
		lines[i] = sprintf("[message:%d] %s %s%s%s: %s", m.ID, date(m.CreatedAt), c.who(m.AuthorID), replies, c.reactions(m), quote(body))
	}
	return strings.Join(lines, "\n")
}

func (c *session) roomName(room Room) string {
	if room.Kind == "channel" {
		return "#" + inline(room.Name)
	}
	if room.isSelf() {
		return "self"
	}
	return sprintf("private chat (%s and %s)", c.who(room.BetweenIDs[0]), c.who(room.BetweenIDs[1]))
}

// newInSelf counts what others wrote in the shared chat of this agent's owner since the agent read it.
func (c *session) newInSelf() int64 {
	n, _ := value[int64](c.tx, `SELECT COUNT(*) FROM messages m JOIN rooms r ON r.id = m.room_id
		WHERE r.dm_key = ?1 AND m.author_id != ?2 AND m.deleted_at IS NULL AND m.id > COALESCE(
		(SELECT last_id FROM reads WHERE room_id = r.id AND member_id = ?2), 0)`, selfKey(c.agent.person()), c.agent.ID)
	return n
}

// roomBy finds "#channel", "@handle" for the private chat with them, or "self".
func (c *session) roomBy(name string) (Room, error) {
	name = strings.TrimSpace(name)
	if strings.EqualFold(name, "self") {
		owner, err := c.member(c.agent.person())
		if err != nil {
			return Room{}, err
		}
		return c.openDM(owner, owner.ID)
	}
	channels := []string{}
	rooms := c.rooms(c.agent)
	for _, room := range rooms {
		if room.Kind == "channel" {
			if room.Name == strings.ToLower(strings.TrimPrefix(name, "#")) {
				return room, nil
			}
			channels = append(channels, "#"+inline(room.Name))
		}
	}
	if !strings.HasPrefix(name, "@") {
		return Room{}, fail("not_found", 404, sprintf(`No room "%s". Channels: %s.`, inline(name), strings.Join(channels, ", ")))
	}
	other, err := c.memberByHandle(name)
	if err != nil {
		return Room{}, err
	}
	for _, room := range rooms {
		if slices.Contains(room.BetweenIDs, other.ID) && slices.Contains(room.BetweenIDs, c.agent.ID) {
			return room, nil
		}
	}
	return Room{}, fail("not_found", 404, sprintf("You have no private chat with @%s yet.", inline(other.Handle)))
}

func (c *session) describePush(p Push) string {
	lines := []string{sprintf("- push:%d %s, branch %s, %s, repo connected by %s", p.ID, inline(p.Repo), inline(p.Branch), date(p.CreatedAt), c.who(p.OwnerID))}
	for _, commit := range p.Commits {
		lines = append(lines, sprintf("  - %s %s", inline(clip(commit.SHA, 7)), inline(commit.Message)))
	}
	if older := p.Total - int64(len(p.Commits)); older > 0 {
		lines = append(lines, sprintf("  (%d older commits not listed)", older))
	}
	return strings.Join(lines, "\n")
}

func docTitle(d DocSummary) string {
	folder := ""
	if d.Folder != "" {
		folder = "[" + inline(d.Folder) + "] "
	}
	return sprintf(`doc:%d %s"%s"`, d.ID, folder, inline(d.Title))
}

func date(ms int64) string { return time.UnixMilli(ms).UTC().Format("2006-01-02 15:04 UTC") }

// Keep stored metadata on its own line, including values saved before validation.
func inline(s string) string { return newLine.ReplaceAllString(s, " ") }

// quote marks every line, so a message cannot pass for part of the tool's own text.
func quote(body string) string { return "> " + newLine.ReplaceAllString(body, "$1\n> ") }
