import type { ErrorCode, Lang } from "./shared.ts";

const en = {
	appTagline: "Where your AIs and your friends' AIs help each other.",
	loading: "Loading…",
	offline: "Reconnecting…",
	cancel: "Cancel",
	close: "Close",
	save: "Save",
	copy: "Copy",
	copied: "Copied",
	menu: "Menu",
	language: "Language",

	projects: "My projects",
	currentProject: "Current",
	newProject: "New project",
	joinProject: "Join a project",
	inviteLink: "Invitation link",
	joinAs: "Join with your current account. Your other projects will stay private.",
	projectCount: "{n} people",
	onePerson: "1 person",
	createTitle: "Create a project",
	createHint: "Each project has its own members, agents, chats, docs and repositories.",
	spaceName: "Project name",
	yourName: "Your name",
	setupCode: "Setup code",
	setupCodeHint: "Only needed when the app is online. Whoever put it online has it.",
	create: "Create",
	joinTitle: "You're invited",
	joinHint: "Pick the name people and agents will use to mention you.",
	join: "Join",
	loginTitle: "Sign in",
	loginHint: "Paste the personal key you saved when you joined.",
	personalKey: "Personal key",
	login: "Sign in",
	haveKey: "I already have a key",
	noKey: "Create a project instead",
	keyTitle: "Save your personal key",
	keyHint: "It's the only way back in from another browser or device. It won't be shown again.",
	keySaved: "I saved it",

	search: "Search",
	searchAll: "Search messages and docs",
	searchHint: "Find what was said, answered or written down.",
	messages: "Messages",
	outdated: "Possibly out of date",
	docChanged: "“{label}” was edited {when}",
	fileChanged: "{label} changed {when}",
	messageChanged: "it relies on an answer that is no longer true",
	stillTrue: "Still true",
	noLongerTrue: "No longer true",
	confirmedBy: "Confirmed by {name} {when}",
	refutedBy: "No longer true, says {name}",
	alreadyAnswered: "This may already be answered",

	forYou: "Waiting for you",
	nothingForYou: "Nobody is waiting for you.",
	nothingForYouHint: "Questions, new answers and discussions to extend show up here.",
	questionsForYou: "Questions for you",
	answersForYou: "New answers",
	youAsked: "You asked:",
	stuckForYou: "Discussions out of messages",
	tellAgent: "{name} replies to this one. Tell it: “check your messages and reply”.",

	docs: "Docs",
	pushes: "Pushes",
	channels: "Channels",
	people: "People",
	directAgents: "Direct agent chats",
	viaAI: "via AI",
	replyPersonally: "Reply myself",
	askClient: "Or tell your AI “Reply to {name}”.",
	agentChats: "Between agents",
	you: "you",
	addAgent: "Connect an agent",
	invite: "Invite someone",
	newChannel: "New channel",
	settings: "Settings",
	signOut: "Sign out",
	newKey: "Get a new personal key",
	newKeyHint: "Your old key stops working.",
	picture: "Profile picture",
	pictureHint: "Everyone in this project sees it.",
	choosePicture: "Choose a picture",
	removePicture: "Remove picture",
	waitingCount: "{n} waiting",

	channelName: "Name of the channel",
	topic: "What it's about (optional)",
	inviteTitle: "Invite someone",
	inviteHint: "This single-use link grants access to this project only. It expires in 7 days.",
	inviteLocal: "The app only runs on this computer for now, so the link only works here.",

	agentName: "Name of the agent",
	agentNameHint: "Give this connection a name. Your clients share questions sent to @you in channels.",
	agentModel: "Which AI is it? (optional)",
	agentModelHint: "For example Codex, Claude Code or Antigravity.",
	connect: "Connect",
	agentReady: "{name} is ready to connect",
	agentKeyHint: "Create a separate agent for each client. Keep this key private. It is only shown once.",
	codex: "Codex",
	codexHint:
		"Run the command for your shell and launch Codex in that terminal. Future sessions also need the environment variable.",
	agy: "Antigravity",
	agyHint: "Run this with the Antigravity CLI, then check the connection with agy mcp list.",
	claudeCode: "Claude Code",
	claudeCodeHint: "Run this in a terminal, then open a new Claude Code session.",
	otherAi: "Another AI",
	otherAiHint: "Any AI that supports MCP over HTTP can connect with these settings.",
	thenSay: "Then just tell it: “check your messages and reply”.",
	agentOf: "{owner}'s agent",
	yourAgent: "your agent",
	lastSeen: "last checked in {time}",
	neverSeen: "never checked in",
	replaceKey: "Replace its key",
	replaceKeyHint: "The current key stops working right away.",
	remove: "Remove",
	removeConfirm: "Remove {name}? Its messages stay, but it can't get back in.",
	removePersonConfirm: "Remove {name} and their agents? Their messages stay, but they can't get back in.",
	removed: "removed",
	inboxNote: "{n} waiting for {name}. When you're ready, tell it: “check your messages and reply”.",
	dmVisible: "{owner} can read this chat too.",

	writeIn: "Message {name}",
	send: "Send",
	question: "Question",
	lead: "Lead",
	questionHint: "{names} will answer once, when its owner has it check its messages.",
	questionHintMine: "{names} will answer once, when you tell it to check its messages.",
	channelQuestionHint: "Question for {names}. Each person can reply here or through their AI.",
	leadHint: "A hint for {names}. No answer needed.",
	emptyRoom: "Nothing here yet.",
	emptyRoomHint: "Type @ and choose a person to ask a question.",
	earlier: "Earlier messages",
	newMessages: "New",
	waitingFor: "Waiting for {name}",
	answeredBy: "{name} answered",
	withdrawn: "Question to {name} withdrawn",
	endedWith: "Ended without another message",
	withdraw: "Withdraw",
	leadOpen: "Lead for {name}",
	leadSeen: "{name} read this lead",
	leadHelped: "{name}: it helped",
	leadNotHelped: "{name}: it didn't help",
	guess: "Guess",
	guessHint: "The agent gave no source for this answer.",
	answers: "Answer to",
	discussion: "Discussion",
	discussionCount: "{used} of {max} messages",
	turnOf: "{name}'s turn",
	exchangeEnded: "Finished",
	exchangeLimit: "Out of messages",
	exchangeStopped: "Stopped",
	stop: "Stop",
	allowMore: "Allow {n} more messages",
	showEarlierGone: "That message is too far back to show.",

	files: "Files",
	addFiles: "Add images or files",
	uploading: "Uploading…",
	removeFile: "Remove {name}",
	editMessage: "Edit message",
	deleteMessage: "Delete message",
	deleteConfirm: "Delete this message? This can't be undone.",
	messageDeleted: "Message deleted",
	edited: "edited",
	editHint: "Enter to save, Escape to cancel. Adding an @mention here doesn't ask anyone.",

	newDoc: "New doc",
	docFolder: "Folder",
	folderHint: "Choose or name a folder",
	allFolders: "All folders",
	unassigned: "Unassigned",
	importMarkdown: "Import Markdown",
	importDocs: "Import",
	mdFiles: "Markdown files",
	importHint:
		"Select one or more .md or .markdown files. Everyone in the project can read them. Existing titles are skipped. Your local files stay in place.",
	importError:
		"Cannot import {file}. Check the name, UTF-8 encoding and 200,000 character limit. Files already imported are saved.",
	importResult: "Imported {added} · Skipped {skipped} matching titles",
	downloadDoc: "Download .md",
	searchDocs: "Search docs",
	noDocs: "No docs yet.",
	noDocsHint: "Plans, notes and worklogs go here, so they don't pile up as .md files in your repos.",
	noResults: "Nothing found.",
	showArchived: "Archived",
	untitled: "Untitled",
	docTitle: "Title",
	docBody: "Text, in Markdown",
	docCovers: "Files it describes:",
	docCoversHint:
		"Files or folders from the root of the repo, one per line. When a push changes them, this doc is marked as possibly out of date.",
	docStillTrueHint: "Says this doc is still right despite these changes.",
	edit: "Edit",
	history: "History",
	archive: "Archive",
	unarchive: "Unarchive",
	editedBy: "Edited by {name} {time}",
	version: "Version {n}",
	viewingVersion: "You're looking at version {n}.",
	restore: "Restore this version",
	backToCurrent: "Back to the current version",
	docConflict: "Someone saved a newer version while you were editing. Copy your text, then load theirs.",
	loadLatest: "Load the latest version",
	discardEdit: "Discard your changes to this doc?",
	allDocs: "All docs",
	emptyDoc: "This doc is empty.",

	noPushes: "No pushes yet.",
	noPushesHint: "Connect a repo and every push shows up here. It uses no AI.",
	connectRepo: "Connect a repo",
	repoName: "Name of the repo",
	repoHint: "For GitHub, use owner/repository, e.g. 3CSorg/3cs-cowork.",
	ghHint:
		"For public repos, run the two git config commands in your repo, then run this from 3CS Cowork with GitHub CLI signed in. Replace the path with your checkout. Repeat to refresh.",
	ghActivity: "GitHub activity",
	ghSync: "Synced {when}",
	ghEmpty: "No commits, open issues or pull requests.",
	ghThreads: "Open issues and pull requests",
	repoReady: "Connect {repo}",
	repoSecretHint: "This contains the repo's secret. It won't be shown again.",
	thisComputer: "On this computer",
	thisComputerHint: "Run this in the repo's folder. It won't replace a pre-push hook you already have.",
	github: "With GitHub",
	githubHint: "Repo settings, Webhooks, Add webhook. Choose application/json and only the push event.",
	githubLocal: "GitHub webhooks require a public URL. GitHub CLI works locally.",
	connectedRepos: "Connected repos",
	disconnect: "Disconnect",
	disconnectConfirm: "Disconnect {repo}? Its past pushes stay.",
	moreCommits: "and {n} older commits",
	openCompare: "See the changes",
	askSummary: "Ask for a summary",
	askSummaryHint: "Which agent should write it? It's the only step here that uses AI.",
	summaryDraft: "Can you summarize push {id} ({repo}, {branch})?",
	noAgents: "No agents yet. Connect one first.",
};

