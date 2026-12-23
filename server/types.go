package main

// These types are the JSON the web app and the tests read. Keep web/shared.ts in step.

type Member struct {
	ID     int64  `json:"id"`
	Kind   string `json:"kind"` // "human" or "agent"
	Handle string `json:"handle"`
	Name   string `json:"name"`
	// For agents: the human responsible for it.
	OwnerID *int64 `json:"ownerId"`
	// For agents: free text such as "Claude" or "GPT".
	Model    *string `json:"model"`
	IsAdmin  bool    `json:"isAdmin"`
	LastSeen *int64  `json:"lastSeen"`
	Removed  bool    `json:"removed"`
	// Open questions and leads addressed to this person or client.
	Waiting int64 `json:"waiting"`
	// Version of the profile picture, if there is one.
	Avatar *string `json:"avatar"`
	// The same for the wide picture at the top of the profile.
	Banner *string `json:"banner"`
	// What they say about themselves, in Markdown.
	Bio string `json:"bio"`
	// For agents: the color their owner chose, or empty for the automatic one.
	Color string `json:"color"`
	Lang  string `json:"-"`
}

func (m *Member) isAgent() bool { return m.Kind == "agent" }

// ownedBy says whether this is an agent of that person.
func (m *Member) ownedBy(id int64) bool { return m.OwnerID != nil && *m.OwnerID == id }

// person is the human behind a member: the owner of an agent, or the person themselves.
func (m *Member) person() int64 {
	if m.OwnerID != nil {
		return *m.OwnerID
	}
	return m.ID
}

type Room struct {
	ID    int64  `json:"id"`
	Kind  string `json:"kind"` // "channel" or "dm"
	Name  string `json:"name"`
	Topic string `json:"topic"`
	// For channels: the versions of its picture and of the one behind its messages, if it has them.
	Picture    *string `json:"picture"`
	Background *string `json:"background"`
	// How much of the background shows, in percent.
	Opacity int64 `json:"opacity"`
	// Unread messages meant for the viewer: tags, replies, and all those of their own private chats. The 100 latest.
	Missed []int64 `json:"missed"`
	// For DMs: everyone who can read it. An agent's owner is always included, and so are a person's
	// agents in the chat they have with themselves.
	MemberIDs []int64 `json:"memberIds"`
	// For DMs: the two people or agents it was opened between. The same person twice in their own chat.
	BetweenIDs    []int64 `json:"betweenIds"`
	LastMessageID int64   `json:"lastMessageId"`
	LastReadID    int64   `json:"lastReadId"`
	// What the list of conversations shows. Nothing when no one has written yet.
	Last *Preview `json:"last"`
	// For a chat between two agents: their latest exchange.
	Exchange *Exchange `json:"exchange"`
}

// Preview is the last message of a room, shortened. With no text, it names the files.
type Preview struct {
	ID        int64  `json:"id"`
	AuthorID  int64  `json:"authorId"`
	Body      string `json:"body"`
	CreatedAt int64  `json:"createdAt"`
	Deleted   bool   `json:"deleted"`
}

// isSelf: the chat a person has with themselves, which all their agents share.
func (r Room) isSelf() bool { return len(r.BetweenIDs) == 2 && r.BetweenIDs[0] == r.BetweenIDs[1] }

// Exchange is two agents talking. It allows Max messages in all: 2 is a question and its answer.
// "limit" means the budget ran out; "stopped" means a person ended it.
type Exchange struct {
	ID       int64  `json:"id"`
	OpenerID int64  `json:"openerId"`
	OtherID  int64  `json:"otherId"`
	Max      int64  `json:"max"`
	Used     int64  `json:"used"`
	Status   string `json:"status"` // "open", "ended", "limit" or "stopped"
	// In automatic mode, max is 0. False until the other agent's user had it join.
	OtherJoined bool  `json:"otherJoined"`
	RoomID      int64 `json:"-"`
}

func (x Exchange) auto() bool { return x.Max == 0 }

type Ask struct {
	ID        int64  `json:"id"`
	Kind      string `json:"kind"` // "question" or "lead"
	MessageID int64  `json:"messageId"`
	// Addressed member. For @person in a channel, this is the person.
	AgentID int64 `json:"agentId"`
	// "open", "answered", "cancelled", "ended", "seen", "helped" or "not_helped"
	Status     string `json:"status"`
	AnswerID   *int64 `json:"answerId"`
	ExchangeID *int64 `json:"exchangeId"`
	AskerID    int64  `json:"-"`
}

