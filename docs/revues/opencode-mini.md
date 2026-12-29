# OpenCode : lancer les agents dans l'interface « mini » ?

Revue du 29/12/2026, sur `d0c606dc8`. Aucun code modifié. Essais dans des bacs isolés (HOME, `XDG_*`, ports,
herdr-core et bridge à part), avec un faux modèle local qui répond toujours pareil. Versions : OpenCode
2.6.7, 2.0.12, 1.19.6 ; hc 0.1.23.

## Recommandation : oui, par défaut, sans réglage

Sous herdr-core, Herdwise lance `opencode mini --model <fournisseur/modèle#variante>`. Un prérequis, **dans la
même livraison** : corriger les commandes `/` proposées au téléphone (constat 1), sinon « /sessions » compacte
la conversation.

Pas d'option dans les réglages : je n'ai pas trouvé de cas où l'interface complète fait mieux depuis un
téléphone, sauf `/undo`, `/models` et `/sessions`. Qui la veut l'ouvre dans son terminal, sur la même
conversation (`opencode --session <id>`).

**Ce que ça simplifie**

- `--model` passe au lancement, variante comprise : `bridge/model-file.ts` et l'`opencode.json` écrit à côté des
  worktrees peuvent partir. Le modèle par défaut atteint aussi « Nouvel agent » et l'orchestrateur, que le
  fichier ne touche pas (`bridge/model-file.ts:4-6`).
- La conversation défile comme du texte : pour une consigne de 400 lignes, hc relit 413 lignes en `mini`.
- Pas de fenêtre centrée, d'onglets ni de panneau latéral dans le miroir.
- Si le service d'arrière-plan ne démarre pas, `mini` s'arrête avec l'erreur et la marche à suivre.
  L'interface complète réessaie chaque seconde (32 fois ce soir sur cette machine).

**Ce qu'on perd**

- Les commandes `/models`, `/sessions`, `/undo`, `/redo`, `/share`, `/thinking`, `/details`, `/help`. Le
  changement de modèle reste dans le menu `ctrl+p` ; je n'y ai pas cherché les autres.
- `--auto` (tout autoriser) : `mini` le refuse. Herdwise ne s'en sert pas ; la section `permission` de la
  configuration fait foi dans les deux interfaces.

## Ce qui a été essayé (2.6.7, sauf mention)

| Point | `mini` | Interface complète |
| --- | --- | --- |
| Au repos / au travail | vu | vu |
| Autorisation → « attend quelqu'un » | **oui** (`blocked`, `permission`), vu jusque dans l'API de Herdwise | oui |
| Question → « attend quelqu'un » | **oui** (`blocked`, `question`), idem | oui |
| Répondre à l'autorisation depuis Herdwise | accepter : texte forcé, qui vaut Entrée ; refuser : Échap, motif, Entrée (le motif arrive à l'agent) | accepter : idem ; refus non essayé |
| Répondre à la question depuis Herdwise | flèches + Entrée, chiffre, ou réponse libre | chiffre |
| Interrompre | Échap deux fois | non essayé |
| Consigne de 27 Ko | entière, collée ou par `--prompt` | non essayé |
| Lancement par `launchAgent()` + `promptAndConfirm()` | prêt en 3,3 s, consigne prise | non essayé |
| `--model`, variante `#low` / `#xhigh` | bon modèle, bon effort reçus | `--model` refusé |
| Modèle inconnu | s'ouvre, puis « Model unavailable » au premier tour | non essayé |
| Reprise `--session <id>` | oui, historique réaffiché | oui, sur la même conversation |
| Reprise `--continue` | prend la dernière conversation **du dossier**, même ouverte ailleurs | non essayé |
| Mode lecture | conversation trouvée, réponses de l'agent absentes | idem (une autre carte s'en occupe) |

**Versions**

