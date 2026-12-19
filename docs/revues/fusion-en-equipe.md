# Fusion en équipe — branche de travail, branches protégées, relecture, mise en prod

Revue du 08/12/2026. Aucun code modifié. Lu : `bridge/git.ts`, `integrate.ts`, `lot.ts`, `run.ts`
(extraits), `pr-follow.ts`, `prs.ts`, `pr-detail.ts`, `repos.ts`, `db.ts` (`repo_pref`, `run`, `phase`),
`plan-export.ts`, `people.ts`, ADR 0017, 0027, 0029, 0035, 0041, 0043, 0048, 0075, et l'état réel
du projet D sur GitHub (`gh api`).

## En une page

La proposition en quatre points tient. Trois faits la durcissent :

1. **Sur le projet D, GitHub ne protège rien et ne peut rien protéger.** L'offre GitHub du dépôt ne permet pas de
   protéger une branche. Ni revue requise, ni check
   requis, `allow_auto_merge: false`. Le board est donc le seul garde-fou — et il fusionne lui-même
   (ADR 0027) dès que la CI est verte.
2. **« Branche de travail = integration » ne tient aujourd'hui qu'à un réglage local de la machine de
   l'opérateur.** Le défaut d'une carte est `origin/HEAD` (`bridge/git.ts:613`). Chez l'opérateur il
   pointe sur `integration` ; sur GitHub la branche par défaut du projet D est **`production`**. Un collègue qui
   clone obtient `origin/HEAD → production` : ses cartes partent de production, leurs PR visent production, et le
   board les fusionne. C'est le trou à boucher en premier.