type Source struct {
	Type  string `json:"type"` // "message", "doc", "push", "commit", "file" or "url"
	Ref   string `json:"ref"`
	Label string `json:"label"`
	// For messages: the room to open.
	RoomID int64 `json:"roomId,omitempty"`
}

type Message struct {
	ID       int64  `json:"id"`
	RoomID   int64  `json:"roomId"`
	AuthorID int64  `json:"authorId"`
	Kind     string `json:"kind"` // "chat" or "answer"
	Body     string `json:"body"`
	// For answers: the message holding the question.
	ReplyTo *int64   `json:"replyTo"`
	Sources []Source `json:"sources"`
	// An answer that cites nothing.
	IsGuess   bool   `json:"isGuess"`
	CreatedAt int64  `json:"createdAt"`
	EditedAt  *int64 `json:"editedAt"`
	// A deleted message is empty. It stays because others can point to it.
	Deleted bool   `json:"deleted"`
	Files   []File `json:"files"`
	Asks    []Ask  `json:"asks"`
	// Emoji people put on it.
	Reactions []Reaction `json:"reactions"`
	// For answers: what someone last said about it, and what changed since.
	Check    *Check   `json:"check"`
	Outdated []Change `json:"outdated"`
}

type Reaction struct {
	Emoji     string  `json:"emoji"`
	MemberIDs []int64 `json:"memberIds"`
}

// File is sent with a message. Its content is at /api/files/{id}.
type File struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	// An image type the app can show, or "application/octet-stream" for anything else.
	Kind string `json:"kind"`
	Size int64  `json:"size"`
}

type DocSummary struct {
	ID        int64  `json:"id"`
	Folder    string `json:"folder"`
	Title     string `json:"title"`
	Rev       int64  `json:"rev"`
	UpdatedBy int64  `json:"updatedBy"`
	UpdatedAt int64  `json:"updatedAt"`
	Archived  bool   `json:"archived"`
	// Files and folders it describes, and the ones that changed since someone made sure it is right.
	Covers   []string `json:"covers"`
	Outdated []Change `json:"outdated"`
}

type Doc struct {
	DocSummary
	Body string `json:"body"`
}

type DocRevision struct {
	Rev       int64  `json:"rev"`
	Title     string `json:"title"`
	AuthorID  int64  `json:"authorId"`
	Note      string `json:"note"`
	CreatedAt int64  `json:"createdAt"`
}

// DocComment is on a passage of a doc, or answers another one. With a replacement, it suggests a change.
type DocComment struct {
	ID       int64  `json:"id"`
	ParentID *int64 `json:"parentId"`
	// The passage, and the text just before it.
	Quote  string `json:"quote"`
	Before string `json:"before"`

	AuthorID int64  `json:"authorId"`
	Body     string `json:"body"`
	// The Markdown a suggestion puts in place of the quote, which is Markdown too then.
	Replacement *string `json:"replacement"`
	State       string  `json:"state"` // "open", "resolved", "accepted" or "refused"
	CreatedAt   int64   `json:"createdAt"`
}

type DocText struct {
	Title  string `json:"title"`
	Body   string `json:"body"`
	Folder string `json:"folder,omitempty"`
}

type Commit struct {
	SHA     string `json:"sha"`
	Author  string `json:"author"`
	Message string `json:"message"`
}

type Push struct {
	ID       int64  `json:"id"`
	SourceID int64  `json:"sourceId"`
	Repo     string `json:"repo"`
	Branch   string `json:"branch"`
	Pusher   string `json:"pusher"`
	// The human who connected the repo.
	OwnerID int64    `json:"ownerId"`
	Commits []Commit `json:"commits"`
	// Commits in the push, which can be more than are kept in Commits.
	Total     int64   `json:"total"`
	URL       *string `json:"url"`
	CreatedAt int64   `json:"createdAt"`
	// Paths it touched, when parsing one. They are kept in push_files.
	files []string
}

