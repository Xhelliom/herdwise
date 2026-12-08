# Réglages : revue UX

Revue du 08/12/2026, sur `f7d3a47b6`. Aucun code modifié. Captures publiées sur la carte (noms cités
entre crochets). Lu : les deux pages de réglages, `autonomy-settings.tsx`, `bridge/autonomy.ts`,
`goal-routes.ts`, ADR 0030, 0047, 0051, 0056, 0063, et l'app en vrai à 412 px et 1440 px.

## En bref

1. Rendre un projet autonome demande **une dizaine de gestes sur quatre contrôles**, noyés dans un bloc
   de douze. Trois niveaux (« Manuel », « Prudent », « À fond ») le ramènent à **un geste**, sans toucher
   au bridge : un niveau n'est qu'une combinaison de quatre valeurs qui existent déjà.
2. La frontière autonomie / objectif n'est écrite nulle part, et la page Projet affirme une chose
   fausse (« Pas d'objectif : l'orchestrateur ne lance rien seul ») quand l'autonomie est allumée.
3. Le bloc « Autonomie » est un fourre-tout : 5 réglages sur 12 seulement sont de l'autonomie.
4. Préréglages nommés : **trop pour un seul utilisateur**. Les niveaux font le travail.

## Constats, du plus important au moins important

### 1. Le rituel « projet autonome » : ~10 gestes, 4 contrôles, 1 étape hors de l'app — effort M