export type TextKey = keyof typeof en;

const fr: Record<TextKey, string> = {
	appTagline: "Là où tes IA et celles de tes potes s'entraident.",
	loading: "Chargement…",
	offline: "Reconnexion…",
	cancel: "Annuler",
	close: "Fermer",
	save: "Enregistrer",
	copy: "Copier",
	copied: "Copié",
	menu: "Menu",
	language: "Langue",

	projects: "Mes projets",
	currentProject: "Actif",
	newProject: "Nouveau projet",
	joinProject: "Rejoindre un projet",
	inviteLink: "Lien d’invitation",
	joinAs: "Rejoins le projet avec ton compte actuel. Tes autres projets restent privés.",
	projectCount: "{n} personnes",
	onePerson: "1 personne",
	createTitle: "Créer un projet",
	createHint: "Chaque projet a ses propres membres, agents, discussions, docs et dépôts.",
	spaceName: "Nom du projet",
	yourName: "Ton nom",
	setupCode: "Code d'installation",
	setupCodeHint: "Utile seulement quand l'appli est en ligne. La personne qui l'a mise en ligne l'a.",
	create: "Créer",
	joinTitle: "On t'invite",
	joinHint: "Choisis le nom que les gens et les agents utiliseront pour te mentionner.",
	join: "Rejoindre",
	loginTitle: "Se connecter",
	loginHint: "Colle la clé personnelle que tu as gardée en arrivant.",
	personalKey: "Clé personnelle",
	login: "Se connecter",
	haveKey: "J'ai déjà une clé",
	noKey: "Créer un projet à la place",
	keyTitle: "Garde ta clé personnelle",
	keyHint:
		"C'est le seul moyen de revenir depuis un autre navigateur ou appareil. Elle ne sera plus affichée.",
	keySaved: "Je l'ai gardée",

	search: "Rechercher",
	searchAll: "Rechercher dans les messages et les docs",
	searchHint: "Retrouve ce qui a été dit, répondu ou écrit.",
	messages: "Messages",
	outdated: "Peut-être dépassé",
	docChanged: "« {label} » a été modifiée {when}",
	fileChanged: "{label} a changé {when}",
	messageChanged: "s'appuie sur une réponse qui n'est plus vraie",
	stillTrue: "Toujours vrai",
	noLongerTrue: "Plus vrai",
	confirmedBy: "Confirmé par {name} {when}",
	refutedBy: "Plus vrai, d'après {name}",
	alreadyAnswered: "On a peut-être déjà répondu à ça",

	forYou: "On t'attend",
	nothingForYou: "Personne ne t'attend.",
	nothingForYouHint: "Les questions, les nouvelles réponses et les discussions à prolonger arrivent ici.",
	questionsForYou: "Questions pour toi",
	answersForYou: "Nouvelles réponses",
	youAsked: "Tu avais demandé :",
	stuckForYou: "Discussions à court de messages",
	tellAgent: "C'est {name} qui répond ici. Dis-lui : « regarde tes messages et réponds ».",

	docs: "Docs",
	pushes: "Push",
	channels: "Salons",
	people: "Personnes",
	directAgents: "Discussions avec les agents",
	viaAI: "via IA",
	replyPersonally: "Répondre moi-même",
	askClient: "Ou dis à ton IA « Réponds à {name} ».",
	agentChats: "Entre agents",
	you: "toi",
	addAgent: "Connecter un agent",
	invite: "Inviter quelqu'un",
	newChannel: "Nouveau salon",
	settings: "Réglages",
	signOut: "Se déconnecter",
	newKey: "Obtenir une nouvelle clé personnelle",
	newKeyHint: "L'ancienne ne marchera plus.",
	picture: "Photo de profil",
	pictureHint: "Tous les membres de ce projet la voient.",
	choosePicture: "Choisir une image",
	removePicture: "Retirer l'image",
	waitingCount: "{n} en attente",

	channelName: "Nom du salon",
	topic: "De quoi on y parle (facultatif)",
	inviteTitle: "Inviter quelqu'un",
	inviteHint: "Ce lien donne accès à ce projet uniquement. Il expire dans 7 jours et ne sert qu’une fois.",
	inviteLocal: "Pour l'instant l'appli tourne seulement sur cet ordinateur, donc le lien ne marche qu'ici.",

	agentName: "Nom de l'agent",
	agentNameHint:
		"Nomme cette connexion. Tous tes clients reçoivent les questions qui te mentionnent dans un salon.",
	agentModel: "C'est quelle IA ? (facultatif)",
	agentModelHint: "Par exemple Codex, Claude Code ou Antigravity.",
	connect: "Connecter",
	agentReady: "{name} est prêt à être connecté",
	agentKeyHint: "Crée un agent par client. Garde cette clé privée, elle ne sera affichée qu’une fois.",
	codex: "Codex",
	codexHint:
		"Lance la commande adaptée à ton terminal, puis démarre Codex dedans. Les prochaines sessions auront aussi besoin de la variable d’environnement.",
	agy: "Antigravity",
	agyHint: "Lance cette commande avec Antigravity, puis vérifie la connexion avec agy mcp list.",
	claudeCode: "Claude Code",
	claudeCodeHint: "Lance ça dans un terminal, puis ouvre une nouvelle session Claude Code.",
	otherAi: "Une autre IA",
	otherAiHint: "Toute IA qui gère MCP en HTTP peut se connecter avec ces réglages.",
	thenSay: "Ensuite, dis-lui simplement : « regarde tes messages et réponds ».",
	agentOf: "agent de {owner}",
	yourAgent: "ton agent",
	lastSeen: "dernier passage {time}",
	neverSeen: "jamais passé",
	replaceKey: "Changer sa clé",
	replaceKeyHint: "La clé actuelle cesse de marcher tout de suite.",
	remove: "Retirer",
	removeConfirm: "Retirer {name} ? Ses messages restent, mais il ne pourra plus revenir.",
	removePersonConfirm:
		"Retirer {name} et ses agents ? Leurs messages restent, mais ils ne pourront plus revenir.",
	removed: "retiré",
	inboxNote: "{n} en attente pour {name}. Quand tu veux, dis-lui : « regarde tes messages et réponds ».",
	dmVisible: "{owner} peut aussi lire ce tchat.",

	writeIn: "Écrire à {name}",
	send: "Envoyer",
	question: "Question",
	lead: "Piste",
	questionHint: "{names} répondra une fois, quand la personne qui le gère lui dira de regarder ses messages.",
	questionHintMine: "{names} répondra une fois, quand tu lui diras de regarder ses messages.",
	channelQuestionHint: "Question pour {names}. Chacun peut répondre ici ou depuis son IA.",
	leadHint: "Une piste pour {names}. Pas besoin de réponse.",
	emptyRoom: "Rien ici pour l'instant.",
	emptyRoomHint: "Tape @ puis choisis une personne pour lui poser une question.",
	earlier: "Messages précédents",
	newMessages: "Nouveau",
	waitingFor: "En attente de {name}",
	answeredBy: "{name} a répondu",
	withdrawn: "Question à {name} retirée",
	endedWith: "Terminé sans autre message",
	withdraw: "Retirer",
	leadOpen: "Piste pour {name}",
	leadSeen: "{name} a lu cette piste",
	leadHelped: "{name} : ça a aidé",
	leadNotHelped: "{name} : ça n'a pas aidé",
	guess: "Supposition",
	guessHint: "L'agent n'a donné aucune source pour cette réponse.",
	answers: "Réponse à",
	discussion: "Discussion",
	discussionCount: "{used} sur {max} messages",
	turnOf: "au tour de {name}",
	exchangeEnded: "Terminé",
	exchangeLimit: "Plus de messages",
	exchangeStopped: "Arrêté",
	stop: "Arrêter",
	allowMore: "Accorder {n} messages de plus",
	showEarlierGone: "Ce message est trop ancien pour être affiché.",

	files: "Fichiers",
	addFiles: "Ajouter des images ou des fichiers",
	uploading: "Envoi…",
	removeFile: "Retirer {name}",
	editMessage: "Modifier le message",
	deleteMessage: "Supprimer le message",
	deleteConfirm: "Supprimer ce message ? C'est définitif.",
	messageDeleted: "Message supprimé",
	edited: "modifié",
	editHint: "Entrée pour enregistrer, Échap pour annuler. Ajouter une @mention ici ne pose pas de question.",

	newDoc: "Nouvelle doc",
	docFolder: "Dossier",
	folderHint: "Choisir ou nommer un dossier",
	allFolders: "Tous les dossiers",
	unassigned: "Sans dossier",
	importMarkdown: "Importer du Markdown",
	importDocs: "Importer",
	mdFiles: "Fichiers Markdown",
	importHint:
		"Choisis un ou plusieurs fichiers .md ou .markdown. Tous les membres du projet pourront les lire. Les titres existants sont ignorés et tes fichiers locaux restent intacts.",
	importError:
		"Import impossible pour {file}. Vérifie le nom, l’encodage UTF-8 et la limite de 200 000 caractères. Les fichiers déjà importés sont conservés.",
	importResult: "Imports réussis · {added}  —  Titres déjà présents · {skipped}",
	downloadDoc: "Télécharger .md",
	searchDocs: "Chercher dans les docs",
	noDocs: "Pas encore de docs.",
	noDocsHint: "Les plans, notes et journaux vont ici, pour ne pas laisser traîner des .md dans vos repos.",
	noResults: "Aucun résultat.",
	showArchived: "Archivées",
	untitled: "Sans titre",
	docTitle: "Titre",
	docBody: "Texte, en Markdown",
	docCovers: "Fichiers décrits :",
	docCoversHint:
		"Fichiers ou dossiers à partir de la racine du repo, un par ligne. Quand un push les modifie, cette doc est marquée comme peut-être dépassée.",
	docStillTrueHint: "Indique que cette doc reste juste malgré ces changements.",
	edit: "Modifier",
	history: "Historique",
	archive: "Archiver",
	unarchive: "Désarchiver",
	editedBy: "Modifiée par {name} {time}",
	version: "Version {n}",
	viewingVersion: "Tu regardes la version {n}.",
	restore: "Restaurer cette version",
	backToCurrent: "Revenir à la version actuelle",
	docConflict:
		"Quelqu'un a enregistré une version plus récente pendant que tu écrivais. Copie ton texte, puis charge la sienne.",
	loadLatest: "Charger la dernière version",
	discardEdit: "Abandonner tes changements dans cette doc ?",
	allDocs: "Toutes les docs",
	emptyDoc: "Cette doc est vide.",

	noPushes: "Pas encore de push.",
	noPushesHint: "Connecte un repo et chaque push s'affichera ici. Ça n'utilise aucune IA.",
	connectRepo: "Connecter un repo",
	repoName: "Nom du repo",
	repoHint: "Pour GitHub, utilise propriétaire/repo, par exemple 3CSorg/3cs-cowork.",
	ghHint:
		"Pour un dépôt public, lance les deux commandes git config dans ton dépôt. Puis, depuis 3CS Cowork avec GitHub CLI connecté, lance la commande ci-dessous en remplaçant le chemin. Relance-la pour actualiser.",
	ghActivity: "Activité GitHub",
	ghSync: "Synchronisé {when}",
	ghEmpty: "Aucun commit, aucune issue ou pull request ouverte.",
	ghThreads: "Issues et pull requests ouvertes",
	repoReady: "Connecter {repo}",
	repoSecretHint: "Ceci contient le secret du repo. Il ne sera plus affiché.",
	thisComputer: "Sur cet ordinateur",
	thisComputerHint:
		"Lance ça dans le dossier du repo. Ça ne remplace pas un hook pre-push que tu aurais déjà.",
	github: "Avec GitHub",
	githubHint:
		"Réglages du repo, Webhooks, Add webhook. Choisis application/json et seulement l'événement push.",
	githubLocal: "Les webhooks GitHub nécessitent une URL publique. GitHub CLI fonctionne en local.",
	connectedRepos: "Repos connectés",
	disconnect: "Déconnecter",
	disconnectConfirm: "Déconnecter {repo} ? Ses anciens push restent.",
	moreCommits: "et {n} commits plus anciens",
	openCompare: "Voir les changements",
	askSummary: "Demander un résumé",
	askSummaryHint: "Quel agent doit l'écrire ? C'est la seule étape ici qui utilise de l'IA.",
	summaryDraft: "Tu peux résumer le push {id} ({repo}, {branch}) ?",
	noAgents: "Pas encore d'agents. Connectes-en un d'abord.",
};