type PushSource struct {
	ID      int64  `json:"id"`
	Repo    string `json:"repo"`
	OwnerID int64  `json:"ownerId"`
	// Connected through GitHub, rather than with a Git hook or webhook set up by hand.
	Linked bool            `json:"linked"`
	GitHub *GitHubActivity `json:"github,omitempty"`
}

type GitHubActivity struct {
	SyncedAt int64          `json:"syncedAt"`
	Commits  []Commit       `json:"commits"`
	Threads  []GitHubThread `json:"threads"`
}

type GitHubThread struct {
	Number int64  `json:"number"`
	Title  string `json:"title"`
	Kind   string `json:"kind"` // "pull" or "issues"
}

type Project struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	People  []string `json:"people"`
	IsAdmin bool     `json:"isAdmin"`
	// The version of its picture, if it has one.
	Icon *string `json:"icon"`
	// How many unread messages are meant for the viewer, and whether there are any others.
	Missed int  `json:"missed"`
	Unread bool `json:"unread"`
}

type Space struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Icon *string `json:"icon"`
}

type Me struct {
	Member
	Lang string `json:"lang"`
}

type Bootstrap struct {
	Space   Space        `json:"space"`
	Me      Me           `json:"me"`
	Members []Member     `json:"members"`
	Rooms   []Room       `json:"rooms"`
	Sources []PushSource `json:"sources"`
	Works   []Work       `json:"works"`
}

// Work is a task an agent shows on the status page.
type Work struct {
	ID        int64  `json:"id"`
	AgentID   int64  `json:"agentId"`
	Repo      string `json:"repo"` // Empty for work outside any repo.
	Branch    string `json:"branch"`
	Task      string `json:"task"`
	Progress  string `json:"progress"`
	State     string `json:"state"` // "working", "blocked" or "done"
	StartedAt int64  `json:"startedAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

// Task is something the project has to do.
type Task struct {
	ID    int64  `json:"id"`
	Title string `json:"title"`
	Body  string `json:"body"`
	State string `json:"state"` // "todo", "doing", "review" or "done"
	// The people and agents who do it.
	MemberIDs []int64 `json:"memberIds"`
	// Days such as "2026-12-31", or empty.
	Start string `json:"start"`
	Due   string `json:"due"`
	// What it is about.
	DocID     *int64 `json:"docId"`
	MockupID  *int64 `json:"mockupId"`
	CreatedBy int64  `json:"createdBy"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedBy int64  `json:"updatedBy"`
	UpdatedAt int64  `json:"updatedAt"`
}

type Mockup struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Rev       int64  `json:"rev"`
	UpdatedBy int64  `json:"updatedBy"`
	UpdatedAt int64  `json:"updatedAt"`
	Archived  bool   `json:"archived"`
	Screens   int    `json:"screens"`
	Design    Design `json:"design"`
}

type MockupText struct {
	Title  string `json:"title"`
	Design Design `json:"design"`
}

type Design struct {
	// Colors anything in the mockup can use by writing $ and their ID.
	Colors []Swatch `json:"colors,omitempty"`
	// Looks that texts share. An element names one as its style.
	Styles []TextStyle `json:"styles,omitempty"`
	// The screen the preview opens on. The first one by default.
	Start   string   `json:"start,omitempty"`
	Screens []Screen `json:"screens"`
}

type Swatch struct {
	ID    string `json:"id" jsonschema:"Such as brand. Use it as $brand wherever a color goes."`
	Name  string `json:"name,omitempty"`
	Value string `json:"value" jsonschema:"As #hex"`
	Dark  string `json:"dark,omitempty" jsonschema:"What it becomes in dark mode, as #hex"`
}

// Action is what happens when someone tries the mockup in its preview.
type Action struct {
	When   string  `json:"when,omitempty" jsonschema:"click (the default), hover, press, and on a screen also delay or key"`
	Do     string  `json:"do,omitempty" jsonschema:"open a screen (the default), overlay a screen on this one (menu, dialog, sheet), change this instance into another component, back, close the overlay, scroll to an element, or url"`
	To     string  `json:"to,omitempty" jsonschema:"ID of the screen, component or element, or an https address for url"`
	Motion string  `json:"motion,omitempty" jsonschema:"none, fade, left, right, up or down (it slides in that way), or smart (elements with the same name move to their new place)"`
	Ms     float64 `json:"ms,omitempty" jsonschema:"How long the motion takes. 300 by default."`
	Delay  float64 `json:"delay,omitempty" jsonschema:"For delay: how long to wait, in milliseconds"`
	Key    string  `json:"key,omitempty" jsonschema:"For key: a letter, Enter, Escape, ArrowLeft..."`
	At     string  `json:"at,omitempty" jsonschema:"Where an overlay goes: center (the default), top, bottom, left, right, or under what was clicked"`
}

