# 0088 — L'orchestrateur ne démarre un chef de lui-même que sur un réglage à part, éteint par défaut

**Status:** Accepted
**Date:** 2026-12-28
**Complète :** [0087](./0087-un-chef-par-phase-sous-l-orchestrateur.md) (« Qui le démarre »).

## Context

Sous 0087, toute autonomie active permettait à l'orchestrateur de démarrer un chef, sans réglage visible ni
critère dans ses consignes. Un chef coûte un agent de plus en continu.

## Decision

- **Un réglage par dépôt, « Chefs de phase automatiques »**, éteint par défaut, dépôts existants compris.
  L'orchestrateur vivant démarre ou relance un chef si l'autonomie est active **et** le réglage allumé ;
  sinon 403. L'opérateur, lui, n'en dépend pas. L'éteindre n'arrête aucun chef.
- **Il n'appartient à aucun niveau** : Prudent et Plein gaz disent ce qui se lance, pas combien d'agents
  veillent. Changer de niveau ne le touche pas, l'allumer ne fait pas passer en « Personnalisé ».
- **Le critère est dit avec le droit** : une grosse phase, au moins deux phases indépendantes en même temps,
  peu de choix pour l'opérateur ; jamais une phase courte ou qui l'attend. L'orchestrateur annonce le chef.

## Consequences

Un dépôt déjà autonome perd ce droit jusqu'à ce que l'opérateur l'allume. Le critère reste une consigne : le
bridge ne vérifie que le réglage et la borne de trois.