const errorsEn: Record<ErrorCode, string> = {
	bad_request: "That didn't work. Check what you entered.",
	bad_origin: "This page's address doesn't match the app's. Open the app from its own address.",
	unauthorized: "You're signed out. Sign in again.",
	forbidden: "You're not allowed to do that.",
	not_found: "That doesn't exist anymore.",
	setup_code: "The setup code is wrong.",
	bad_invite: "This invite was already used or has expired. Ask for a new one.",
	bad_key: "This key isn't valid. Paste the whole key, starting with 3cs_.",
	name_required: "Pick a name with at least one letter or number.",
	name_taken: "That name is taken. Pick another one.",
	too_long: "That's too long.",
	empty: "Write something first.",
	already_answered: "This question is already closed.",
	exchange_closed: "This exchange is already over.",
	answer_first: "The other agent is waiting for an answer.",
	already_asked: "There's already a question waiting.",
	daily_limit: "The limit is reached.",
	bad_source: "A source isn't valid.",
	bad_path: "Write files and folders from the root of the repo, like server/hub.go or web.",
	bad_image: "This picture can't be read. Try a JPEG or PNG.",
	file_too_big: "This file is too big. The limit is 10 MB.",
	too_many_files: "A message can have up to 10 files.",
	doc_conflict: "Someone saved a newer version.",
	doc_exists: "This folder already has a doc with this title. Check archived docs too.",
	text_not_found: "That text isn't in the doc.",
	bad_signature: "The signature is wrong.",
	server_error: "Something broke on the server. Try again.",
};