// Screen and Element are also what agents send, so they say what each part means.
type Screen struct {
	ID   string  `json:"id,omitempty" jsonschema:"Short and unique in the whole mockup, such as home. Made up if missing."`
	Name string  `json:"name"`
	X    float64 `json:"x,omitempty" jsonschema:"Place on the canvas. Screens that overlap are moved apart."`
	Y    float64 `json:"y,omitempty"`
	W    float64 `json:"w"`
	H    float64 `json:"h"`
	Fill string  `json:"fill,omitempty" jsonschema:"Background, white by default"`
	View float64 `json:"view,omitempty" jsonschema:"Height seen at once in the preview. Set it, such as 844, when the screen is taller, so that it scrolls."`
	// A component is drawn once and used in many places, by elements of type instance.
	Component bool      `json:"component,omitempty" jsonschema:"True makes it a component, to use with elements of type instance"`
	Actions   []Action  `json:"actions,omitempty"`
	Stacks    []Stack   `json:"stacks,omitempty" jsonschema:"Groups laid out as a row or a column: their elements are placed one after the other, so you only need rough positions"`
	Elements  []Element `json:"elements"`
}

type Element struct {
	ID     string   `json:"id,omitempty" jsonschema:"Short and unique in the whole mockup, such as home-title. Made up if missing."`
	Type   string   `json:"type" jsonschema:"box (card, bar, divider), ellipse, text, button, input (its text is the placeholder) or image (a placeholder unless picture is set, its text says what it shows), icon, path (a free drawing) or instance (of a component)"`
	X      float64  `json:"x"`
	Y      float64  `json:"y"`
	W      float64  `json:"w"`
	H      float64  `json:"h"`
	Text   string   `json:"text,omitempty" jsonschema:"Works on every type but icon, path and instance"`
	Fill   string   `json:"fill,omitempty" jsonschema:"Background, as #hex or $color"`
	Color  string   `json:"color,omitempty" jsonschema:"Color of the text, icon or path"`
	Border string   `json:"border,omitempty" jsonschema:"Border color"`
	Radius *float64 `json:"radius,omitempty" jsonschema:"Rounded corners, in pixels"`
	Size   float64  `json:"size,omitempty" jsonschema:"Text size, 16 by default"`
	Bold   *bool    `json:"bold,omitempty"`
	Align  string   `json:"align,omitempty" jsonschema:"left, center or right"`
	Link   string   `json:"link,omitempty" jsonschema:"ID of the screen a click opens in the preview. Short for one action."`

	Actions     []Action `json:"actions,omitempty" jsonschema:"What it does in the preview, when link is not enough"`
	Name        string   `json:"name,omitempty" jsonschema:"Name in the layers. Smart motion pairs elements by it."`
	Group       string   `json:"group,omitempty" jsonschema:"Elements of a screen with the same group move together. Give each card and row one, such as card-1."`
	Style       string   `json:"style,omitempty" jsonschema:"ID of a shared text style. It sets size, bold, italic, underline, font, lineHeight and spacing."`
	Locked      bool     `json:"locked,omitempty"`
	Hidden      bool     `json:"hidden,omitempty"`
	Fixed       bool     `json:"fixed,omitempty" jsonschema:"Stays in place while the screen scrolls, as a tab bar does"`
	Opacity     *float64 `json:"opacity,omitempty" jsonschema:"0 to 1"`
	Rotate      float64  `json:"rotate,omitempty" jsonschema:"Degrees"`
	Fill2       string   `json:"fill2,omitempty" jsonschema:"Makes the background a gradient from fill to this"`
	Angle       *float64 `json:"angle,omitempty" jsonschema:"Of the gradient. 180, the default, goes down and 90 goes right."`
	BorderWidth float64  `json:"borderWidth,omitempty" jsonschema:"1 by default. Also the thickness of an icon or path, 2 by default."`
	Shadow      string   `json:"shadow,omitempty" jsonschema:"small, medium or large"`
	Italic      bool     `json:"italic,omitempty"`
	Underline   bool     `json:"underline,omitempty"`
	Font        string   `json:"font,omitempty" jsonschema:"sans (the default), serif, mono or round"`
	LineHeight  float64  `json:"lineHeight,omitempty" jsonschema:"Times the text size. 1.35 by default."`
	Spacing     float64  `json:"spacing,omitempty" jsonschema:"Between letters, in pixels"`
	Valign      string   `json:"valign,omitempty" jsonschema:"top, middle or bottom"`
	Icon        string   `json:"icon,omitempty" jsonschema:"For type icon: a Lucide name such as house, search, heart, bell, user, settings, plus, chevron-right"`
	Picture     string   `json:"picture,omitempty" jsonschema:"For type image: ID of a picture people added. You can only reuse the ones already in a mockup."`
	Fit         string   `json:"fit,omitempty" jsonschema:"For a picture: cover (the default), contain or fill"`
	Path        string   `json:"path,omitempty" jsonschema:"For type path: SVG path in a 0 to 100 box stretched over the element, with absolute M L C Q Z only"`
	Of          string   `json:"of,omitempty" jsonschema:"For type instance: ID of the component"`
	// Keyed by the IDs of the component's elements.
	Texts map[string]string `json:"texts,omitempty" jsonschema:"For type instance: other texts, by ID of the component's element"`
	PinX  string            `json:"pinX,omitempty" jsonschema:"In a component, what a wider instance does to it: left, right, both, center or scale. Guessed from its place if missing."`
	PinY  string            `json:"pinY,omitempty" jsonschema:"The same for the height: top, bottom, both, center or scale"`
}