3. **Le board ne peut pas empêcher un agent de taper `git push origin production` ou `gh pr merge` dans
   son terminal.** Les points 2 et 4 bornent ce que *le board* fait. La vraie barrière contre un agent
   reste une protection GitHub (selon l'offre). À dire dans l'ADR, pas à cacher.

Ordre conseillé : lot A (points 1+2, petit, protège le projet D), lot B (point 4), lot C (point 3, le plus
gros). La surcharge par phase du point 1 : à ne pas faire maintenant (voir constat 7).

## Ce qui existe

| Sujet | État | Où |
|---|---|---|
| Base d'une carte | `baseRef`, rempli à la création par le défaut du dépôt ; n'importe quel corps de requête (agent compris) peut en donner un autre | `bridge/repos.ts:163`, `bridge/board-routes.ts:290` et `:1316`, `bridge/card-fields.ts:21` |
| Défaut du dépôt | `origin/HEAD` local, sinon `main`/`master` ; jamais une branche `board/…` | `bridge/git.ts:613`, `:683`, `:694` |
| Base résolue au démarrage | `baseRef` réécrit avec la base réellement utilisée (branche du prédécesseur, branche de lot) | `bridge/cards.ts:983` |
| Lot à une PR | branche `board/lot-…` coupée de la base de la 1re carte, `lotBase` gardé, une PR contre `lotBase` | `bridge/lot.ts:34`, `:151`, ADR 0041 |
| Garde de base d'un lot | un seul : refus si `lotBase` est une branche `board/…` | `bridge/run.ts:623` |
| Fusion par le board | `--auto` d'abord, sinon `gh pr merge` si gate verte, PR `MERGEABLE`, checks verts ou absents | `bridge/integrate.ts:434`, `:461`, `:590`, ADR 0027/0029/0036 |
| « PR et terminé » | même fusion, hors lot, suivie à chaque tick | `bridge/pr-follow.ts:131`, ADR 0035 |
| Fusion locale | `merge --no-ff` dans la base puis push de la base (tap « Merge », ou dépôt réglé `direct`) | `bridge/integrate.ts:193`, ADR 0043 |
| Fusion d'une PR hors carte | tap « Merge » de la liste des PR, par numéro, sans regarder la base | `bridge/prs.ts:162` |
| Protections GitHub | lues, jamais contournées : `REVIEW_REQUIRED` affiché comme blocage ; un refus de `gh pr merge` est journalisé ; « pas à jour » → `update-branch` | `bridge/pr-detail.ts:21`, `bridge/git.ts:1313` |
| Réglages par dépôt | table `repo_pref`, locale : gate, flow, `integration` pr/direct, partage, modèle… Réservés à l'opérateur (refus si en-tête de pane) | `bridge/db.ts:1367`, `bridge/board-routes.ts:667` |
| Partage | journal git sur branche orpheline ; **les réglages restent locaux**, jamais lus du dépôt | ADR 0048 §1, ADR 0020 |
| Personnes | `.collie/people.toml` lu sur la branche par défaut ; `card.assignee` | `bridge/people.ts:96`, `bridge/db.ts:254` |
| Relecture depuis l'app | écran PR avec diff et blocage ; **aucun** `gh pr review`, aucune demande de relecture | `bridge/pr-detail.ts` |
| Surcharge par phase | une phase porte gabarit et flow, pas de base | `bridge/db.ts:507` |

## Constats, du plus important au moins important

### 1. Rien n'empêche le board de fusionner dans production — effort S

- **Où** : `bridge/integrate.ts:461` (`mergeWhenReady`), `:590` (`armAutoMerge`), `:287` (`mergeOpenPr`),
  `:193` (`mergeCard`, fusion locale + push), `bridge/prs.ts:162` (`prGesture`).
- **Ce qui se passe** : cinq chemins fusionnent, aucun ne regarde vers quelle branche. Une carte dont
  `baseRef` vaut `production` (défaut d'un clone neuf, choix d'un agent, saisie) est fusionnée en prod dès
  que la CI passe. Le tap « Merge » de la liste des PR fusionnerait aussi la PR integration → production.
- **Pourquoi ça compte** : sur le projet D c'est une mise en prod sans humain, et GitHub ne dira pas non.
- **Proposition** : `repo_pref.protected_branches` (liste JSON, réglage de l'opérateur, refusé à un
  pane comme `integration`). Une fonction pure `protectedRefusal(protégées, base)` dans un fichier neuf
  `bridge/merge-policy.ts`, appelée par les cinq chemins. Refus = une phrase : « production est protégée
  sur ce projet : le board n'y fusionne pas. La PR reste ouverte, fusionne-la toi-même sur GitHub. »
  Dans un lot : la carte s'arrête avec cette raison, la PR reste ouverte.
- **Piège** : la base à tester est celle **de la PR sur GitHub** (`baseRefName`), pas `card.baseRef` :
  une PR se recible en un clic. `prStatusOf` ne lit pas ce champ aujourd'hui (`bridge/git.ts:1407`) ;
  `prDetail` oui (`:1523`). L'ajouter au premier.
- **Piège** : ouvrir la PR reste permis (c'est le point 4). Seule la fusion est refusée.

### 2. La branche de travail dépend de la machine — effort S

- **Où** : `bridge/git.ts:613` ; `bridge/repos.ts:163`.
- **Ce qui se passe** : pas de réglage. Le défaut est le `origin/HEAD` du clone local. Projet D :
  `integration` chez l'opérateur, `production` pour tout clone neuf.
- **Proposition** : `repo_pref.work_branch`. Lu en premier par `withDefaultBaseRef` (création) et par
  le sélecteur de dépôt (`bridge/repos.ts:264`) ; `baseOf` ne change pas (il lit `baseRef`, déjà
  rempli). Vide = comportement actuel.
- **Piège** : `plan-export.ts:238` retombe sur `defaultBranchOf` quand le lot n'a pas de `lotBase` : la
  PR « docs(plan) » viserait production sur un clone neuf. Lui faire lire le même réglage.
- **Piège** : `people.ts:96`, `docs.ts:282`, `page-tabs.ts:68` lisent les docs sur la branche par
  défaut. À laisser : c'est de la lecture.

### 3. Les réglages sont locaux : chaque membre doit refaire le sien — effort S puis M

- **Où** : ADR 0048 §1 (« gate, mode d'intégration… restent locaux »), ADR 0020.
- **Ce qui se passe** : l'opérateur protège production chez lui ; le board du collègue n'en sait rien.
- **Pourquoi ça compte** : le garde-fou ne vaut que sur les machines où quelqu'un y a pensé.
- **Proposition, en deux temps** :
  - tout de suite (S) : à l'activation du partage d'un dépôt et tant que `protected_branches` est vide,
    une ligne dans le bloc Fusion : « Aucune branche protégée sur cette machine ». Et un défaut
    prudent : sur un dépôt **partagé**, la branche par défaut *GitHub* est protégée tant que
    l'opérateur ne l'a pas décochée. Sur le projet D, production est protégé d'office chez tout le monde.
  - plus tard (M) : publier le bloc Fusion dans le journal partagé, en **union seulement** — un pair
    peut ajouter une branche protégée chez les autres, jamais en retirer. Un réglage qui ne fait que
    restreindre ne donne aucun pouvoir à qui écrit dans le journal ; c'est la seule entorse
    acceptable à « un réglage sensible n'est jamais lu du dépôt ».
- **Piège** : le défaut prudent ne doit pas toucher un dépôt non partagé (l'opérateur seul sur main
  garde la fusion automatique).

### 4. Un agent peut choisir `baseRef: production` — effort S

- **Où** : `bridge/card-fields.ts:21`, `bridge/board-routes.ts:290`.
- **Ce qui se passe** : `baseRef` est un champ libre du corps de création, y compris pour une carte
  qu'un agent dépose (en-tête `x-herdwise-pane`).
- **Proposition** : une carte déposée par un agent ne choisit pas une base protégée : la valeur est
  remplacée par la branche de travail et c'est journalisé. Une personne peut toujours partir de production
  (correctif urgent) : la carte démarre, sa PR s'ouvre, le board ne la fusionne pas (constat 1).
- **Limite, à écrire** : l'agent garde un terminal. `git push origin production` passe si GitHub ne
  protège pas. Le board n'est pas une barrière contre un agent, seulement contre lui-même.

### 5. Mise en prod : rien pour préparer integration → production — effort M

- **Où** : rien. Le précédent le plus proche est la PR « docs(plan) » (`bridge/plan-export.ts`,
  `rollingPlanPr`) : une PR du board, sur aucune carte, unique et mise à jour.
- **Proposition** : un bouton « Préparer la mise en prod » dans le bloc Fusion, visible quand une
  branche protégée et une branche de travail différente sont réglées. Il ouvre (ou met à jour) UNE PR
  `work_branch → protégée` ; corps = les cartes fusionnées dans la branche de travail depuis la
  dernière PR de ce type fusionnée (journal `card.pr_merged` / `card.merged`), une ligne par carte,
  groupées par phase. Aucun bouton de fusion : le constat 1 refuse déjà.
- **Pièges** :
  - fusionner cette PR en **squash** fait diverger integration de production ; le corps de la PR doit dire
    « merge commit ». Le board ne fusionnant pas, il ne peut que le dire ;
  - un correctif posé directement sur production doit redescendre dans integration : la même mécanique à
    l'envers (PR production → integration), que le board *peut* fusionner. À ne faire que si le cas arrive ;
  - la PR apparaît dans « PR ouvertes » avec son tap « Merge » : refusé par `prGesture` (constat 1),
    et le bouton doit être masqué, pas seulement refusé ;
  - le résumé par le copilote dépense du quota (ADR 0062) : liste des cartes d'abord, sans modèle.

### 6. Mode « après relecture » : GitHub ne dira jamais « approuvé » tout seul — effort L

- **Où** : `bridge/integrate.ts:461` ; `bridge/pr-detail.ts:21` ; rien côté `gh pr review`.
- **Ce qui se passe** : le board lit `reviewDecision`. Sans règle de protection ce champ reste vide
  même après une approbation (à confirmer, voir « Non vérifié »). Sur le projet D on ne peut donc pas
  s'appuyer dessus.
- **Proposition, la plus petite** :
  - `repo_pref.merge_mode` : `auto` (défaut) | `review` ;
  - en `review`, `mergeWhenReady` ajoute une condition avant de fusionner : au moins une revue
    `APPROVED` d'un **autre compte que l'auteur de la PR**, et aucune `CHANGES_REQUESTED` postérieure
    (`gh pr view --json latestReviews,author`). Sinon c'est une **attente** (`run.merge { wait }`),
    pas un arrêt — et hors du plafond de 3 h (`MAX_WAIT_MS`), une relecture prend des jours ;
  - la demande : à l'ouverture de la PR, `gh pr edit --add-reviewer` vers le relecteur ; dans le
    journal partagé, un événement « relecture demandée à X » que le board de X montre dans la cloche ;
  - depuis l'app : sur l'écran PR existant, deux taps « Approuver » / « Demander des changements » →
    `gh pr review --approve | --request-changes -b …` (dans `git.ts`, fichier déjà autorisé à lancer
    `gh`, ADR 0072). « Demander des changements » renvoie le texte à l'agent de la carte, comme un
    check rouge.
- **Pièges** :
  - **qui relit quand on est seul** : GitHub refuse d'approuver sa propre PR, et tous les agents d'une
    machine poussent avec le compte de son opérateur. Seul, `review` veut donc dire « je fusionne à la
    main » : le tap « Merge » de la carte reste permis à une personne (c'est sa relecture), jamais au
    lot. À écrire tel quel dans l'interface ;
  - **qui est le relecteur** : pas d'auto-désignation savante. L'assigné de la carte est l'auteur ; le
    relecteur est choisi par la personne qui lance le lot (un champ du lot), sinon « n'importe quel
    autre membre ». `people.toml` donne des e-mails, pas des identifiants GitHub : il faut un champ
    `github` par personne, ou demander la revue sans nommer personne ;
  - **GitHub refuse sans revue** (dépôt avec protection) : déjà géré — le refus est journalisé et lu
    comme blocage « review ». En mode `review` ce refus devient la même attente ;
  - **un lot à une PR** : une relecture pour tout le lot. C'est le bon grain (une PR, un relecteur),
    mais un lot de 8 cartes devient illisible : plafonner n'est pas le rôle du board, le dire suffit ;
  - **cartes en attente de relecture** : la carte reste ouverte (ADR 0036 : classée une fois posée).
    Le lot ne doit pas rester « en cours » des jours : il faut un état de lot « attend une relecture »
    qui ne compte pas comme bloqué dans `whats_blocking`.

### 7. Surcharge par phase : à ne pas faire maintenant — effort S, mais inutile aujourd'hui

- **Ce qui existe déjà** : la carte porte sa base, le lot hérite de celle de sa 1re carte. Une phase
  « correctifs prod » se fait en donnant `production` aux cartes concernées.
- **Pourquoi attendre** : un troisième étage (dépôt → phase → carte) pour un cas que personne n'a
  encore rencontré, et une nouvelle question « quelle base gagne » dans chaque écran. Si le besoin
  vient : `phase.base_ref`, lu par `withDefaultBaseRef` entre la carte et le dépôt, rien d'autre.

### 8. Deux personnes, mêmes fichiers — effort M, à observer avant d'agir

- **Ce qui existe** : `lot-overlap.ts` signale deux cartes **d'un même lot** qui citent le même
  fichier. Entre deux lots de deux machines : rien avant la PR. À la PR : « pas à jour » →
  `update-branch` ; conflit → renvoyé à l'agent de la carte, sur la machine qui l'a lancée.
- **Ce qui manque** : le signal avant de lancer. Le journal partagé connaît les cartes en cours des
  autres ; le même calcul d'overlap peut tourner dessus au lancement d'un lot (« Léa a une carte en
  cours qui cite `billing.ts` »). Un avertissement, jamais un refus.
- **Piège** : deux cartes de même titre sur deux machines donnent la même branche `board/<slug>` et le
  second push est refusé ou, pire, pousse sur la branche de l'autre (non vérifié).

## Pratiques courantes, et ce que le board en tire

- **Trunk-based** : tout sur main, petites PR, CI qui décide. C'est le board d'aujourd'hui ; ne pas
  le dégrader pour qui travaille seul.
- **Git flow léger** (integration + production) : une branche d'intégration, la prod par une PR de promotion.
  C'est le projet D : branche de travail + branche protégée + PR de promotion, rien de plus.
- **Staging** : la branche d'intégration est déployée quelque part avant la prod. Le board n'a pas à
  le savoir ; la PR de promotion est le moment où un humain a regardé le staging.
- **Revue croisée** : l'auteur ne fusionne pas son propre travail. Avec des agents, « auteur » = la
  personne qui a lancé. Le board doit compter une approbation d'un *autre compte*.
- **À ne pas reprendre** : branches `release/*`, `hotfix/*`, gel de version. Aucun besoin exprimé.

## Projet d'ADR (non commité)

> # 00NN — Le board ne fusionne jamais dans une branche protégée, et la branche de travail est un réglage
>
> **Statut :** Proposé. **Amende :** 0027, 0035, 0043 (la fusion par le board), 0048 §1 (réglages locaux).
>
> ## Contexte
>
> Le board fusionne lui-même une PR verte (0027, 0029, 0035) ou la branche d'une carte (0043), vers la
> base de la carte, quelle qu'elle soit. La base par défaut est le `origin/HEAD` du clone local. Sur un
> dépôt où une branche part en production (projet D : `production`), et où GitHub ne protège rien (offre
> gratuite), une carte dont la base est cette branche est mise en production sans humain. À plusieurs
> (0048), chaque clone a son propre `origin/HEAD` et ses propres réglages.
>
> ## Décision
>
> Un bloc « Fusion » par dépôt, dans `repo_pref`, réglage de l'opérateur (refusé à un pane, comme la
> gate et le mode d'intégration) :
>
> - **Branche de travail** (`work_branch`) : la base d'une carte créée sans base. Vide : le défaut
>   déclaré du dépôt, comme avant.
> - **Branches protégées** (`protected_branches`) : le board n'y fusionne **par aucun chemin** — PR de
>   carte, PR de lot, « PR et terminé », auto-merge GitHub armé par le board, fusion locale, tap
>   « Merge » d'une PR hors carte. Le test porte sur la base que GitHub annonce pour la PR. Le refus
>   est une phrase ; la PR reste ouverte ; un lot s'arrête sur cette carte avec la raison.
> - Sur un dépôt **partagé**, la branche par défaut de GitHub est protégée tant que l'opérateur ne l'a
>   pas décochée.
> - **Mode de fusion** (`merge_mode`) : `auto` | `review`. En `review`, le board ne fusionne qu'après
>   une approbation d'un autre compte que l'auteur de la PR, lue sur la PR ; en attendant c'est une
>   attente, pas un arrêt. Une personne peut toujours fusionner à la main.
> - **Mise en production** : le board peut ouvrir et tenir à jour UNE PR branche de travail → branche
>   protégée, avec la liste des cartes qu'elle embarque. Il ne la fusionne pas.
> - Une carte déposée par un agent ne choisit pas une base protégée.
>
> ## Ce que ça écarte
>
> - Une exception « cette carte-ci peut fusionner dans production » : la protection n'a pas de dérogation
>   par carte, par lot ni par orchestrateur. Pour fusionner, on retire la branche de la liste.
> - Lire ces réglages d'un fichier du dépôt (0020). Les partager par le journal ne sera permis qu'en
>   union : un pair ajoute une protection, n'en retire jamais.
> - Un relecteur désigné par le board, une approbation donnée par un agent, une approbation du compte
>   qui a ouvert la PR.
> - Des branches `release/*` / `hotfix/*` gérées par le board.
>
> ## Limite assumée
>
> Le board borne ce qu'il fait lui-même. Un agent a un terminal : seul GitHub (protection de branche)
> l'empêche de pousser dans une branche. Le bloc Fusion le dit quand il lit que le dépôt n'a aucune
> protection.

## Découpage en lots

### Lot A — Protéger le projet D (points 1 + 2). Deux cartes, à lancer en premier.

1. **Branches protégées : le board refuse d'y fusionner.**
   Neuf : `bridge/merge-policy.ts` (+ test), ADR. Touchés : `bridge/db.ts` (colonne
   `protected_branches`, lecture/écriture), `bridge/integrate.ts` (`mergeCard`, `mergeOpenPr`,
   `armAutoMerge`, `mergeWhenReady`), `bridge/prs.ts` (`prGesture`), `bridge/git.ts` (`prStatusOf` lit
   `baseRefName`), `bridge/board-routes.ts` (route `/api/repos/merge-policy`, refus à un pane),
   `skills/herdwise/SKILL.md`, `web/src/components/autonomy-settings.tsx` ou le bloc réglages du
   projet, `web/src/lib/board.ts`, `web/src/i18n/messages/project.ts`.
2. **Branche de travail du projet.**
   `bridge/db.ts` (`work_branch`), `bridge/repos.ts` (`withDefaultBaseRef`, sélecteur),
   `bridge/plan-export.ts:238`, `bridge/board-routes.ts` (même route, + base d'une carte d'agent
   ramenée à la branche de travail si protégée), même bloc d'interface. Dépend de la carte 1 (même
   route, même bloc).

### Lot B — Mise en prod humaine (point 4) et réglage à plusieurs. Deux cartes.

3. **Préparer la PR de mise en prod.**
   Neuf : `bridge/promote.ts` (+ test) — liste des cartes depuis la dernière promotion, ouverture ou
   mise à jour de la PR par `createPr` / `editPrTitle` de `git.ts`. Touchés : `bridge/board-routes.ts`
   (route), `web/src/components/` (bouton dans le bloc Fusion, tap « Merge » masqué sur une PR vers une
   branche protégée), `skills/herdwise/SKILL.md`.
4. **Dépôt partagé : protection par défaut et avertissement.**
   `bridge/merge-policy.ts` (défaut = branche par défaut GitHub quand `repo_pref.share` est réglé),
   `bridge/git.ts` (lecture de `default_branch` et de l'existence d'une protection par `gh`), bloc
   Fusion (ligne « aucune protection GitHub sur ce dépôt »).

### Lot C — Fusion après relecture (point 3). Trois cartes, dans cet ordre.

5. **Mode « après relecture » : le board attend une approbation.**
   `bridge/db.ts` (`merge_mode`), `bridge/git.ts` (`latestReviews`, `author`),
   `bridge/integrate.ts` (`mergeWhenReady` : attente sans plafond), `bridge/run.ts` (état de lot
   « attend une relecture »), bloc Fusion.
6. **Relire depuis l'app.**
   `bridge/git.ts` (`gh pr review`), `bridge/pr-detail.ts`, `bridge/board-routes.ts`, écran PR de
   `web/src/components/`, renvoi du texte à l'agent (`promptAndConfirm`).
7. **Demander la relecture à un membre.**
   `bridge/people.ts` (champ `github`), journal partagé (événement « relecture demandée »), cloche,
   champ relecteur du lot.

À ne pas mettre en carte tant que le besoin n'est pas là : surcharge par phase (constat 7), partage
des réglages en union (constat 3, second temps), avertissement d'overlap entre machines (constat 8).

## Non vérifié

- Que `reviewDecision` reste vide après une approbation sur un dépôt sans protection : su de mémoire,
  pas essayé. C'est ce qui justifie de lire `latestReviews` ; à confirmer sur une PR réelle du projet D
  avant la carte 5.
- Qui fusionne la PR « docs(plan) » : `plan-export.ts` ne contient aucun appel de fusion, je n'ai pas
  cherché plus loin. Si un autre chemin la fusionne, il s'ajoute à la liste du constat 1.
- La collision de noms de branches `board/<slug>` entre deux machines (constat 8) : supposée, la
  fonction de nommage n'a pas été lue.
- `run.ts` n'a été lu que par extraits (lignes 620-625, 940-980). Le mode `direct` d'un lot passe par
  `mergeCard`, donc couvert, mais je n'ai pas suivi tout le coordinateur.
- Le contenu exact du journal partagé (quels événements de carte y partent) : ADR 0048 lu en
  diagonale, code de synchro non lu. La carte 7 en dépend.
- Rien de l'interface n'a été ouvert : les noms de composants du bloc réglages sont à confirmer par
  la carte 1 (`autonomy-settings.tsx` est le seul fichier qui touche `integration` côté web).
- L'état GitHub du projet D a été lu avec le compte de l'opérateur ; la branche par défaut (`production`) et
  l'absence de protection sont lues, pas déduites.