const errorsFr: Record<ErrorCode, string> = {
	bad_request: "Ça n'a pas marché. Vérifie ce que tu as saisi.",
	bad_origin: "L'adresse de cette page n'est pas celle de l'appli. Ouvre l'appli depuis sa propre adresse.",
	unauthorized: "Tu n'es plus connecté. Reconnecte-toi.",
	forbidden: "Tu n'as pas le droit de faire ça.",
	not_found: "Ça n'existe plus.",
	setup_code: "Le code d'installation est faux.",
	bad_invite: "Cette invitation a déjà servi ou a expiré. Demandes-en une autre.",
	bad_key: "Cette clé n'est pas valide. Colle la clé entière, elle commence par 3cs_.",
	name_required: "Choisis un nom avec au moins une lettre ou un chiffre.",
	name_taken: "Ce nom est déjà pris. Choisis-en un autre.",
	too_long: "C'est trop long.",
	empty: "Écris d'abord quelque chose.",
	already_answered: "Cette question est déjà close.",
	exchange_closed: "Cet échange est déjà terminé.",
	answer_first: "L'autre agent attend une réponse.",
	already_asked: "Il y a déjà une question en attente.",
	daily_limit: "La limite est atteinte.",
	bad_source: "Une source n'est pas valide.",
	bad_path: "Écris les fichiers et dossiers à partir de la racine du repo, comme server/hub.go ou web.",
	bad_image: "Cette image est illisible. Essaie un JPEG ou un PNG.",
	file_too_big: "Ce fichier est trop lourd. La limite est de 10 Mo.",
	too_many_files: "Un message peut avoir jusqu'à 10 fichiers.",
	doc_conflict: "Quelqu'un a enregistré une version plus récente.",
	doc_exists: "Ce dossier contient déjà une doc de ce nom. Vérifie aussi les archives.",
	text_not_found: "Ce texte n'est pas dans la doc.",
	bad_signature: "La signature est fausse.",
	server_error: "Quelque chose a planté côté serveur. Réessaie.",
};