- **Où** : `web/src/components/autonomy-settings.tsx:114-176` [tel-projet-reglages.png].
- **Ce qui se passe** : sur téléphone, Projets → le projet → « Plus » → « Réglages » (4 gestes pour
  arriver ; l'onglet Réglages est replié sous « Plus » depuis la page Projet), puis : interrupteur
  « Lui laisser lancer le lot planifié suivant » (1), interrupteur « Peut démarrer un lot quand rien
  ne tourne » (1), case « Illimité » (1), champ « Lots en parallèle » : toucher, effacer, taper (3).
  S'y ajoute, la première fois, la règle à copier dans `settings.json` de Claude Code, hors de l'app.
- **Où on hésite** :
  - trois nombres de « lots » qui se ressemblent : « Lots en parallèle » (de front), « Lots enchaînés
    sans toi » (à la suite), et « Lots au plus » de l'objectif (budget) ;
  - le défaut après le premier interrupteur est 1 lot enchaîné, 1 de front : l'autonomie « allumée »
    s'arrête après un lot, d'où le « recocher derrière » ;
  - l'encart de permission n'apparaît qu'une fois l'interrupteur allumé (`:120`) et rien ne dit si
    c'est déjà fait ; sans lui, chaque lancement « autonome » attend un oui dans le pane ;
  - « Agents simultanés » (Réglages → Agents, défaut 3) plafonne aussi les lots de front
    (`bridge/run.ts:1000`) : 3 lots en parallèle avec 3 agents, c'est une carte par lot. Rien ne le dit.
- **Proposition** : un sélecteur de niveau en tête du bloc (§ Proposition). Effort M, web seul.

### 2. Frontière autonomie / objectif invisible, et une phrase fausse — effort S (textes) + M

- **Où** : `web/src/routes/project.tsx:466-469`, `web/src/i18n/messages/project.ts:645`,
  `goal.ts:87`, `autonomy-settings.tsx` (aucune mention de l'objectif), `bridge/autonomy.ts:65-93`.
- **Ce qui se passe** : sans objectif, la page Projet dit « Pas d'objectif : l'orchestrateur ne lance
  rien seul » — affiché sur collie-board alors que son autonomie est allumée, illimitée, 3 lots de
  front [tel-projet-page.png]. À l'inverse, avec un objectif actif, l'interrupteur d'autonomie
  **éteint** n'empêche rien : l'objectif remplace `enabled` et `maxChain` (`autonomy.ts:68-69`), et
  l'écran d'autonomie ne le dit pas.
- **Pourquoi ça compte** : c'est exactement le flou que l'opérateur décrit. Et avec un objectif
  actif, deux des trois gestes de son rituel ne servent à rien : seul « Lots en parallèle » compte.
- **Proposition** : § Frontière. Corriger la phrase tout de suite (S).

### 3. Objectif en pause : l'autonomie reprend la main, le budget ne tient plus — effort S, décision

- **Où** : `bridge/autonomy.ts:67-69`, ADR 0056 (« En pause, l'autonomie 0030/0047 reprend la main »).
- **Ce qui se passe** : budget de l'objectif atteint → il passe en pause. Si l'autonomie est allumée
  en illimité, la fin de lot suivante lance quand même le prochain lot planifié. C'est voulu par
  l'ADR, mais « À fond » + objectif devient : le budget prévient, il n'arrête pas.
- **Proposition** : décider. Soit le dire dans l'app (« En pause, l'autonomie du projet continue les
  lots déjà planifiés »), soit qu'une pause **pour budget** retienne aussi l'autonomie (amende 0056).
  **Lu dans le code, pas reproduit en vrai.**

### 4. Le bloc « Autonomie » est un fourre-tout — effort M

- **Où** : `autonomy-settings.tsx:176-216`, `repo-settings.tsx:60-66`.
- **Ce qui se passe** : sous le titre Autonomie on trouve aussi les allers-retours du lead, le merge
  direct, l'export du plan, trois modèles et les outils gardés ; tout enregistrement affiche
  « Autonomie enregistrée » (`:88,97,106`). La barrière, elle, est tout en bas de page, loin du merge
  direct dont elle est la condition. Le « Flux par défaut » du dépôt n'est **pas** sur cette page
  (seulement page Projet → ⋯ d'une phase, et Réglages → Agents).
- **Proposition** : quatre sections (§ Proposition). Le bloc Fusion du lot A y a sa place prévue.

### 5. Réglages → Agents : deux listes de tous les dépôts — effort M

- **Où** : `gate-control.tsx:35`, `flows-control.tsx:60-71` [tel-reglages-4-agents.png, coupée à
  12 000 px de haut, la page continue].
- **Ce qui se passe** : une ligne par dépôt connu (plus de 60 ici) pour la barrière, puis autant pour
  le flux ; presque toutes valent « aucune » / « Aucun flux ». Les vrais réglages globaux (agents
  simultanés, cartes de suite, handoff) sont au-dessus, mais Templates et Flux sont après la
  première liste, hors de vue.
- **Proposition** : ne lister que les dépôts qui ont une valeur, plus « Tous les dépôts (62) »
  replié. Rien n'est retiré.

### 6. Petits défauts du bloc — effort S

- « Lots enchaînés sans toi » (`:150-161`) n'a pas de brouillon local, contrairement aux deux autres
  nombres : on ne peut pas le vider pour retaper, « 1 » devient « 15 ». **Lu, pas reproduit** (je
  n'ai rien saisi sur l'instance réelle).
- Chaque frappe enregistre (`:139-143`) : taper « 12 » enregistre 1 puis 12.
- « Illimité » est la seule case à cocher native de l'écran, à côté de cinq interrupteurs.

### 7. Réglages de l'app : onglets — effort S à M

- L'onglet n'est ni mémorisé ni dans l'URL (`settings.tsx:47`) : impossible de pointer vers
  « Réglages → Agents » depuis une aide ou une alerte.
- « Système » mélange mise à jour, sauvegarde, diagnostic et **une douzaine de réglages de voix**,
  dont des options payantes (`dictation-control.tsx`) [tel-reglages-6-systeme.png]. La voix mérite son
  onglet.
- `recette_aside_days` (défaut 30) n'a aucun écran : route seule (`board-routes.ts:746`).

## Inventaire

Portée : **A** appareil · **I** installation · **D** dépôt. Défauts vérifiés dans le bridge.

### Projet — onglet « Réglages » du board (`repo-settings.tsx`)

| Réglage (libellé actuel) | Ce qu'il fait | Défaut | Lu par |
|---|---|---|---|
| Lui laisser lancer le lot planifié suivant | À la fin d'un lot, l'orchestrateur lance le suivant déjà planifié | éteint | `autonomy.ts:65` (ADR 0030) |
| Peut démarrer un lot quand rien ne tourne | Il peut aussi lancer sans attendre une fin de lot | éteint | `autonomy.ts:101` (ADR 0047) |
| Lots en parallèle | Combien de lots il garde ouverts de front ; vaut aussi sous objectif | 1 | `autonomy.ts:26` (ADR 0063) |
| Lots enchaînés sans toi / Illimité | Après combien de lots à la suite il s'arrête et t'appelle | 1 | `autonomy.ts:92` |
| S'arrêter si un gate ou une CI est rouge | Un lot fini rouge stoppe l'enchaînement ; vaut aussi sous objectif | allumé | `autonomy.ts:91` |
| Règle Claude Code (à copier) | Sans elle, chaque lancement autonome attend ton oui dans le pane | — | jamais écrite par le board |
| Allers-retours avant de m'appeler | Combien de renvois lead → agent avant que la carte te revienne | 5 | `run.ts` (toujours, autonomie ou non) |
| Intégration : merge direct, sans PR | La carte est fusionnée dans main sans PR | éteint (PR) | `run.ts:951` (ADR 0043) |
| Exporter le plan à chaque fin de lot | Une PR « docs(plan) » à chaque fin de lot | allumé | `plan-export.ts:237` |
| Modèle par défaut · claude / opencode / lead | Modèle et effort des lancements sans gabarit ; lead : relecteur | aucun (lead : Sonnet) | `cards.ts:1021` |
| Outils gardés par les agents du board | MCP et plugins laissés aux agents des cartes | aucun | `cards.ts:1026` |
| Partager ce board sur git (+ remote, renvoyer le journal) | Cartes, lots et roadmap partent sur le remote | éteint | `journal-sync.ts:99` (ADR 0048) |
| Offrir ce dépôt aux autres postes (+ agent, nom, autoriser un pair) | Un poste appairé peut lancer ici | éteint | `node.toml` (ADR 0051 : indépendant de l'autonomie) |
| Barrière par dépôt | Commande lancée avant le lead ; rouge = renvoi à l'agent | aucune | `run.ts:990` (ADR 0020) |
| *à venir, lot A* Fusion : branche de travail, branches protégées, puis mode de fusion | Où partent les cartes, où le board ne fusionne jamais | aucune protégée | `docs/revues/fusion-en-equipe.md:207-241` |

Ailleurs, pour le même dépôt : **flux par défaut** (page Projet → ⋯ d'une phase, Réglages → Agents) ·
**template et flux d'une phase** (même menu) · **page en onglet / en vitrine** (Documents → Pages) ·
**masquer / lister le dépôt** (feuille Nouvelle carte, Ajouter un projet) · au lancement d'un lot à
la main : cartes à la fois, plafond de fold-ins (2), agent du lead (`run-sheet.tsx`).

### Objectif — page Projet (`goal-panel.tsx`, ADR 0056, 0057)

| Champ | Ce qu'il fait | Défaut |
|---|---|---|
| Ce qu'il faut atteindre · Critères de réussite | Le but et ce qui le prouve ; l'orchestrateur planifie vers ça | — (obligatoires) |
| Lots au plus | Budget : nombre de lots lancés pendant l'objectif | 10 |
| Arrêt à % du quota de la semaine | Budget : pause quand la jauge de la semaine l'atteint | 80 |
| Échéance (facultative) | Budget : pause après cette date | aucune |
| Mettre en pause · Reprendre · Valider atteint · Abandonner · Préparer le suivant | Gestes de l'opérateur seul | — |

### App — page Réglages (`settings.tsx`)

| Onglet | Réglages | Défaut | Portée |
|---|---|---|---|
| Affichage | Apparence · Langue · (lien Galerie) | Système · auto | A |
| Mon profil | Photo, nom, initiales | vide | I |
| Notifications | Notifications push | éteint | A |
| | Me notifier quand : réponse attendue, terminé, alertes du plateau, taire les cartes d'un lot, mises à jour | allumés | I |
| | Reformulation par le copilote | éteint | I |
| | Ne pas déranger (30 min, 1 h, 4 h) | — | I |
| Agents | Agents simultanés | 3 | I |
| | Cartes de suite (+ 6 catégories) | éteint (catégories allumées) | I |
| | Handoff automatique | éteint | I |
| | Barrière par dépôt · Flux par défaut par dépôt | aucun | D |
| | Templates d'agent · Flux (bibliothèques) | — | I |
| Pairs | Inviter, ajouter, révoquer, tester, oublier ; environnements offerts (lecture) | aucun pair | I |
| Système | Mises à jour · Sauvegarde · Connexion · Serveur MCP | — | I |
| | Dictée : modèles whisper, pause de validation (1,5 s), silence d'arrêt (8 s) | — | A |
| | OpenAI : streaming, clé, plafond d'appel (30 min/jour), voix, personnalité, timbre, voix payante, résumé oral | éteints | I / A |
| À propos | lecture seule | — | — |

## Proposition

### Trois niveaux d'autonomie

Un niveau est **calculé** à partir des quatre valeurs existantes, jamais stocké : pas de colonne, pas
de route, pas d'ADR. Le choisir envoie un seul `PUT /api/orchestrator/autonomy`.

| Niveau | Phrase dans l'app | Lancer le suivant | À vide | À la suite | De front |
|---|---|---|---|---|---|
| **Manuel** | Il prépare, tu lances. | éteint | — | — | — |
| **Prudent** | Il lance le lot suivant, un seul, puis t'attend. | allumé | éteint | 1 | 1 |
| **À fond** | Tout ce qui est planifié part, 3 lots de front, sans t'attendre. | allumé | allumé | illimité | 3 |

Des valeurs qui ne collent à aucun niveau s'affichent « Personnalisé » ; changer seulement le nombre
de front garde « À fond ». « Prudent » est exactement le défaut de l'ADR 0030.

**Garde-fous gardés à tous les niveaux**, et dits sous le sélecteur : arrêt au rouge (allumé, un
niveau ne l'éteint jamais), garde de fichiers entre lots, allers-retours du lead, barrière, plafond
d'agents, valider une phase et l'objectif restent à toi, un agent ne peut pas écrire ce réglage.

### Préréglages : non

Des préréglages nommés, définis dans les réglages généraux puis appliqués à un projet, c'est un
écran d'édition, une liste, et la question « que devient le projet si je modifie le préréglage ? ».
Pour un seul utilisateur qui veut toujours la même chose, « À fond » **est** le préréglage. Si 3 lots
de front ne convient pas partout, une seule valeur globale suffit (« Lots de front en À fond », dans
Réglages → Agents) — dernier lot, facultatif. Un niveau par défaut pour tout nouveau projet
contredirait « éteint par défaut » de l'ADR 0030 : je ne le propose pas.

### Réglages du projet, en quatre sections

```
┌ Réglages · collie-board ───────────────┐
│ AUTONOMIE                              │
│ ┌────────┬─────────┬────────┐          │
│ │ Manuel │ Prudent │▓À fond▓│          │
│ └────────┴─────────┴────────┘          │
│ Tout ce qui est planifié part, 3 lots  │
│ de front, sans t'attendre.             │
│ Toujours : arrêt au rouge · une phase  │
│ se valide par toi.                     │
│ ◎ Objectif actif : c'est lui qui       │
│   décide quand lancer.     Voir ›      │
│ ⚠ Règle Claude Code à poser (1 fois) › │
│ Réglages fins                        ⌄ │
├────────────────────────────────────────┤
│ RELECTURE ET FUSION                    │
│ Allers-retours avant de m'appeler  [5] │
│ Barrière        bun run check        › │
│ Fusionner sans PR                  ( ○)│
│ Fusion : branches protégées…  (lot A)› │
│ Exporter le plan à chaque lot      (● )│
├────────────────────────────────────────┤
│ AGENTS DU PROJET                       │
│ Modèles    claude sonnet · lead —    › │
│ Outils gardés   2 sur 10             › │
│ Flux par défaut    Aucun             › │
├────────────────────────────────────────┤
│ ÉQUIPE ET MACHINES                     │
│ Partager ce board sur git          (● )│
│ Offrir ce dépôt aux autres postes  ( ○)│
└────────────────────────────────────────┘
```

« Réglages fins » déplié — les quatre contrôles d'aujourd'hui, renommés, plus l'arrêt au rouge :

```
│ Réglages fins                        ⌃ │
│ Lots de front                      [3] │
│  Plafonné aussi par « Agents           │
│  simultanés » (∞).                     │
│ S'arrêter après N lots à la suite      │
│                        [  ] (●)Jamais  │
│ Démarrer aussi quand rien ne tourne (●)│
│ S'arrêter si une barrière ou une CI    │
│ est rouge                          (● )│
```

Chaque ligne repliée (Modèles, Outils gardés, Barrière) montre sa valeur et ouvre le contrôle
actuel tel quel. Sur grand écran : mêmes sections, tout déplié sauf « Réglages fins ».

### Passe en avancé / change de libellé

| Aujourd'hui | Proposé | Aide d'une phrase |
|---|---|---|
| Lui laisser lancer le lot planifié suivant | *devient le niveau* | — |
| Peut démarrer un lot quand rien ne tourne | Démarrer aussi quand rien ne tourne *(fin)* | Sans attendre la fin d'un lot. |
| Lots en parallèle | Lots de front *(fin)* | Combien de lots ouverts à la fois ; vaut aussi sous objectif. |
| Lots enchaînés sans toi / Illimité | S'arrêter après N lots à la suite / Jamais *(fin)* | Il t'appelle une fois ce nombre atteint. |
| S'arrêter si un gate ou une CI est rouge | S'arrêter si une barrière ou une CI est rouge *(fin)* | Un lot fini rouge stoppe tout. |
| Intégration : merge direct, sans PR | Fusionner sans PR | Barrière verte et lead d'accord : la carte part dans main. |
| Lots au plus (objectif) | Budget : lots au plus | L'objectif se met en pause à ce nombre. |

### Réglages de l'app

```
 Affichage  Profil  Notifications  Agents  Voix  Pairs  Système  À propos
┌ Agents ────────────────────────────────┐
│ LIMITES      Agents simultanés  − ∞ +  │
│ AUTOMATISMES Cartes de suite       (● )│
│              Handoff automatique   ( ○)│
│ BIBLIOTHÈQUES Templates (9)    Gérer   │
│               Flux (8)         Gérer   │
│ PAR DÉPÔT    collie-board              │
│                barrière bun run check ›│
│              boarding-pass             │
│                barrière ./scripts/… ›  │
│              Tous les dépôts (62)    ⌄ │
└────────────────────────────────────────┘
```

L'onglet actif passe dans l'URL (`/settings?tab=agents`). « Voix » reçoit tout `DictationControl`.

## Frontière autonomie / objectif

**La phrase, à afficher sous le sélecteur de niveau et dans le panneau Objectif :**

> L'autonomie dit jusqu'où l'orchestrateur va sans toi, sur ce projet, tout le temps.
> L'objectif dit vers quoi il travaille et pour quel budget, jusqu'à ce que tu le valides.

| | Autonomie (Réglages du projet) | Objectif (page Projet) |
|---|---|---|
| Durée | permanente | temporaire : s'ouvre, se valide, se ferme |
| Ce qu'il lance | les lots **déjà planifiés** ; plus rien de planifié = arrêt sans bruit | il est réveillé pour **planifier la suite** et la lancer |
| Ce qui l'arrête | N lots à la suite | lots au plus, % du quota, échéance, « déclaré atteint » |
| Te prévient | à chaque fin de lot | à mi-budget, budget atteint, décision, déclaré |
| Commun aux deux | lots de front, arrêt au rouge, allers-retours, garde de fichiers | idem |

Ce que le code fait, et que l'app doit dire :

- **Objectif actif** : il remplace le niveau. Le sélecteur reste réglable mais affiche « Objectif
  actif : c'est lui qui décide quand lancer » ; seuls « Lots de front » et l'arrêt au rouge agissent.
- **Objectif en pause ou absent** : le niveau reprend la main (constat 3 à trancher).
- **Objectif déclaré atteint** : tout s'arrête, quel que soit le niveau, jusqu'à ta réponse.
- Page Projet sans objectif : la ligne devient « Pas d'objectif · autonomie : À fond » (ou « Manuel :
  l'orchestrateur ne lance rien seul », vrai dans ce seul cas).

## Découpage en lots, du plus utile au moins utile

Les cartes d'un même lot qui touchent le même fichier se suivent (garde de fichiers, ADR 0063).

**Lot 1 — Autonomie en un geste** (web seul)
1. *Niveaux d'autonomie* — `web/src/lib/autonomy-level.ts` (nouveau, pur, avec son test),
   `web/src/components/autonomy-settings.tsx`, `web/src/i18n/messages/orchestrator.ts`. Sélecteur,
   phrase de niveau, « Réglages fins » replié, nouveaux libellés.
2. *Défauts du bloc* (après 1) — `autonomy-settings.tsx` : brouillon sur le champ « à la suite »,
   enregistrement à la sortie du champ, interrupteur « Jamais », message d'enregistrement neutre,
   encart de permission visible avant d'allumer et repliable.
   À mettre à jour avec : `docs/media/demo-src/capture.mjs` (scène `autonomy`), recettes ouvertes.

**Lot 2 — Autonomie et objectif, dits clairement** (web, + une décision)
3. *La phrase et les états* — `web/src/components/goal-panel.tsx`, `web/src/routes/project.tsx:466`,
   `web/src/components/home-dashboard.tsx:222`, `web/src/i18n/messages/goal.ts`, `project.ts`,
   `autonomy-settings.tsx` (ligne « Objectif actif », après le lot 1).
4. *Pause pour budget* — décision de l'opérateur d'abord ; puis `bridge/autonomy.ts` (`endOfLot`,
   `idleRefusal`), `bridge/autonomy.test.ts`, amendement de l'ADR 0056. Ou seulement un texte.

**Lot 3 — Réglages du projet en quatre sections** (web seul ; à caler avec le lot A « Fusion »)
5. *Sections* — `web/src/routes/repo-settings.tsx`, `autonomy-settings.tsx` (ne garde que
   l'autonomie), nouveaux `web/src/components/project-review-settings.tsx` (allers-retours, barrière,
   fusion sans PR, export du plan, puis le bloc Fusion) et `project-agents-settings.tsx` (modèles,
   outils gardés, `RepoFlow`), `web/src/i18n/messages/project.ts`.

**Lot 4 — Réglages de l'app lisibles** (web seul)
6. *Onglet Agents* — `web/src/components/gate-control.tsx`, `flows-control.tsx`,
   `web/src/routes/settings.tsx` (sous-titres, dépôts réglés d'abord, « Tous les dépôts » replié).
7. *Onglet dans l'URL, onglet Voix* — `web/src/routes/settings.tsx`,
   `web/src/i18n/messages/settings.ts`.

**Lot 5 — Facultatif**
8. *Valeur globale de « À fond »* — `bridge/db.ts` (`board_pref`), `bridge/board-routes.ts`,
   `skills/herdwise/SKILL.md`, `web/src/components/max-agents-control.tsx` (voisin),
   `web/src/lib/autonomy-level.ts`. Seulement si 3 lots de front ne convient pas partout.
9. *Écran pour le délai de mise de côté des recettes* (`recette_aside_days`) — `web/src/routes/recette.tsx`.

## Ce que je n'ai pas vérifié

- **Rien n'a été modifié ni saisi sur l'instance réelle** : les défauts du constat 6 et le comportement
  du constat 3 sont lus dans le code, pas reproduits.
- Le nombre de gestes est compté sur les captures et le code, pas chronométré main sur téléphone ;
  « Réglages sous Plus » est vu sur la capture de la page Projet, pas cliqué.
- Les feuilles Templates, Flux et Barrière, la feuille de lancement d'un lot et l'onglet Pairs avec
  un pair appairé n'ont pas été ouverts.
- Le bloc Fusion n'existe pas encore côté web (lot A : bridge seul, non commité) ; son contenu vient
  de `docs/revues/fusion-en-equipe.md`, pas d'un écran.
- Si la règle Claude Code posée dans `~/.claude/settings.json` vaut bien pour tous les projets :
  l'aide de l'app le dit, je ne l'ai pas testé.
- Aucun test avec lecteur d'écran ; contraste et tailles de cible non mesurés.
- Grand écran : seuls « Réglages du projet » et « Agents » ont été regardés de près.

## Cartes proposées

1. **Niveaux d'autonomie : Manuel, Prudent, À fond** — un sélecteur calculé sur les réglages existants, les contrôles fins repliés dessous.
2. **Autonomie ou objectif : la phrase qui tranche** — même explication dans le panneau Objectif et sous le niveau, et la ligne fausse de la page Projet corrigée.
3. **Objectif en pause pour budget : qui a la main ?** — faire décider l'opérateur, puis écrire le texte ou retenir l'autonomie.
4. **Réglages du projet en quatre sections** — Autonomie, Relecture et fusion, Agents du projet, Équipe et machines, avec le flux par défaut et le bloc Fusion à leur place.
5. **Réglages → Agents sans la liste de tous les dépôts** — dépôts réglés d'abord, le reste replié, sous-titres, onglet dans l'URL.
6. **Un onglet Voix** — sortir la dictée et la voix payante de « Système ».
