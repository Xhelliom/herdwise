# 0091 — Une ligne du journal partagé est vérifiée à la réception

**Status:** Accepted
**Date:** 2026-12-29
**Amende :** [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) § 2 (ce qu'une ligne reçue doit être pour être appliquée).

## Decision

- **Date.** Une ligne s'applique quand son `hlc` est au plus 24 h devant l'horloge de la machine qui la
  lit. Avant, elle **attend** et n'avance jamais l'horloge locale (`Hlc.observe`). La règle ne dépend que
  de la ligne et de l'heure, pas du moment où elle a été reçue : une machine qui l'a lue tôt et une qui la
  lit tard finissent avec le même board.
- **Machine.** Le `pairId` du `hlc` est celui du fichier `<pairId>.jsonl`. Sinon, jamais appliquée.
- **Type.** Un `card.event` est d'un type que ce board émet (`PEER_EVENT_TYPES`, `bridge/journal.ts`).
  Un type inconnu attend une version qui le connaît, et s'applique alors.
- Une ligne écartée n'arrête pas les autres, reste dans git, et est gardée dans `journal_skipped`. Leur
  nombre est dans l'état de synchro du projet. Aucune notification.
- **Horloge déjà trop avancée.** Au premier fetch, le board du dépôt est relu en entier avec ces règles.
  Chaque machine **redate ses propres lignes** et elles seules : la nouvelle porte `fields.redated`, le
  `hlc` de celle qu'elle remplace, qui n'est alors plus appliquée nulle part. Un champ qu'une autre ligne
  avait déjà remplacé n'est pas repris.

## Écarté

- **Refuser pour toujours une ligne trop en avance.** Une machine qui la lit une fois sa date venue
  l'accepterait : les boards divergeraient.
- **La ramener à l'heure de réception.** Chaque machine lui donnerait une date différente.
- **Redater les lignes des autres.** Deux machines les redateraient différemment, et une signature ne vaut
  que pour ses propres lignes.

## Consequences — limites assumées

- Tant qu'une machine à l'horloge faussée n'est pas mise à jour, ce qu'elle écrit attend chez les autres.
  Si deux machines ont modifié le même champ, la dernière réparée l'emporte.
- Une machine dont l'horloge **retarde** de plus de 24 h voit les lignes récentes attendre ; elles
  s'appliquent dès que l'heure est juste. Elle ne redate rien : une carte modifiée « demain » le trahit.
  Le même signe retient la réparation d'une machine dont l'heure système, elle, a été dans le futur.
- Un type ajouté au board doit l'être à la liste : `bridge/journal-guard.test.ts` échoue sinon.