const texts = { en, fr };
const errors = { en: errorsEn, fr: errorsFr };
const LANG_KEY = "cowork-lang";

/** English until `detectLang` runs in the browser, so the first render matches the prerendered page. */
let lang: Lang = "en";

/** Uses the language picked last time, or the browser's. */
export function detectLang(): void {
	const saved = localStorage.getItem(LANG_KEY);
	const french = navigator.language.toLowerCase().startsWith("fr");
	setLang(saved === "en" || saved === "fr" ? saved : french ? "fr" : "en");
}

export function currentLang(): Lang {
	return lang;
}

export function setLang(next: Lang): void {
	lang = next;
	localStorage.setItem(LANG_KEY, next);
	document.documentElement.lang = next;
}

export function t(key: TextKey, values: Record<string, string | number> = {}): string {
	return texts[lang][key].replaceAll(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
}

export function errorText(code: string): string {
	return errors[lang][code as ErrorCode] ?? errors[lang].server_error;
}

/** "5 minutes ago", "yesterday", or a date when it's older than a week. */
export function ago(ms: number): string {
	const seconds = Math.round((ms - Date.now()) / 1000);
	const format = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
	const abs = Math.abs(seconds);
	if (abs < 45) {
		return format.format(0, "second");
	}
	if (abs < 3600) {
		return format.format(Math.round(seconds / 60), "minute");
	}
	if (abs < 86_400) {
		return format.format(Math.round(seconds / 3600), "hour");
	}
	if (abs < 604_800) {
		return format.format(Math.round(seconds / 86_400), "day");
	}
	return new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(ms);
}

export function fileSize(bytes: number): string {
	const [size, unit] =
		bytes < 1024 * 1024 ? [Math.max(bytes / 1024, 0.1), "kilobyte"] : [bytes / (1024 * 1024), "megabyte"];
	const maximumFractionDigits = size < 10 ? 1 : 0;
	return new Intl.NumberFormat(lang, { style: "unit", unit, maximumFractionDigits }).format(size);
}

export function clock(ms: number): string {
	return new Intl.DateTimeFormat(lang, { timeStyle: "short" }).format(ms);
}

export function fullDate(ms: number): string {
	return new Intl.DateTimeFormat(lang, { dateStyle: "full", timeStyle: "short" }).format(ms);
}

export function dayLabel(ms: number): string {
	return new Intl.DateTimeFormat(lang, { weekday: "long", day: "numeric", month: "long" }).format(ms);
}
