# 0089 — La carte qui apporte la base au lot la donne pour second parent, et trois conflits de suite suffisent

Statut : Accepté. Amende [0075](./0075-un-commit-lisible-par-carte-pose-par-le-board-et-fusion-en-rebase.md) (le commit à parent unique).

## Context

Quand la PR d'un lot est en conflit avec la base, l'agent d'une carte fusionne `origin/<base>` dans la
branche de sa carte, puis `foldIntoLot` repose la carte sur le lot. En un commit à parent unique (0075),
le contenu de la base arrivait mais pas sa parenté : git voyait toujours les deux côtés changer les mêmes
lignes, et la PR restait en conflit. Aux tours suivants la carte était « déjà posée » et rien n'était
écrit. Vu en vrai : le même conflit rendu à l'agent des centaines de fois en une nuit, sans arrêt, car
`maxRounds` ne compte que les renvois du lead.

## Decision

- **Quand la carte contient des commits de la vraie base du lot (`lotBase`, sur origin) que le lot n'a
  pas, le commit posé prend ce commit de la base comme second parent.** Jamais la branche de la carte :
  ses commits de travail n'entrent pas dans l'historique. La parenté manquante justifie à elle seule un
  commit, même si la carte est déjà posée ou si l'arbre du lot ne change pas.
- Sans base nouvelle, rien ne change : un commit à parent unique.
- **Un garde-fou borne toute boucle de conflit** (carte contre lot, PR, fusion directe) : après 3 conflits
  rendus à l'agent sans qu'une PR ou une fusion soit passée, le suivant arrête la carte (`run.halted`) en
  citant les fichiers. Une PR que GitHub trouve ensuite en conflit n'est pas passée ; un repli dans le lot
  ne compte pas non plus, puisque la boucle d'origine se repliait à chaque tour.
- **Cet arrêt est une décision de l'opérateur** ([0055](./0055-the-orchestrator-may-resume-a-lot-halted-for-a-mechanical-reason.md)) :
  l'orchestrateur ne le reprend pas seul. La reprise remet le compte à zéro.

## Consequences

- La branche du lot contient alors un commit de fusion : GitHub peut refuser le rebase, et la PR retombe
  sur le squash déjà prévu par 0075. Le détail par carte est perdu sur la base pour ce lot-là.
- Écarté : réécrire la branche du lot sur la nouvelle base. Elle est déjà publiée, et 0075 interdit de la
  réécrire.
