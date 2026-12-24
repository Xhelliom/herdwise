# 0084 — « Fusion : après relecture » : un autre compte approuve le dernier commit, et l'attente ne bloque rien

**Status:** Accepted
**Date:** 2026-12-19
**Livre :** le mode de fusion annoncé par 0077. **Amende :** 0036 (plafond d'attente), 0043 (merge direct),
0063 (lots en parallèle).

## Context

Le board fusionne une PR dès que sa CI est verte. À plusieurs, il faut pouvoir exiger qu'une autre
personne l'ait lue. GitHub ne peut pas servir d'arbitre seul. Lu le 2026-12-19 avec `gh pr view` sur
des PR publiques de dépôts sans règle de relecture :

- `reviewDecision` est vide alors que la PR porte une approbation du propriétaire du dépôt ;
- `latestReviews` ne garde que le dernier avis de chaque compte, **commentaires compris** : un
  commentaire après une approbation la masque. Le commit relu y est vide ;
- `reviews` donne tous les avis avec leur commit et le lien du compte au projet ;
- des robots de relecture approuvent des PR, sans être membres du projet (`authorAssociation: NONE`).

## Decision

- `repo_pref.merge_mode`, `auto` (défaut, rien ne change) ou `review`. Réglage de l'opérateur, refusé à
  un pane, comme le reste du bloc Fusion.
- En `review`, le board fusionne quand le **dernier avis** (approbation ou demande de modification) d'un
  **autre compte** que l'auteur de la PR est une approbation, **du dernier commit**, et que la règle de
  GitHub, s'il y en a une, n'est pas en défaut. Les conditions d'avant (gate, CI, conflit) restent.
- **Seuls comptent** le propriétaire, les membres et les collaborateurs du dépôt. Sur un dépôt public,
  n'importe qui peut approuver : un passant ou un robot déclencherait la fusion.
- **Une approbation donnée avant un nouveau commit ne compte plus.** Ici, ce qui arrive après une
  relecture est écrit par un agent : correction de CI, conflit réglé, retouche. Personne ne l'a lu. La
  fusion nomme le commit approuvé (`--match-head-commit`), donc un push arrivé entre la lecture et la
  fusion la fait échouer, et l'attente reprend.
- L'auto-merge de GitHub n'est **jamais armé** : il fusionnerait au vert sans approbation.
- Le merge direct (0043) n'a pas de PR à relire : en `review`, ce dépôt passe par des PR.
- Attendre une relecture est **une attente sans plafond** (`run.merge { wait, review }`), redite au
  journal seulement si ce qu'on attend change. GitHub injoignable pendant ce temps ne l'arrête pas. Même
  tick, rythme de `askEvery` : 30 s au début, 30 min au plus. Un check rouge ou un conflit part quand
  même à l'agent.
- Un lot dont il ne reste que des relectures à attendre est dans l'état `review`, déduit du journal : ni
  arrêté ni bloqué, pas de réveil de l'orchestrateur, **pas de place** parmi les lots en parallèle. Ses
  fichiers, eux, comptent toujours pour le chevauchement : sa PR n'est pas fusionnée. Ses cartes ne
  comptent pas dans le nombre d'agents : trois relectures en attente arrêteraient tout le board.
- Une **personne** peut toujours fusionner à la main : c'est sa relecture. Seule sur le projet, c'est le
  seul chemin, car GitHub refuse d'approuver sa propre PR et les agents poussent avec son compte.
  L'interface le dit. Un pane n'a pas ce geste en `review` ; un lot non plus.
- Un lot à une seule PR demande une relecture, pour tout le lot.

## Ce que ça écarte

- Se fier à `reviewDecision`, ou à `latestReviews`.
- Garder une approbation quand le nouveau commit ne fait que ramener la base : le board ne sait pas
  distinguer cette fusion d'un conflit réglé par un agent.
- Une approbation donnée par un agent ou un robot, ou par l'auteur de la PR.

## Consequences — limites assumées

- Sur un dépôt dont GitHub exige une branche à jour, une base qui avance après l'approbation demande une
  nouvelle relecture.
- Une approbation est vue au plus tard 30 min après.
- Quand l'agent reprend une carte relue, le nombre d'agents peut dépasser la limite d'autant.
- Un auto-merge armé avant le passage en `review` reste armé sur GitHub.
- Une demande de modification est tapée à l'agent de la carte, une fois par avis (`bridge/pr-review.ts`) ;
  sans agent joignable, elle reste due. Une carte en main n'en reçoit que sur le geste de l'opérateur.
- Comme en 0077, un agent a un terminal : seul GitHub l'empêche de taper `gh pr merge`.
