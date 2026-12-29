# Architecture decision records

Decisions with a **blast radius wider than the diff that made them** — the ones a future
contributor (or a future agent) would otherwise re-derive from scratch, or quietly reverse because
the reasoning lived only in a PR thread.

One file per decision, numbered in the order they were accepted:

```
.adr/NNNN-kebab-case-title.md
```

Format is [Michael Nygard's](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions):
**Context** (the forces, including what was actually measured), **Decision** (what we do, in the
imperative), **Consequences** (what this costs, and what would justify revisiting it).

## When to write one

Write an ADR when a decision **closes off an option someone will reasonably propose again**. The
signal is that you find yourself explaining *why not* rather than *how*.

- ✅ "We manage exactly one front door" — a NetBird PR, then a Cloudflare Tunnel PR, then a ZeroTier PR
- ✅ "Polling, not an event stream" — perennial, and the reasoning isn't obvious from the code
- ❌ "Use Vitest for the web suite" — that's just what the repo does; `CLAUDE.md` covers it
- ❌ Anything already legible from the code, a test name, or a commit message

## Relationship to the other docs

Nothing here restates what lives elsewhere; the point is the *reasoning*, once.

| Where | What belongs there |
| --- | --- |
| [`CLAUDE.md`](../CLAUDE.md) | The **rule** — short, normative, linking here for why |
| [`ARCHITECTURE.md`](../ARCHITECTURE.md) | How the system is **built**, as it stands today |
| [`README.md`](../README.md) | How an operator **runs** it |
| `.adr/` | Why a road **wasn't** taken |

A superseded ADR is never deleted or edited into agreement with the present. Mark it
`Superseded by NNNN` and write the new one — the wrong turn is the useful part.

## Index

| # | Decision | Status |
| --- | --- | --- |
| [0001](./0001-one-managed-front-door.md) | Collie manages exactly one front door | Amended by [0046](./0046-multi-machine-un-collie-central-et-des-noeuds.md) |
| [0002](./0002-a-manual-status-ends-the-session-not-the-pane.md) | A manual status ends the session, never the pane | Accepted |
| [0003](./0003-vaul-owns-the-sheet-gesture.md) | Vaul owns the sheet gesture | Accepted |
| [0004](./0004-the-terminal-mirror-uses-the-platform-mono.md) | The terminal mirror uses the platform's mono | Accepted |
| [0005](./0005-one-tag-per-card-its-colour-derived-from-its-name.md) | One tag per card, its colour derived from its name | Accepted |
| [0006](./0006-the-board-scopes-by-repo-and-remembers-it.md) | The board scopes by repo with a chip strip, and remembers the scope | Accepted |
| [0007](./0007-the-idle-lock-is-a-pause-not-a-gate.md) | The idle lock is a pause, not a gate | Accepted |
| [0008](./0008-the-user-unit-cannot-have-a-mount-namespace.md) | The user unit cannot have a mount namespace | Accepted |
| [0009](./0009-the-usage-gauge-shells-out-to-the-cli-not-the-copilot.md) | The usage gauge shells out to the CLI, not the copilot | Accepted |
| [0010](./0010-an-agent-filed-card-is-traced-on-the-card.md) | An agent-filed card is traced on the card, not on the session | Accepted |
| [0011](./0011-the-board-may-raise-an-alert-that-can-retract.md) | The board may raise its own alerts, if they can retract | Amended by [0069](./0069-une-alerte-doit-demander-un-geste.md) |
| [0012](./0012-the-review-is-markdown-the-app-already-renders.md) | The review is Markdown the app already renders | Accepted |
| [0013](./0013-the-bridge-does-not-know-its-consumers.md) | The bridge does not know its consumers | Amended by [0046](./0046-multi-machine-un-collie-central-et-des-noeuds.md) |
| [0014](./0014-a-conflicting-pr-does-not-file-the-card.md) | A PR that conflicts does not file its card; a filed card reopens on demand | Accepted |
| [0015](./0015-a-card-forks-from-the-more-complete-base.md) | A card forks from the more complete of the local base and origin's | Partially superseded by [0034](./0034-a-card-after-a-merged-predecessor-forks-from-the-base.md) |
| [0016](./0016-the-version-is-cut-on-main-by-ci.md) | The version is cut on main by CI; a branch only drops a fragment | Partially superseded by [0074](./0074-une-version-par-jour-et-non-par-fusion.md) |
| [0017](./0017-a-run-is-consent-given-once-over-a-chosen-set-of-cards.md) | A run is consent given once, over a chosen set of cards | Accepted |
| [0018](./0018-no-parasite-cards-from-a-review.md) | A review files no parasite cards | Accepted |
| [0019](./0019-an-agents-note-retracts-with-its-pane-or-in-ten-minutes.md) | An agent's note retracts with its pane, or in ten minutes | Amended by [0069](./0069-une-alerte-doit-demander-un-geste.md), [0071](./0071-la-fin-d-un-lot-est-poussee-par-le-board.md) |
| [0027](./0027-the-board-merges-the-pr-when-github-will-not.md) | The board merges the PR itself when GitHub's auto-merge is not there | Partially superseded by [0036](./0036-github-not-answering-yet-is-a-wait-and-only-a-landing-files-the-card.md) |
| [0029](./0029-the-board-reads-the-prs-checks-before-it-merges.md) | The board reads the PR's GitHub checks before it merges | Amended by [0036](./0036-github-not-answering-yet-is-a-wait-and-only-a-landing-files-the-card.md) |
| [0030](./0030-the-orchestrator-may-launch-a-lot-when-the-operator-allows-it-per-project.md) | The orchestrator may launch a lot when the operator allows it, per project | Amended by [0047](./0047-the-orchestrator-may-start-a-lot-when-nothing-runs-if-the-operator-allows-it.md) |
| [0031](./0031-a-pipeline-is-an-ordered-list-of-roles-run-inside-a-run.md) | A pipeline is an ordered list of roles, chained only inside a run | Accepted |
| [0032](./0032-a-flow-is-a-named-pipeline-kept-in-the-board.md) | A flow is a named pipeline, kept in the board | Accepted |
| [0033](./0033-a-report-is-read-from-the-journal-the-narrative-is-the-only-thing-stored.md) | A report is read from the journal; the narrative is the only thing stored | Accepted |
| [0034](./0034-a-card-after-a-merged-predecessor-forks-from-the-base.md) | A card after a merged predecessor forks from the base, not from its branch | Accepted |
| [0036](./0036-github-not-answering-yet-is-a-wait-and-only-a-landing-files-the-card.md) | "GitHub has not answered yet" is a wait, and only a landing files the card | Accepted — amended by [0084](./0084-fusion-apres-relecture-un-autre-compte-approuve-le-dernier-commit.md) |
| [0037](./0037-a-finished-turn-is-read-at-the-passage-not-at-done.md) | Un tour fini se lit au passage working→idle, pas à l'état `done` | Accepted |
| [0046](./0046-multi-machine-un-collie-central-et-des-noeuds.md) | Multi-machine : un Collie central et des nœuds | Partially superseded by [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md), amended by [0049](./0049-appairage-de-pairs-par-code-depuis-l-ui.md) and [0050](./0050-every-action-runs-ctl-ts-because-herdr-allows-one-command-per-id.md) |
| [0047](./0047-the-orchestrator-may-start-a-lot-when-nothing-runs-if-the-operator-allows-it.md) | L'orchestrateur peut démarrer un lot quand rien ne tourne, si l'opérateur l'a permis | Accepted |
| [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) | Board partagé par git, de pair à pair, multi-utilisateur | Amended by [0051](./0051-le-droit-launch-par-pair-suffit-l-autonomie-reste-a-l-orchestrateur-local.md), [0080](./0080-la-branche-du-board-partage-s-appelle-herdwise-board.md), [0081](./0081-les-images-d-une-discussion-voyagent-sur-la-branche-du-board.md), [0091](./0091-une-ligne-du-journal-partage-est-verifiee-a-la-reception.md) |
| [0049](./0049-appairage-de-pairs-par-code-depuis-l-ui.md) | Appairage de pairs par code, depuis l'UI | Accepted |
| [0050](./0050-every-action-runs-ctl-ts-because-herdr-allows-one-command-per-id.md) | Every action runs `ctl.ts`, because Herdr allows one command per action id | Accepted |
| [0051](./0051-le-droit-launch-par-pair-suffit-l-autonomie-reste-a-l-orchestrateur-local.md) | Le droit `launch` par pair suffit ; l'autonomie reste à l'orchestrateur local | Accepted |
| [0052](./0052-collie-v2-sur-herdr-core.md) | Collie V2 sur herdr-core : même cerveau, nouveau moteur, le projet au centre | Accepted |
| [0053](./0053-a-custom-page-is-served-inert-under-its-own-csp.md) | A custom page is served inert, under its own CSP, never the board's | Accepted |
| [0054](./0054-update-runs-ctl-ts-everywhere-with-a-bash-twin-the-bridge-invokes.md) | `update` runs `ctl.ts` everywhere, with a bash twin the bridge invokes | Accepted |
| [0055](./0055-the-orchestrator-may-resume-a-lot-halted-for-a-mechanical-reason.md) | L'orchestrateur peut reprendre un lot arrêté pour une raison mécanique | Accepted — amends [0017](./0017-a-run-is-consent-given-once-over-a-chosen-set-of-cards.md), extends [0030](./0030-the-orchestrator-may-launch-a-lot-when-the-operator-allows-it-per-project.md) |
| [0056](./0056-a-repo-has-one-objective-the-operator-sets-and-validates.md) | Un dépôt a un objectif, que l'opérateur fixe et valide | Accepted — amended by [0057](./0057-the-orchestrator-may-write-the-objective-on-the-operators-spoken-yes.md) |
| [0057](./0057-the-orchestrator-may-write-the-objective-on-the-operators-spoken-yes.md) | L'orchestrateur peut écrire l'objectif, sur l'accord oral de l'opérateur | Accepted — amends [0056](./0056-a-repo-has-one-objective-the-operator-sets-and-validates.md) |
| [0058](./0058-a-card-in-the-operators-hand-is-off-limits-to-the-lead.md) | Une carte « en main » de l'opérateur est hors de portée du lead | Accepted |
| [0059](./0059-le-fork-est-independant-ni-briques-proposees-ni-rebase.md) | Le fork est indépendant : ni briques proposées à l'amont, ni rebase | Accepted — partially supersedes [0024](./0024-the-board-speaks-the-operators-language-through-a-typed-catalog.md) |
| [0060](./0060-un-champ-inconnu-sur-une-carte-est-refuse-jamais-ignore-ni-alias.md) | Un champ inconnu sur une carte est refusé, jamais ignoré ni pris pour un alias | Accepted |
| [0062](./0062-le-copilote-est-actif-a-l-installation-pas-a-la-mise-a-jour.md) | Le copilote est actif à l'installation, jamais allumé par une mise à jour | Accepted |
| [0063](./0063-l-operateur-fixe-combien-de-lots-l-orchestrateur-garde-ouverts.md) | L'opérateur fixe combien de lots l'orchestrateur garde ouverts | Accepted — supersedes « un lot à la fois » of 0047 and 0056; amended by [0084](./0084-fusion-apres-relecture-un-autre-compte-approuve-le-dernier-commit.md) |
| [0066](./0066-l-agent-d-aide-lit-le-guide-et-ne-fait-aucun-geste-reserve.md) | L'agent d'aide lit le guide et ne fait aucun geste réservé | Accepted |
| [0069](./0069-une-alerte-doit-demander-un-geste.md) | Une alerte demande un geste, et un lot n'a qu'une entrée de cloche | Accepted |
| [0070](./0070-une-notification-dit-le-projet-le-fait-et-le-geste.md) | Une notification dit le projet, le fait et le geste, dans la langue de l'app | Accepted — amends 0038 |
| [0071](./0071-la-fin-d-un-lot-est-poussee-par-le-board.md) | La fin d'un lot est poussée par le board, l'orchestrateur ne pousse que ses questions | Accepted — supersedes 0040, amends 0019 and 0069 |
| [0072](./0072-six-fichiers-du-bridge-lancent-des-processus.md) | Six fichiers du bridge lancent des processus, en argv, et la liste est fermée | Accepted — corrects the list in 0009, 0020 and 0065 |
| [0073](./0073-everything-meant-for-the-public-is-written-in-english.md) | Everything meant for the public is written in English | Accepted |
| [0074](./0074-une-version-par-jour-et-non-par-fusion.md) | Une version par jour, et non par fusion | Accepted — partially supersedes 0016 |
| [0075](./0075-un-commit-lisible-par-carte-pose-par-le-board-et-fusion-en-rebase.md) | Un commit lisible par carte, posé par le board dans `foldIntoLot` ; la PR d'un lot de plusieurs cartes fusionnée en rebase | Accepted — amends 0041; amended by [0089](./0089-la-carte-qui-apporte-la-base-la-donne-pour-second-parent.md) |
| [0076](./0076-collie-board-devient-herdwise-anciens-noms-acceptes.md) | Collie Board devient Herdwise ; `COLLIE_BOARD_*`, `x-collie-pane` et l'ancien script restent acceptés, la mise à jour migre l'install | Accepted — amended by [0080](./0080-la-branche-du-board-partage-s-appelle-herdwise-board.md) |
| [0077](./0077-le-board-ne-fusionne-jamais-dans-une-branche-protegee.md) | Le board ne fusionne jamais dans une branche protégée (base lue sur la PR GitHub, refus en une phrase, PR laissée ouverte) ; une carte d'agent ne vise pas une branche protégée | Accepted (en partie) — amended by [0084](./0084-fusion-apres-relecture-un-autre-compte-approuve-le-dernier-commit.md) |
| [0078](./0078-une-pause-pour-budget-retient-aussi-l-autonomie.md) | Une pause d'objectif due au budget retient aussi l'autonomie | Accepted — amends 0056 |
| [0079](./0079-les-images-d-un-document-sont-lues-dans-l-arbre-git.md) | Les images d'un document sont lues dans l'arbre git, par chemin relatif, jamais d'URL externe ni de SVG | Accepted |
| [0080](./0080-la-branche-du-board-partage-s-appelle-herdwise-board.md) | La branche du board partagé s'appelle `herdwise-board` ; l'ancienne est lue et unie tant qu'elle existe, jamais supprimée par le board | Accepted — amends 0048, 0064, 0076 |
| [0081](./0081-les-images-d-une-discussion-voyagent-sur-la-branche-du-board.md) | Les images d'une discussion voyagent sur la branche du board partagé, dans `discussions/`, jamais sur la principale | Accepted — amends 0048 |
| [0082](./0082-la-voix-recoit-l-etat-du-board-et-repond-seule-a-ce-qui-y-est-ecrit.md) | La voix en direct reçoit l'état du board (titres de cartes et de lots compris) et répond seule à ce qui y est écrit ; tout le reste est délégué | Accepted — amends 0067 |
| [0083](./0083-le-bridge-remet-la-reponse-a-la-voix-le-telephone-est-le-repli.md) | Le bridge remet la réponse de l'agent à la voix dès qu'elle arrive ; le téléphone ne la dit que si le bridge n'a pas pu | Accepted — amends 0067, 0068 |
| [0084](./0084-fusion-apres-relecture-un-autre-compte-approuve-le-dernier-commit.md) | « Fusion : après relecture » : un autre compte, membre du projet, approuve le dernier commit ; en attendant, une attente sans plafond qui ne bloque rien | Accepted — amends 0036, 0043, 0063, 0077 |
| [0086](./0086-a-backup-is-prepared-as-a-file-never-streamed-by-hand.md) | A backup is prepared as a file, then served: Bun buffers a generated response whole and ends a failed one normally | Accepted |
| [0087](./0087-un-chef-par-phase-sous-l-orchestrateur.md) | Un chef par phase, sous l'orchestrateur : il ne lance rien et l'opérateur ne lui parle pas | Accepted — extends 0021, 0023 |
| [0088](./0088-le-chef-de-phase-automatique-est-un-reglage-a-part.md) | L'orchestrateur ne démarre un chef de lui-même que sur un réglage à part, éteint par défaut | Accepted — extends 0087 |
| [0089](./0089-la-carte-qui-apporte-la-base-la-donne-pour-second-parent.md) | La carte qui apporte la base au lot la donne pour second parent ; trois conflits de suite rendus à l'agent, puis la carte s'arrête | Accepted — amends 0075 |
| [0090](./0090-un-message-court-et-le-contenu-complet-en-piece-jointe.md) | Dans un fil, un agent écrit 500 caractères au plus et met le contenu complet en pièce jointe ; ni réécriture par un modèle, ni deux fils | Accepted — précise 0087 |
| [0091](./0091-une-ligne-du-journal-partage-est-verifiee-a-la-reception.md) | Une ligne du journal partagé est vérifiée à la réception : date (24 h au plus, sinon elle attend), machine, type ; une ligne écartée reste dans git et est comptée | Accepted — amends 0048 |
| [0092](./0092-changer-de-remote-demande-ce-qui-part.md) | Partager un board sur un autre remote demande ce qui part : l'état actuel seul, ou tout l'historique ; sans choix, refusé | Accepted — amends 0048 |
| [0093](./0093-rejoindre-un-projet-est-un-seul-parcours-et-l-invitation-n-a-pas-de-secret.md) | Rejoindre un projet est un seul parcours ; l'invitation git n'a pas de secret, l'accès au code et au board sont montrés séparément, le partage vient du geste | Accepted — completes 0048, 0092 |
| [0094](./0094-un-board-hors-du-depot-du-code-n-y-ecrit-que-des-titres.md) | Un board partagé hors du dépôt du code n'y écrit que des titres et un numéro de carte : PR de plan coupée sauf choix, comparaison par les adresses, dans le doute rien n'est publié | Accepted — amends 0048, 0075 |
| [0095](./0095-les-membres-d-un-projet-sont-ceux-de-github.md) | Les membres d'un projet sont ceux de GitHub, lus à la demande, sans liste dans le board ; inviter et retirer sont à l'opérateur, un compte n'est rapproché d'une personne que sur preuve | Accepted — completes 0051, 0093 |
| [0096](./0096-le-depot-prive-du-board-est-note-avant-d-etre-cree.md) | Le dépôt privé du board est noté dans le clone avant d'être créé, relu privé avant d'être branché, jamais supprimé ; un nom déjà pris n'est pas réutilisé | Accepted — completes 0092, 0094 |
