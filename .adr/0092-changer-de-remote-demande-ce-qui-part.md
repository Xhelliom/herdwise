# 0092 — Changer de remote demande ce qui part

**Status:** Accepted
**Date:** 2026-12-29
**Amende :** [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) § 6 (l'activation sur un autre remote).

## Context

Les lecteurs d'un remote ne sont pas ceux d'un autre, et ce qui entre dans un historique git y reste. Le
consentement de 0048 § 1 vaut pour un remote, pas pour le suivant.

## Decision

- Partager sur un **autre** remote exige un choix : « À partir de maintenant » ou « Tout l'historique ».
  L'écran n'en coche aucun ; sans lui, le bridge refuse (409, `kind: "history"`).
- **À partir de maintenant** : l'état actuel (cartes, phases, lots, roadmap, et le profil de la personne qui
  partage) dans un historique neuf. Les refs de l'ancien remote sont mises de côté sous
  `refs/collie-board/kept/`, qu'aucun envoi ne lit ; les anciennes discussions s'y lisent encore.
- **Tout l'historique** : la branche est créée sur le nouveau remote avec ses commits.
- « Autre » se juge sur les **adresses** du remote, pas sur son nom. Leur empreinte est gardée dans une ref, à
  côté du journal qu'elle décrit. Si on ne peut pas savoir, on demande.
- Un remote qui porte déjà un board garde la règle de 0048 § 6, et l'écran le dit.

## Écarté

- **Un choix par défaut**, même le plus prudent : l'un des deux est irréversible, l'autre laisse des
  discussions derrière. C'est à l'opérateur de le dire.
- **Garder le dernier remote en base** : une sauvegarde restaurée ramènerait le réglage sans les refs dont il parle.
- **Supprimer les anciennes refs** : une image qui n'est que là serait perdue.

## Consequences

- Une adresse qui change de forme (ssh, https) pour le même dépôt repose la question.
- L'adresse changée **pendant** le partage (`git remote set-url`) n'est pas un geste du board : rien n'est
  demandé. La doc dit d'arrêter le partage avant.
- Le texte des cartes part tel quel dans les deux cas.