| Version | `mini` existe ? | État visible sous hc ? |
| --- | --- | --- |
| 2.6.7 | `opencode mini` | oui |
| 2.0.12 | `opencode mini` | **non**, dans les deux interfaces |
| 1.19.6 | `opencode --mini` ; `opencode mini` échoue (« Failed to change directory ») | non en `--mini` ; complète : pas d'état après 12 s, écran vide, non concluant |

## Constats, du plus important au moins important

### 1. Une commande `/` absente de `mini` en lance une autre — effort S

- **Où** : `web/src/lib/agent-commands.ts:194` (liste OpenCode, faite pour l'interface complète).
- **Ce qui se passe** : `mini` prend la première commande qui ressemble. Reproduit dans des terminaux neufs :
  `/models` lance `/automation` (un tour d'agent), `/sessions` lance `/compact`. `/undo`, `/thinking` et `/help`
  restent dans la zone de saisie et se collent au message suivant. `/compact`, `/new` et `/exit` marchent.
- **Pourquoi ça compte** : ces boutons sont à un toucher sur le téléphone, et `/compact` ne se défait pas.
- **Proposition** : réduire la liste à ce que `mini` affiche : `/compact`, `/new`, `/init`, `/review`, `/goal`,
  `/editor`, `/automation`, `/exit`. Un OpenCode complet ouvert à la main perd alors quelques raccourcis.

### 2. OpenCode 2.0.12 ne peut pas être lancé par Herdwise sous hc — effort S

- **Où** : `bridge/cards.ts:608` (`waitForAgentReady`), `bridge/mux/hc.ts:789` (prêt = l'agent dit son état).
- **Ce qui se passe** : la 2.0.12 ne dit rien. L'agent est ouvert et utilisable, mais Herdwise attend 60 s puis
  annonce « agent did not become ready within 60s ». Mesuré avec `mini` ; l'interface complète est tout aussi muette.
- **Pourquoi ça compte** : sur cette machine, `opencode` désigne la 2.0.12 (`~/.opencode/bin`) dans mon
  terminal, avant la 2.6.7 (`/usr/bin`). C'est aussi pourquoi `mini` n'a pas besoin de repli : les versions
  essayées qui posent problème sont muettes de toute façon.
- **Proposition** : quand l'attente échoue pour `opencode`, dire « Cette version d'OpenCode ne dit pas son
  état : mettez-la à jour », avec le chemin trouvé. La version minimale exacte reste à trouver, entre
  2.0.12 et 2.6.7.

### 3. Deux versions installées se coupent l'une l'autre — effort M

- **Ce qui se passe** : un seul service d'arrière-plan par utilisateur, noté dans
  `~/.local/state/opencode/service.json` (`version`, `pid`). Un OpenCode d'une autre version arrête ce service et
  lance le sien. Reproduit : un tour en cours en 2.0.12 est marqué « interrupted » dès l'ouverture d'une 2.6.7,
  puis repris (« Continuing after restart »). L'agent peut donc refaire une partie du travail.
- **En vrai ce soir** : entre 17:01 et 17:27, 13 démarrages du service, 8 en 2.0.12 et 5 en 2.6.7, et des écrans
  bloqués sur « Background service failed to start ». Dans mon bac, une seule bascule, pas de va-et-vient.
- **Comment prévenir**, sans lancer de processus (ADR 0072) :
  1. chercher tous les `opencode` du PATH et de `~/.opencode/bin`, liens suivis : deux fichiers différents = un
     doute, pas encore une alerte (deux copies peuvent avoir la même version) ;
  2. lire la fin de `~/.local/share/opencode/log/opencode.log` : chaque démarrage y écrit `cli starting
     version=…`. Deux versions dans la dernière heure = conflit avéré.
- **Où le dire** : une ligne « OpenCode » dans l'état de la machine (`bridge/about.ts:45`), avec les deux
  chemins, les deux versions et le geste : « Gardez-en une seule ». Lue à l'ouverture de la page, sans nouvelle
  boucle. Pas d'alerte sur le téléphone : l'ADR 0011 veut un fait dont on sait lire la fin, et une heure de
  journal calme ne le prouve pas.
- **Limite** : le PATH du bridge n'est pas forcément celui du terminal ; d'où l'ajout de `~/.opencode/bin`.
  Ce format de journal n'est pas une interface garantie : s'il change, la ligne disparaît, sans fausse alerte.

### 4. Un texte forcé pendant une autorisation l'accepte — effort S

- **Où** : `POST /api/pane/:id/reply` avec `force: true` (`bridge/server.ts`, `replyPane`).
- **Ce qui se passe** : le texte est ignoré et l'Entrée valide « Allow once ». Envoyer « non » a autorisé la
  commande dans l'interface complète ; même effet en `mini` avec un autre texte. Sans `force`, hc refuse :
  « t2 is blocked (permission) ».
- **Pourquoi ça compte** : dans l'app, seule la réponse libre aux questions force
  (`web/src/lib/free-text-action.ts:51`) ; un script ou un agent qui passe par l'API peut, lui, se tromper.
- **Proposition** : refuser `force` quand l'état est `blocked` de type `permission`. Exception : le motif d'un
  refus, qui a besoin de `force` aujourd'hui et qu'il faudra laisser passer après un Échap.

### 5. On répond, mais avec des touches — effort M

- **Où** : `web/src/lib/harness/` : seul Claude a ses boutons de réponse.
- **Ce qui se passe** : Herdwise signale la demande, mais l'utilisateur répond avec les touches du terminal.
- **Proposition** : trois boutons pour l'autorisation (une fois, toujours, refuser) et une liste pour la
  question. L'écran de `mini` est régulier et sans cadre, donc plus simple à lire que l'interface complète.

### 6. Le port du service est fixe — information

OpenCode 2.6.7 a voulu le port 49374 dans un bac pourtant isolé, et a échoué parce que le vrai service
l'occupait. Isoler `XDG_*` ne suffit donc pas : il faut `opencode service set port <port>`.

## Découpage proposé

1. **OpenCode : lancer en `mini` avec son modèle** (S-M) — ajouter `mini` aux arguments de lancement,
   `model_flag = "--model"` avec `fournisseur/modèle#variante` (`modelArgs`, `bridge/templates.ts:154`, n'ajoute
   aujourd'hui ni fournisseur ni variante), et la liste de commandes `/` du constat 1.
2. **Retirer l'`opencode.json` écrit par Herdwise** (S) — après la 1 : supprimer `bridge/model-file.ts` et
   effacer les fichiers déjà posés, seulement ceux qui portent la marque du board.
3. **Dire pourquoi un OpenCode trop ancien ne démarre pas** (S) — remplacer « did not become ready » par la
   cause et le geste.
4. **Prévenir quand deux OpenCode se disputent le service** (M) — la ligne « OpenCode » du constat 3.
5. **Répondre à OpenCode avec des boutons** (M) — autorisation et question, lues sur l'écran de `mini`.
6. **Ne jamais accepter une autorisation avec un texte forcé** (S) — le constat 4.

En attendant, sur cette machine : ne garder qu'un OpenCode, la 2.6.7. C'est ce qui débloque le plus vite.

## Non vérifié

- **herdr 0.9** : tout a été essayé sous herdr-core. L'état y vient d'un autre greffon ; à essayer avant la carte 1
  si une machine l'utilise encore.
- La première version qui dit son état, et les versions entre 2.0.12 et 2.6.7.
- Un vrai modèle : flux long, plusieurs questions d'un coup, sous-agents, « Always allow ».
- La réponse depuis l'app elle-même : j'ai passé par les mêmes routes, pas par l'écran du téléphone.
- La reprise automatique après un redémarrage : elle ne connaît que Claude (`bridge/resume-lost.ts`).
- Windows et macOS.
- Le premier message envoyé dès l'ouverture est parfois resté dans la zone de saisie, dans les deux interfaces,
  avec six lancements simultanés. `promptAndConfirm()` prévoit ce cas ; je ne l'ai pas provoqué à travers lui.
