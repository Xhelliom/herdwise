# 0085 — Passer en « Après relecture » désarme les auto-merges que le board a armés

**Status:** Accepted
**Date:** 2026-12-19
**Amende :** 0084 (lève sa limite « un auto-merge armé avant le passage reste armé »).

## Decision

- Au passage en `review`, le board lance `gh pr merge --disable-auto` sur les PR ouvertes du dépôt que
  **son journal** dit armées (`card.automerge_armed`), cartes et lots. Une PR armée à la main sur GitHub
  n'est pas touchée : c'est le geste d'une personne.
- Le réglage est enregistré d'abord. Une PR que GitHub n'a pas désarmée reste « armée » au journal ; les
  réglages la nomment tant que c'est le cas. Rien d'autre n'est stocké.
- Repasser en `auto` ne réarme rien.

## Consequences — limites assumées

- Pas de nouvel essai automatique : repasser par `auto` puis `review`, ou désarmer sur GitHub.
- Une carte déjà classée sur un auto-merge n'est pas rouverte : sa PR reste ouverte, et le board ne la
  fusionne pas après approbation — une personne le fait. Ses successeurs attendent cette fusion.
