# 0094 — Un board hors du dépôt du code n'y écrit que des titres

**Status:** Accepted
**Date:** 2026-12-29
**Amende :** [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) § 1 (le partage), [0075](./0075-un-commit-lisible-par-carte-pose-par-le-board-et-fusion-en-rebase.md) (le corps des commits).

## Context

Un projet au code public peut partager son board sur un second dépôt, privé. Le board écrivait quand même dans
celui du code : la PR de plan (roadmap, décisions, bilans), la demande et les critères en description de PR, et
les premières lignes de la demande dans le commit de chaque carte.

## Decision

Quand le board est **à part**, c'est-à-dire partagé sur un autre dépôt que celui du code :

- **La PR de plan est coupée par défaut.** Un choix de l'opérateur est gardé. L'allumer demande un accord si le
  dépôt du code est public ou de visibilité inconnue ; le bridge le refuse sans lui (409).
- **Une PR ou un commit écrit par le board** porte le titre et « Carte Herdwise <numéro court> ». La mise en prod
  liste les titres, sans les phases.
- **L'agent reçoit une consigne** : ne rien citer d'une discussion. Ce n'est pas une barrière.
- « À part » se juge sur **toutes les adresses** (lecture et envoi) des deux remotes, sans regarder leur nom ni le
  protocole. Le dépôt du code est `origin` ; sans `origin`, n'importe quel remote. **Dans le doute, à part.**

Non partagé, ou partagé dans le dépôt du code : rien ne change.

## Écarté

- **Se fier à la visibilité GitHub pour tout décider** : un dépôt de code privé a aussi d'autres lecteurs, et elle
  n'est lisible que sur GitHub.
- **Cacher aussi le titre** : la branche et l'historique deviendraient illisibles. Un rappel à la création suffit.
- **Réécrire les PR déjà ouvertes** : GitHub garde l'historique des descriptions, ce serait une fausse promesse.

## Consequences

- Avant cette décision, « allumé » n'était pas distingué de « jamais choisi » en base : les deux valent « aucun
  choix », donc coupé. Seul un « coupé » ancien est reconnu.
- Un export allumé avant de déplacer le board reste allumé, sans nouvelle question.
- Dans un fork, `gh` peut ouvrir la PR sur le dépôt d'amont ; seul `origin` est comparé.
- Un alias ssh (`git@github-perso:…`) et l'adresse normale du même dépôt passent pour deux dépôts : à part.
