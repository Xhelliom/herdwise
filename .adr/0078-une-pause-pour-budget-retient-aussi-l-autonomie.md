# 0078 — Une pause pour budget retient aussi l'autonomie

**Status:** Accepted (décision de l'opérateur, 08/12) — amends [ADR 0056](./0056-a-repo-has-one-objective-the-operator-sets-and-validates.md) (not edited)

## Context

0056 dit : une borne atteinte met l'objectif en pause, et « en pause, l'autonomie 0030/0047 reprend la
main ». Un budget épuisé (lots au plus, % du quota, échéance) pouvait donc laisser l'autonomie lancer le
lot suivant : la borne posée par l'opérateur n'arrêtait rien (revue des réglages, constat 3).

## Decision

**Un objectif mis en pause par son budget retient l'autonomie du dépôt.** Ni fin de lot, ni départ à vide,
ni lot non planifié créé par un pane ne lance quoi que ce soit tant que l'opérateur n'a pas répondu :
reprendre l'objectif, **augmenter** son budget, le valider ou l'abandonner. Le refus dit « budget de
l'objectif atteint ». Planifier un lot reste permis, et le lancement par l'opérateur aussi.

La cause de la pause est écrite (`goal.held`), pas déduite : le quota de la semaine redescend tout seul, et
la déduire relâcherait l'autonomie sans réponse de personne.

Une pause demandée par l'opérateur, ou posée sur un gate ou une CI rouge, garde la règle de 0056.

## Consequences

- Budget augmenté sans reprise : l'objectif reste en pause, et l'autonomie reprend la main comme après une
  pause demandée.
- Un objectif déjà en pause à la mise à jour n'est pas retenu : sa cause n'avait pas été écrite.
