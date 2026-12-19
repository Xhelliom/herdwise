# 0077 — Le board ne fusionne jamais dans une branche protégée, et la branche de travail est un réglage

**Status:** Accepted pour les branches protégées et la base d'une carte d'agent (livrés avec cette
ADR) et pour la branche de travail ; défaut sur un dépôt partagé, mode « après relecture » et PR de mise en prod :
proposés, livrés par les cartes suivantes de [la revue](../docs/revues/fusion-en-equipe.md).
**Date:** 2026-12-08
**Amende :** 0027, 0035, 0043 (la fusion par le board), 0048 §1 (réglages locaux).

## Context

Le board fusionne lui-même une PR verte (0027, 0029, 0035) ou la branche d'une carte (0043), vers la
base de la carte, quelle qu'elle soit. La base par défaut est le `origin/HEAD` du clone local. Sur un
dépôt où une branche part en production (projet D : `production`), et où GitHub ne protège rien (offre
sans protection de branche), une carte dont la base est cette branche est mise en production
sans humain. À plusieurs (0048), chaque clone a son propre `origin/HEAD` et ses propres réglages.

## Decision

Un bloc « Fusion » par dépôt, dans `repo_pref`, réglage de l'opérateur (refusé à un pane, comme la
gate et le mode d'intégration) :

- **Branches protégées** (`protected_branches`, `bridge/merge-policy.ts`) : le board n'y fusionne
  **par aucun chemin** — PR de carte, PR de lot, « PR et terminé », auto-merge GitHub armé par le
  board, fusion locale, tap « Merge » d'une PR hors carte (dont la PR « docs(plan) »). Le test porte
  sur la base que GitHub annonce pour la PR (`baseRefName`), pas sur `card.baseRef` : une PR se recible
  en un clic. Base illisible alors qu'une branche est protégée : refus, jamais une fusion devinée. Le
  refus est une phrase ; la PR reste ouverte ; un lot s'arrête sur cette carte avec la raison. Ouvrir
  la PR reste permis.
- Une carte déposée par un agent ne choisit pas une base protégée : remplacée par la branche de travail,
  sinon la base par défaut, journalisé sur la carte (`card.base_replaced`) ; un PATCH d'agent vers une base protégée est refusé.
  Une personne peut partir de `production` (correctif urgent) : la PR s'ouvre, le board ne la fusionne pas.
- **Branche de travail** (`work_branch`) : la base d'une carte créée sans base. Vide : le défaut
  déclaré du dépôt, comme avant.
- Sur un dépôt **partagé**, la branche par défaut de GitHub est protégée tant que l'opérateur ne l'a
  pas décochée.
- **Mode de fusion** (`merge_mode`) : `auto` | `review`. En `review`, le board ne fusionne qu'après
  une approbation d'un autre compte que l'auteur de la PR, lue sur la PR ; en attendant c'est une
  attente, pas un arrêt. Une personne peut toujours fusionner à la main.
- **Mise en production** : le board peut ouvrir et tenir à jour UNE PR branche de travail → branche
  protégée, avec la liste des cartes qu'elle embarque. Il ne la fusionne pas.

## Ce que ça écarte

- Une exception « cette carte-ci peut fusionner dans production » : la protection n'a pas de dérogation
  par carte, par lot ni par orchestrateur. Pour fusionner, on retire la branche de la liste.
- Lire ces réglages d'un fichier du dépôt (0020). Les partager par le journal ne sera permis qu'en
  union : un pair ajoute une protection, n'en retire jamais.
- Un relecteur désigné par le board, une approbation donnée par un agent, une approbation du compte
  qui a ouvert la PR.
- Des branches `release/*` / `hotfix/*` gérées par le board.

## Consequences — limite assumée

Le board borne ce qu'il fait lui-même. Un agent a un terminal : seul GitHub (protection de branche)
l'empêche de taper `git push origin production` ou `gh pr merge`. Le bloc Fusion le dit. Une PR vers une
branche protégée reste ouverte jusqu'à ce qu'une personne la fusionne sur GitHub ; dans un lot, la carte
est arrêtée, pas classée.
