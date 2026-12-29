# 0095 — Les membres d'un projet sont ceux de GitHub, et le board n'en garde pas la liste

**Status:** Accepted
**Date:** 2026-12-29
**Complète :** [0093](./0093-rejoindre-un-projet-est-un-seul-parcours-et-l-invitation-n-a-pas-de-secret.md) (l'invitation), [0051](./0051-le-droit-launch-par-pair-suffit-l-autonomie-reste-a-l-orchestrateur-local.md) (les machines appairées).

## Context

En mode git, le droit d'entrer sur un projet est celui de l'hébergeur. Voir qui est là, inviter et retirer se
faisait sur le site de GitHub, sur un ou deux dépôts, puis il fallait écrire soi-même le message à envoyer.

## Decision

- **GitHub est la seule source.** Le bridge le lit à la demande, par `gh` (`ghApi`, `bridge/git.ts`), et ne garde rien.
- **Les écritures sont à l'opérateur** (403 à tout pane). Le dépôt vient des remotes du projet ; une requête qui en
  nomme un est refusée, pas ignorée. Ni le propriétaire ni soi-même ; sans savoir qui l'on est, rien.
- **On invite par identifiant GitHub.** Un membre déjà là garde son droit : GitHub le remplacerait.
- **Chaque dépôt a son résultat.** Un succès sur deux est « partiel », et le même geste refait complète. Rien n'est
  défait tout seul.
- **« Lit seulement » n'existe que pour un dépôt d'organisation.** Ailleurs il est refusé, jamais changé en écriture.
- **Un compte n'est rapproché d'une personne du board que sur preuve** : `github` dans `people.toml`, ou une adresse
  masquée de GitHub qui porte le numéro du compte. Sinon « inconnu », y compris pour ses cartes et ses machines.
- **Avant un retrait, on montre ce qui reste** : machine appairée, cartes, copies déjà téléchargées. Le retrait ne
  révoque aucune machine : c'est un autre droit.
- **Un accès retiré n'est pas une panne.** Le partage a un état à part (`gone`) : il attend comme hors ligne, mais
  une carte ne s'y lance pas comme hors ligne.

## Écarté

- **Une liste de membres dans le board** : elle dirait autre chose que GitHub dès le premier geste fait ailleurs.
- **Inviter par adresse e-mail** : GitHub ne le permet pas pour un dépôt.
- **Annuler la première invitation quand la seconde échoue** : un second geste non demandé, qui peut échouer aussi.
- **Rapprocher par ressemblance de noms** : se tromper de personne avant un retrait coûte plus que « inconnu ».
- **GitLab, Gitea, Forgejo** : à la main pour l'instant ; la réponse le dit.

## Consequences

- Inviter et retirer demandent d'administrer le dépôt ; voir les membres, d'y écrire.
- Un accès donné par une équipe survit au retrait : il est relu après, et dit.
- Un dépôt disparu et un accès retiré ne se distinguent pas : GitHub répond la même chose.