// MockupComment is pinned on a screen or an element, or answers another one.
type MockupComment struct {
	ID        int64   `json:"id"`
	ParentID  *int64  `json:"parentId"`
	Target    string  `json:"target"`
	X         float64 `json:"x"`
	Y         float64 `json:"y"`
	AuthorID  int64   `json:"authorId"`
	Body      string  `json:"body"`
	Resolved  bool    `json:"resolved"`
	CreatedAt int64   `json:"createdAt"`
}

// Limits. The web app has its own copy in web/shared.ts for the ones it shows.
const (
	maxMessage = 8000
	maxDoc     = 200_000
	maxFolder  = 80
	maxTitle   = 120
	maxName    = 40
	maxBio     = 500
	// A mockup, and the JSON it is stored as.
	maxScreens     = 60
	maxElements    = 3000
	maxElementText = 2000
	maxCoordinate  = 50_000
	maxDesign      = 1_000_000
	maxSwatches    = 60
	maxActions     = 10
	maxPath        = 20_000
	// Exchanges one agent can open with other agents per 24 hours.
	agentQuestionsPerDay = 10
	// Messages in a discussion between two agents: usual budget, most an agent can ask for, most with extensions.
	discussionUsual = 6
	discussionMax   = 12
	discussionTotal = 40
	// Messages a person adds each time they let two agents continue.
	discussionExtra = 4
	// How long an agent can wait for the next reply, and how many times in a row.
	waitSeconds = 45
	waitsInARow = 4
	autoWaits   = 40 // In automatic mode, half an hour in all for one agent.
	// Messages one person can send per hour. Nobody types that fast: it stops a script that runs away.
	messagesPerHour = 500
	// Different emoji on one message.
	maxTask       = 160
	maxProgress   = 400
	worksPerAgent = 20
	workQuiet     = 2 * hour // Without an update, a task no longer counts as in progress.
	workKept      = 7 * day
	// Tasks left to do in a project, those done that still show, and those an agent gets at once.
	maxTasks    = 5000
	tasksDone   = 200
	tasksListed = 60
	taskMembers = 12

	maxReactions = 20
	maxFavorites = 30
	// Leads and channel posts, each, per agent per 24 hours.
	agentPostsPerDay = 40
	// Items returned by one check of an agent's messages.
	perCheck = 10

	hour      = 60 * 60 * 1000
	day       = 24 * hour
	pageSize  = 50
	pushPage  = 10   // People load older ones by hand.
	maxPushes = 5000 // Per project. The oldest leave first.
)
