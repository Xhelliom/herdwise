# 0096 — Le dépôt privé du board est noté avant d'être créé, et jamais supprimé

**Status:** Accepted
**Date:** 2026-12-29
**Complète :** [0092](./0092-changer-de-remote-demande-ce-qui-part.md) (changer de remote), [0094](./0094-un-board-hors-du-depot-du-code-n-y-ecrit-que-des-titres.md) (un board hors du dépôt du code).

## Context

Un code public n'oblige pas à publier son board, mais il fallait créer le second dépôt et son remote à la main.
Une création par `gh` peut échouer au milieu : réponse perdue, dépôt créé mais pas privé, remote non ajouté.

## Decision

- **Le dépôt à part est le premier choix** quand le code est public ou de visibilité inconnue. Coller l'adresse d'un
  dépôt existant, ou partager dans celui du code, restent possibles.
- **Le nom demandé est noté dans le clone avant la création** (`git config herdwise.boardRepo`). Une reprise retrouve
  ce dépôt ; tant qu'il existe, aucun autre n'est créé pour ce board. Un refus net de GitHub efface la note ; une
  absence de réponse la garde.
- **Un nom déjà pris est signalé, jamais réutilisé** : seul le dépôt noté l'est.
- **« Privé » est relu après la création.** Public, interne ou illisible : pas de remote, rien n'est poussé.
- **Créer et partager sont deux confirmations.** Le partage passe par `/api/repos/share`, avec toutes ses règles.
- **Herdwise ne supprime jamais un dépôt.**

## Écarté

- **Supprimer le dépôt après un échec** : un geste irréversible non demandé, sur un dépôt qui peut avoir servi.
- **Ajouter un suffixe quand le nom est pris** : une reprise créerait un second dépôt sans le dire.
- **Garder la note en mémoire ou en base** : la première se perd au redémarrage, la seconde voyage avec une
  sauvegarde, sans le clone dont elle parle.

## Consequences

- Abandonner un dépôt créé pour en faire créer un autre demande de le supprimer sur GitHub, ou de coller une adresse.
- GitHub seulement. Ailleurs, on crée le dépôt à la main et on colle son adresse.
