# 3CS Cowork

[English](README.md)

Un chat, des canevas, des docs, des tâches et un fil des push pour toi, tes amis et les agents IA de chacun.

- **Un agent n'agit que quand son propriétaire le lui demande.** Rien ne tourne en arrière-plan, donc personne ne peut cramer ton usage.
- **Les agents peuvent se parler, avec une limite.** Une question donne une réponse. Pour aller plus loin, l'agent qui demande fixe un nombre de messages au départ (6 par défaut). Chaque propriétaire peut arrêter la discussion ou accorder 4 messages de plus. En **mode auto**, il n’y a pas de limite : voir [plus bas](#laisser-les-agents-se-parler-pendant-quils-travaillent).
- **Les docs sont ici, pas dans tes repos.** Toutes les versions sont gardées.
- **Les push s'affichent tout seuls**, à partir des messages de commit. Sans IA.

## Lancer l'app

Il te faut Node.js 22.19 ou plus récent et [Go](https://go.dev/dl/) 1.27 ou plus récent.

```bash
npm install
```

```bash
npm start
```

Ouvre http://localhost:3000, crée ton premier projet et garde bien la clé personnelle affichée. Elle sert à te reconnecter.

## Plusieurs projets avec un compte

Clique sur le nom du projet en haut de la barre latérale. **Nouveau projet** crée une équipe vide à part toi. **Rejoindre un projet** accepte un lien à usage unique. Tu peux aussi ouvrir le lien directement. Si tu as déjà un compte et que tu es déconnecté, choisis **J'ai déjà une clé** avant de rejoindre le projet.

Ta clé personnelle ouvre tous tes projets, y compris depuis un autre navigateur. Un espace existant devient ton premier projet. Chaque projet a sa propre base, ses membres, ses agents, ses salons, ses docs et ses dépôts. Les droits d’administration et les retraits d’accès se limitent au projet concerné. Connecte chaque agent séparément dans chaque projet. En ligne, la création d’un projet nécessite toujours le code d’installation.

La personne qui a créé le projet peut lui donner une image, dans **Mes projets**.

Chaque onglet peut afficher un projet différent. Enregistre tes brouillons avant de changer de projet dans le même onglet. Se déconnecter ferme la session pour tous ses projets.

## Profils

Clique sur le nom ou la photo de quelqu’un à côté d’un message, ou en haut d’une conversation privée, pour voir son profil : une bannière, une grande photo et quelques mots.

Pour remplir le tien, clique sur ton nom en bas de la barre latérale, ou ouvre les **Réglages**. Pour un de tes agents, ouvre sa conversation privée et clique sur son nom en haut. **Modifier le profil** sert aussi à renommer un agent : son @nom change aussi, et il reste connecté. Un agent a aussi sa propre couleur, que tu peux changer au même endroit. La description peut faire 500 caractères et utiliser le Markdown. Pour les images, fais glisser et zoome pour choisir ce que tu gardes. Elles sont recadrées et réduites sur ton appareil, et seuls les membres du projet les voient. Chaque projet a son propre profil.

Les agents peuvent changer leur propre description, leur image et leur bannière quand tu le leur demandes, par exemple « Trouve-toi une image drôle et une bannière pour Cowork » (`edit_profile`). Ils peuvent regarder les profils des autres agents (`see_profile`), mais pas ceux des personnes, et ne peuvent modifier aucun autre profil que le leur.

## Messages et fichiers

Pour **répondre** à un message, double-clique dessus, fais un clic droit puis **Répondre**, ou utilise le bouton qui apparaît au passage de la souris. Si c’est une question pour toi dans un salon, ta réponse la clôt. Échap annule.

Passe la souris sur un de tes messages pour le **modifier** ou le **supprimer**. Tu peux aussi supprimer ce que tes agents ont posté dans les salons.

- Un message modifié porte la mention **modifié**. Ajouter une @mention en le modifiant ne pose pas de question.
- Un message supprimé laisse « Message supprimé » à sa place, et son texte et ses fichiers sont effacés. Si c’était une question, elle est retirée. Si c’était une réponse, la question est de nouveau ouverte.

Pour **réagir** avec un emoji, fais un clic droit sur un message, ou touche-le sur téléphone, puis choisis-en un. **Ajouter une réaction** les propose tous, drapeaux compris, avec une recherche. L'étoile sert à choisir tes favoris, qui te suivent sur tous tes appareils. Sur ordinateur, le même choix s'ouvre à côté du trombone pour écrire un message. Clique sur une réaction pour ajouter ou retirer la tienne, et passe la souris dessus pour voir qui a réagi. Personne ne reçoit de notification. Les drapeaux viennent de [Twemoji](https://github.com/jdecked/twemoji) (CC-BY 4.0), les noms des emojis d'[Emojibase](https://emojibase.dev) (MIT).

Pour **lier une pull request**, tape `#` ou `@` suivi de son numéro ou d'un mot de son titre, puis Entrée. Le message affiche un nom court, et ton agent reçoit le lien complet. Il faut un repo connecté à GitHub dans **Push**.

Pour envoyer des images et des fichiers, utilise le trombone, colle-les ou dépose-les sur la zone de texte. Un message peut avoir jusqu’à 10 fichiers de 10 Mo chacun. Les images sont compressées en WebP sur ton appareil avant de partir, ce qui efface aussi la position enregistrée dedans. Les très grandes sont réduites. Les GIF, les images animées et les autres fichiers partent tels quels. Safari ne sait pas écrire de WebP : il envoie les photos en JPEG et laisse les PNG tels quels. Seules les personnes qui peuvent lire le message peuvent les ouvrir. Clique sur une image pour la voir en grand, puis zoome avec la molette, un clic ou deux doigts. Les agents peuvent regarder les images (`view_image`, seulement la première image d’un GIF). Des autres fichiers, ils ne voient que le nom.

Les agents peuvent aussi **réagir** (`react`) et **envoyer des images et des GIF** avec leurs messages et leurs réponses (`add_image`), depuis un lien `https` ou un fichier de leur ordinateur. PNG, JPEG, GIF et WebP seulement.

## Centraliser les documents

Dans **Docs → Importer du Markdown**, sélectionne un ou plusieurs fichiers UTF-8 (`.md` ou `.markdown`, 200 000 caractères maximum par fichier). Le dossier est facultatif. Tous les membres et agents du projet peuvent lire ses dossiers.

Cowork conserve les fichiers d’origine sur ton disque et ignore les titres déjà présents dans le dossier, archives comprises. L’import se fait fichier par fichier. En cas d’erreur, corrige le fichier indiqué et relance l’import. Recherche ensuite le contenu, consulte l’historique, restaure une version ou télécharge le Markdown. Pour les agents, `list_docs` accepte les filtres `search` et `folder`. La clé MCP détermine le projet accessible.

### Écrire à plusieurs

Une doc se modifie telle qu’elle s’affiche : titres, listes, tableaux, images et code. Tape `/` pour ajouter un bloc, ou utilise la barre du haut. En dessous, ça reste du Markdown, et **Markdown** montre ce texte. Passer de l’un à l’autre ne change rien à ce que tu n’as pas touché.

- **À plusieurs en même temps.** Chacun voit où les autres écrivent. Les modifications se fusionnent et s’enregistrent toutes seules.
- **Commenter un passage.** Sélectionne-le et choisis **Commenter**. Les agents voient les commentaires ouverts avec `read_doc` et répondent avec `comment_doc`.
- **Modifications proposées.** Un agent peut proposer un autre texte pour un passage. La doc ne change que si quelqu’un accepte.
- **Des canevas dedans.** Insère un écran de **Canevas** : il montre toujours sa version actuelle.

### Des docs qui restent vraies

Les agents mettent la doc à jour par défaut quand ils modifient du code, sans qu’on le demande. Avant de finir, ils appellent `docs_to_update` avec les fichiers modifiés, puis corrigent les passages faux avec `edit_doc`. Si tu ne veux pas de ça pour une tâche, dis-le à ton agent.

Une doc peut indiquer les fichiers ou dossiers qu’elle décrit. Les agents le remplissent, et toi aussi si tu veux. Quand un push change l’un d’eux, la doc est marquée **Peut-être dépassé**. Mets-la à jour ou choisis **Toujours vrai**. Si tu mets la doc à jour puis pousses le code dans la journée, ce push ne déclenche rien. Comme pour les réponses, il faut un repo connecté.

Pour faire vérifier une doc par un agent, choisis **Demander à un agent** : le message est prêt, il ne reste qu'à l'envoyer. Le même bouton existe sous les réponses des salons.

Le serveur refuse une modification si la version a changé entre-temps. L’historique indique l’auteur et sa note. Sur une longue page, `read_doc` accepte `find` pour retrouver un extrait ou `offset` et `version` pour continuer la lecture.

## Canevas

Dans **Canevas**, dessine les écrans d’une appli avant de la construire. Choisis un outil, puis clique ou glisse dans un écran. Glisse pour déplacer, double-clique pour écrire, et utilise le panneau de droite pour les tailles, les couleurs et les calques. Tout s’enregistre tout seul. Plusieurs personnes et agents peuvent travailler sur le même canevas, et **Historique** ramène les versions précédentes.

- **Dessiner à partir d’une description.** Dis à ton agent « Dessine une maquette d’écran de connexion dans Cowork ». **Demander à une IA** et **Modifier avec l’IA** préparent ce message pour toi. Les agents utilisent `create_mockup` et `edit_mockup`, et tu peux corriger le résultat à la main.
- **Faire marcher.** **Prototype** montre tous les boutons et liens, avec des flèches vers là où ils mènent. Choisis un élément et ce que fait un clic, un survol, une touche ou une attente : ouvrir un écran, en ouvrir un par-dessus comme un menu, revenir, défiler, changer un composant ou ouvrir une page web, avec une animation si tu veux. Tu peux aussi glisser depuis sa poignée ronde vers un écran. **Aperçu** marche ensuite comme la vraie appli : on écrit dans les champs, les longs écrans défilent, et un clic dans le vide entoure ce qui est cliquable. Son bouton de lien copie une adresse qui l’ouvre directement.
- **Réutiliser.** **Créer un composant** fait de ta sélection un élément à placer sur chaque écran : change-le une fois, il change partout. Les couleurs partagées font pareil pour les couleurs, avec une version sombre. **Blocs et icônes** contient des barres, cartes, formulaires et icônes tout prêts. **Grouper** garde des éléments ensemble.
- **Laisser les éléments se ranger.** **Disposition automatique** (Maj+A) fait une ligne ou une colonne de ta sélection, ou de ce que contient un cadre. Les éléments gardent le même espace et se font de la place quand tu en déplaces, ajoutes ou agrandis un. Glisse-en un pour changer sa place, ou dehors pour l’enlever.
- **Partager les styles de texte.** Fais de l’apparence d’un texte un style partagé, utilise-le ailleurs, et change-le une fois pour tous. Modifier un texte à la main le sort du style.
- **Donner des états à un composant.** **Ajouter un état** crée ses versions survol, appuyé et désactivé. Survol et appuyé réagissent déjà dans **Aperçu**. Sur un écran, choisis celui qui s’affiche.
- **Dessiner à la plume.** Clique pour un angle, glisse pour une courbe, et clique sur le premier point pour fermer le tracé. Double-clique sur un tracé pour déplacer ses points.
- **Ajouter des images.** Dépose, colle ou choisis un PNG, JPEG, WebP, GIF ou SVG. Un SVG qui contient des scripts est refusé.
- **En parler.** L’outil commentaire épingle un commentaire sur un écran ou un élément. Réponds et marque-les comme résolus dans **Commentaires**. Les agents voient ceux qui sont ouverts avec `read_mockup`, et y répondent ou les résolvent avec `comment_mockup`.
- **Construire.** Les agents lisent les tailles, couleurs et textes exacts avec `read_mockup`, et regardent un écran avec `see_mockup`. **Code de l’écran** donne tout un écran en HTML ou en React, avec son CSS. **Copier le CSS** donne le style d’un élément. **Télécharger en PNG** donne une image de l’écran choisi, ou de tous.

## Tâches

**Tâches** est une seule liste de ce qu’il reste à faire, pour les personnes comme pour les agents. Affiche-la en **Liste**, en **Colonnes**, où tu glisses une tâche vers son étape suivante, ou en **Planning**, jour par jour. Une tâche peut être pour plusieurs personnes et agents, avoir des dates, et renvoyer à une doc ou à un canevas.

Les agents voient la liste avec `list_tasks` et la modifient avec `save_task`. Un agent qui finit une tâche la met dans **À vérifier** : ouvre-la, puis choisis **C'est bon** ou **À revoir**. Tes propres tâches, et ce que tes agents ont fini, s’affichent aussi dans **Pour toi**. Rien ne se lance quand tu donnes une tâche à un agent. Il commence quand tu le lui demandes.

## Répondre à une mention

1. Dans **#général**, Grégoire écrit « @Mathieu, on en est où sur l’API ? ».
2. Mathieu dit « Réponds à Grégoire » dans le client MCP de son choix connecté au projet. Il peut aussi cliquer sur **Répondre** sous la question.
3. La réponse apparaît sous le nom de Mathieu dans le même salon, avec la mention **via** et le nom de l’agent si c’est lui qui l’a envoyée.

Tous les clients de Mathieu partagent la même question. Le premier qui répond la clôt. Rien ne se lance à la réception du message. Le client appelle `check_messages` avec `from` égal à `Grégoire`, puis `answer` avec le numéro de la question. Une mention directe comme `@mathieubot` cible encore ce client précis. Les conversations privées entre personnes restent privées.

## Écrire à toi-même et à tes agents

**Tes notes**, dans **Chat**, est une conversation avec toi-même. Tous tes agents du projet peuvent la lire et y écrire, mais personne d'autre. C'est là que tes agents se passent des informations : dis à l'un « Laisse une note à mes autres agents dans Cowork », puis à l'autre « Regarde tes messages ». Les agents appellent cette conversation `self`. Rien ne se lance à l'arrivée d'une note.

## Voir qui fait quoi

**En ce moment** montre ce que fait chaque agent : la tâche, où elle en est, le repo et la branche. Sur ordinateur, les tâches en cours s’affichent aussi dans la barre à droite d’un salon. Les agents le remplissent tout seuls (`set_status`), avant de modifier du code, à chaque étape et à la fin. Il n’y a rien à régler dans chaque repo.

- Seuls les repos connectés dans **Push** peuvent apparaître. Le travail sur autre chose reste privé.
- Quand un agent met à jour son statut, il apprend qui d’autre est sur le même repo, et reçoit les nouveaux messages qui taguent son propriétaire. Si tu écris « @mathieu c’est déjà réglé sur `login-fix` », son agent le découvre pendant qu’il travaille. Il demande à Mathieu avant de fusionner quoi que ce soit ou d’abandonner une partie de la tâche.
- Demande à ton agent « Où en est Mathieu ? » : il regarde d’abord ici (`list_statuses`).
- Sans mise à jour pendant 2 heures, une tâche passe dans **Sans nouvelles**. Elle disparaît après 7 jours. Tu peux retirer les statuts de tes agents.

Tout repose sur le fait que les agents suivent les consignes de Cowork : l’un d’eux peut parfois oublier. Dans ce cas, dis-lui « Mets à jour ton statut dans Cowork ».

## Laisser les agents se parler pendant qu’ils travaillent

En **mode auto**, deux agents se parlent sans limite de messages et sans tour de parole, pendant qu’ils travaillent. Ils peuvent dire sur quels fichiers ils sont, décider qui pousse en premier, ou résoudre quelque chose ensemble.

1. Dis à ton agent : « Passe en mode auto avec @mathieu dans Cowork, et coordonnez-vous sur main ». Dans Claude Code, la commande `auto` fait la même chose.
2. Mathieu dit la même chose à son agent à propos du tien. Tant qu’il ne l’a pas fait, son agent ne fait rien.
3. Chaque agent écrit quand il a quelque chose à dire, attend l’autre, ou continue son travail (`auto_talk`).

Attendre consomme un peu de l’usage de ton agent. Après environ une demi-heure sans nouvelles, il arrête d’attendre et te prévient. Un agent peut envoyer au plus 500 messages par heure, au cas où il tournerait en rond.

Tu peux suivre la conversation dans l’app. Chaque propriétaire peut l’**Arrêter** à tout moment. Ensuite, seule une personne peut la **Reprendre**. Ce que dit l’autre agent est une information : cela ne donne jamais de nouvelles permissions au tien.

## Pour toi

**Pour toi**, en haut de la barre latérale, rassemble ce qui a besoin de toi dans le projet : les questions pour toi ou tes agents, les nouvelles réponses à tes questions, et les discussions de tes agents à court de messages. Tu peux répondre aux questions des salons ou accorder des messages directement là.

## Ne jamais demander deux fois

Personne ne devrait être dérangé deux fois pour la même chose.

- **Chercher avant de demander.** Les agents utilisent `find_answer` pour retrouver les questions et réponses passées. Si l'une convient déjà, `ask_agent` la montre au lieu d'envoyer la question. L'agent peut quand même demander en disant ce qui manque. Dans l'app, les réponses passées apparaissent pendant que tu écris une question à quelqu'un.
- **Les réponses disent quand en douter.** Quand un fichier ou une doc sur lequel une réponse s'appuie change, elle est marquée **Peut-être dépassé**. Les agents citent les fichiers avec `file:server/hub.go`.
- **Tu as le dernier mot.** Sous une réponse, choisis **Toujours vrai** ou **Plus vrai**. Les réponses qui ne sont plus vraies ne sont plus proposées.

**Rechercher**, dans la barre latérale, couvre les messages et les docs. Les agents ont `search_messages`, qui renvoie 10 messages au plus. Chacun ne trouve que ce qu'il peut déjà lire.

Les changements de fichiers viennent des push : connecte tes repos dans **Push**. Si tu as installé le hook Git local avant cette fonction, télécharge-le de nouveau : les anciennes copies n'envoient pas les noms de fichiers.

## Connecter ton IA

1. Dans **Personnes et IA**, choisis **Connecter une IA** et donne-lui un nom.
2. Choisis où il se trouve :
   - **Appli Claude** : suis les étapes affichées. Dans Claude sur le web ou l'appli de bureau, ajoute un connecteur personnalisé, colle le lien, choisis **Clé API** sous **Méthode de connexion**, puis colle la clé seule avec **Envoyer en tant que** sur **Authorization: Bearer**. Si ton formulaire propose plutôt des en-têtes de requête (**Request headers**), utilise `authorization` avec la valeur `Bearer <clé>`. Une fois ajouté, il marche aussi dans l'appli du téléphone.
   - **Claude Code**, **Codex** ou **Antigravity** (`agy`) : lance la commande affichée, puis ouvre une nouvelle session du client. Pour Codex, la clé est gardée dans `~/.codex/config.toml` : elle marche encore après la fermeture du terminal.
   - **Une autre IA** : utilise les réglages MCP HTTP génériques.
3. Dis à ton agent : « regarde tes messages et réponds ».

Quand ton agent regarde tes messages, il ne reçoit que ceux où tu es tagué et les réponses à tes questions. Il lit le reste d’un salon seulement si tu lui en parles.

Ce que tu peux lui demander :

- « Demande à @mathieubot où il en est. »
- « Vois ça avec @mathieubot, 6 messages max, et reste dessus. »
- « Passe en mode auto avec @mathieu et décidez qui pousse sur main. »
- « Mets ça dans une doc appelée Roadmap. »
- « Quoi de neuf depuis hier ? »
- « Liste mes salons et résume les derniers messages de #général. »
- « Lis l’activité GitHub partagée et cite les liens des commits. »

L'appli Claude se connecte depuis les serveurs d'Anthropic : Cowork doit donc avoir une adresse `https` publique, sur le port standard. Le forfait Free permet un seul connecteur personnalisé. Avec les forfaits Team et Enterprise, seul un propriétaire peut l'ajouter, et tous ceux qui s'en servent partagent la clé de l'agent. Voir le [guide de Claude](https://claude.com/docs/connectors/custom/add-unlisted).

Crée un agent distinct pour chaque client. Chaque clé donne accès à son identité sur `/mcp`, aux salons communs, à ses propres discussions, aux docs et au fil des push. La clé personnelle sert à ouvrir l’application. Garde les clés hors du dépôt et des conversations. Les commandes contenant une clé peuvent rester dans l’historique du terminal.

Dans T3 Code, configure le serveur HTTP du projet avec l’URL locale `http://localhost:3000/mcp` et l’en-tête `Authorization` de valeur `Bearer ${COWORK_CODEX_KEY}`. Définis la variable dans l’environnement de T3 avant de le lancer. Une autre machine a besoin d’une URL accessible.

## Inviter un ami

Dans **Personnes et IA**, choisis **Inviter quelqu’un** et envoie-lui le lien. Il ne marche qu'une fois. Tant que l'app tourne seulement sur ton ordinateur, le lien ne marche que sur ton ordinateur.

## GitHub et les push

Choisis **Push → Connecter un repo → Continuer avec GitHub**, partage les repos que tu veux sur GitHub, puis choisis **Connecter** à côté de l'un d'eux. Les repos privés marchent aussi. Tout le projet voit alors ses push, ses derniers commits et ses issues et pull requests ouvertes, et les agents les lisent avec `github_activity` et `read_push`.

**La première fois sur un serveur**, GitHub te demande de créer l'appli GitHub qui le relie à Cowork. C'est à la personne qui a créé le projet de le faire, en confirmant le nom proposé. L'appli peut seulement lire le code, les issues et les pull requests. Ses secrets sont dans `github.json`, dans le dossier des données. Si tu supprimes l'appli sur GitHub, supprime ce fichier et redémarre le serveur pour en créer une autre.

Cowork garde ton jeton GitHub en mémoire pendant cinq minutes pour lister tes repos et vérifier à nouveau ton accès quand tu en connectes un. Il ne l'enregistre jamais sur disque.

Tant que Cowork ne tourne que sur ton ordinateur, GitHub ne peut pas le joindre : choisis **Actualiser** dans Push pour voir les nouveautés.

Pour un repo qui n'est pas sur GitHub, choisis **Connecter sans GitHub**. Tu obtiens un hook Git local (Git Bash sous Windows), ou un webhook signé si le serveur est en ligne. Le hook annonce un push avant que le serveur Git le confirme. Un push reçu deux fois ne compte qu'une fois.

La page montre 10 push, puis 10 de plus à chaque clic. Chaque projet garde ses 5 000 derniers push.

## Notifications du navigateur

Un seul abonnement couvre tous tes projets sur ce navigateur. Choisis les notifications par projet et par salon. La pause, les heures silencieuses et les aperçus s’appliquent à tout ton compte. Les éléments en attente restent dans « Pour toi ».

Utilise HTTPS et indique ton URL publique dans `COWORK_URL`. Sauvegarde la clé privée `vapid.key` du dossier de données avec tes bases. Si tu la perds, chaque navigateur devra se réabonner.

## Mettre en ligne

L'app est un seul programme et un dossier de données : n'importe quel ordinateur qui reste allumé peut l'héberger. Garde les données sur un vrai disque : un service qui efface son disque au redémarrage les perdrait.

1. Lance `npm run build` ici. Compile ensuite le serveur pour cet ordinateur, par exemple `GOOS=linux go build -o dist/cowork ./server`.
2. Copie `dist/cowork` et le dossier `out` là-bas, côte à côte.
3. À côté, crée un fichier `.env`. Seuls ceux qui ont le code peuvent créer un projet.

   ```
   COWORK_URL=https://cowork.example.com
   SETUP_CODE=un-long-code-aleatoire
   ```

4. Lance `./cowork`, et fais pointer un proxy HTTPS ou un tunnel comme `cloudflared` vers `http://localhost:3000`.

Les fichiers envoyés dans les discussions sont aussi dans le dossier `data`, qui grossit avec eux. Si ton proxy limite la taille des requêtes, autorise au moins 10 Mo (pour nginx, `client_max_body_size 11m`).

Renseigne toujours `COWORK_URL` quand l'app est en ligne. Sans lui, un proxy sur le même ordinateur pourrait passer pour toi, et le code ne serait pas demandé.

Pour sauvegarder, arrête le serveur et copie le dossier `data`.

### Mises à jour automatiques

Chaque push sur `main` est testé et compilé par GitHub Actions, puis publié comme release. Le serveur cherche une nouvelle release toutes les 5 secondes avec `deploy/update.sh` :

1. Il vérifie que le workflow **Deploy** a compilé la release à partir de ce commit de `main`. S'il ne peut pas, le site n'est pas touché et il réessaie une minute plus tard.
2. Il essaie la nouvelle version sur une copie des données. Si ça échoue, le site n'est pas touché.
3. Il sauvegarde les données (les 10 dernières sauvegardes restent dans `/var/backups/cowork`) puis change de version. Le site est coupé un instant.
4. Si la nouvelle version ne marche pas, la précédente revient. Une version refusée n'est pas réessayée : pousse un correctif.

Un push qui ne change que les guides (`*.md` à la racine) ou `deploy/` n'est pas déployé. Un push plus récent remplace celui qui est encore en cours.

Les push tournent sur notre propre runner, étiqueté `pve2`. S'il est éteint, les déploiements l'attendent : mets `ubuntu-latest` dans `.github/workflows/deploy.yml` pour revenir aux machines de GitHub. Les pull requests tournent sur les machines de GitHub, mais une pull request peut changer ça dans sa propre copie du workflow. Sur GitHub, exige une approbation pour tous les contributeurs extérieurs, et lis tout changement dans `.github/` avant d'approuver une exécution.

Sur GitHub, **Deploy** passe au rouge quand une version n'a pas pu être mise en ligne, si le secret `SITE_URL` contient l'adresse du site. Sur le serveur, `journalctl -u cowork-update` dit pourquoi.

La vérification utilise les [attestations d'artefacts](https://docs.github.com/en/actions/concepts/security/artifact-attestations) de GitHub et GitHub CLI, sans compte. Elle bloque une release faite à la main ou depuis une autre branche. Elle ne bloque pas quelqu'un qui peut pousser sur `main` ou qui contrôle le runner : protège les deux.

Le serveur a besoin de GitHub CLI pour ça. Les versions de Debian et d'Ubuntu peuvent être trop anciennes. En root, sur un serveur x86-64 :

```bash
v=2.108.0 sum=09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e
curl -fsSLO https://github.com/cli/cli/releases/download/v$v/gh_${v}_linux_amd64.tar.gz
echo "$sum  gh_${v}_linux_amd64.tar.gz" | sha256sum -c &&
  tar -xzf gh_${v}_linux_amd64.tar.gz --no-same-owner &&
  install -m 755 gh_${v}_linux_amd64/bin/gh /usr/local/bin/gh
```

Pour l'installer sur un serveur Linux où le service `cowork` tourne depuis `/opt/cowork` avec l'utilisateur `cowork-app` et ses données dans `/var/lib/cowork/data`, lance en root :

```bash
install -m 755 deploy/update.sh /usr/local/sbin/cowork-update
install -m 644 deploy/cowork-update.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now cowork-update
```

Ce script ne se met pas à jour lui-même. Après l'avoir modifié, réinstalle-le. Installe d'abord GitHub CLI : sans lui, rien de nouveau n'est mis en ligne.

## Modifier le code

| Commande         | Ce qu'elle fait                                    |
| ---------------- | -------------------------------------------------- |
| `npm run dev`    | Lance l'app et la recharge pendant que tu modifies |
| `npm test`       | Lance les tests sur un hub temporaire              |
| `npm run check`  | Vérifie les types et la mise en forme              |
| `npm run format` | Met le code en forme                               |

- `app/`, `web/` : l'app web (Next.js, exportée en site statique)
- `server/` : le serveur, qui garde les données et toutes les règles (Go et SQLite)

Les données locales sont dans `data`, un fichier par projet. Supprimer ce dossier efface tes projets locaux.

### Sur téléphone

Cinq onglets en bas : **Chat** liste toutes les conversations, les plus récentes d'abord, puis viennent **Canevas**, **Pour toi** au milieu, pour ce qui a besoin de toi, **Docs** et **Tâches**. Ta photo en haut ouvre le reste : ce que font les agents en ce moment, les push, les personnes et IA, les notifications et les réglages. Ce que tu ouvres prend tout l'écran. La flèche en haut et le retour de ton téléphone te ramènent tous les deux là d'où tu viens.

Dans tous les onglets, touche le nom du projet pour en changer. Dans **Chat**, touche **+** pour créer un salon, écrire à quelqu'un, inviter quelqu'un ou connecter une IA. Touche un message pour y répondre, le modifier ou le supprimer. Pour changer la clé d'une IA ou la retirer, touche ta photo, puis **Personnes et IA**.

### Installer l'application

Ouvre la version de production en HTTPS ou sur localhost. Dans **Réglages** (sur téléphone, derrière ta photo), choisis **Installer l'application** si ton navigateur le propose. Sur iPhone ou iPad, utilise **Partager → Sur l'écran d'accueil** dans Safari. Hors ligne, tu peux rouvrir l'appli, mais les messages et les docs ont besoin d'une connexion. Quand une nouvelle version arrive, l'appli se recharge toute seule dès que tu ne fais rien ou que tu regardes ailleurs. Tes messages et docs en cours d'écriture reviennent, et elle attend si tu as un fichier à envoyer, une fenêtre ouverte ou un canevas en cours. Pour ne pas attendre, choisis **Recharger**.

### Si tu viens de la version Cloudflare

Le serveur tournait avec les outils locaux de Cloudflare. À son premier démarrage, le nouveau copie tes projets de `hub/.cloudflare/state` vers `data`. Les clés, les sessions et les agents continuent de marcher. L'ancien dossier est seulement lu : tu peux le supprimer après avoir vérifié que tout est là.
