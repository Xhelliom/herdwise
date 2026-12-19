# 0081 — Les images d'une discussion voyagent sur la branche du board partagé, dans `discussions/`

**Status:** Accepted
**Date:** 2026-12-19
**Amends:** [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) (§ 2, « ce qui n'y va
jamais » : les octets d'un livrable)

## Context

Les messages d'une discussion voyagent par la branche `herdwise-board`, pas leurs images : ailleurs, un
collègue ne lisait que la légende. 0048 gardait les octets hors du journal, parce qu'un historique git garde
tout. Décision de l'opérateur : les images d'une discussion vont sur GitHub, dans un dossier à part.

## Decision

**Elles vont sur `herdwise-board`, dans `discussions/<sha256>.<ext>`.** Seulement les images citées par un
message : les autres livrables ne voyagent toujours pas.

**Dans le commit de la ligne qui les cite.** Un message n'arrive donc jamais avant son image. Même tick,
mêmes délais, mêmes reprises que le journal : pas de boucle ni de push à part. Une image effacée d'ici, ou
qui n'en est pas une, ne sera jamais envoyable : son message part quand même, avec sa légende.

**Nommée par son contenu, jamais modifiée.** Deux pairs qui envoient la même image écrivent le même chemin
avec les mêmes octets : l'union par chemins de 0048 reste sans conflit.

**Un livrable cité devient une image de la discussion dans la ligne envoyée.** Son adresse
(`/api/cards/<id>/deliverables/<nom>`) y est remplacée par celle du contenu, ce qui évite une table de
correspondance. Le message local garde la sienne. Le livrable d'une carte d'un autre dépôt ne part pas : ce
dépôt n'est peut-être pas partagé.

**Ce qui arrive d'un pair n'est pas digne de confiance.** Avant d'entrer dans le magasin local : fichier
ordinaire, 25 Mo au plus, premiers octets d'un png, jpg, gif ou webp conformes à l'extension, empreinte
égale au nom. Un fichier refusé laisse la légende.

**Les anciennes versions ignorent le dossier.** Leur réception ne lit que les chemins du journal
(`JOURNAL_FILE_RE`), et leur envoi reprend l'arbre distant tel quel, `discussions/` compris.

## What this rules out

- **La branche principale.** Une PR et une CI par image, un commit dans l'historique du code, et d'autres
  droits que ceux des messages : qui peut écrire un message ne peut pas toujours pousser sur `main`.
- **Une branche à part pour les images.** Deux pushes ne sont pas atomiques : un message arriverait sans
  son image.
- **Git LFS, ou un stockage externe.** Un service, un quota et un secret de plus, pour chaque pair.

## Consequences

- **Un historique git ne s'efface pas.** Une image envoyée y reste, visible de tous si le dépôt est public :
  la boîte de discussion le dit près du bouton. La retirer demande de réécrire la branche.
- **Chaque pair télécharge toutes les images.** D'où la réduction avant envoi (2000 px de grand côté, dans
  l'app ; un gif, ou un livrable d'agent, part tel quel) et le plafond de 25 Mo. Le fetch du board a 5 min au
  lieu d'une. Une machine pas à jour garde 1 min : sur un lien lent, elle peut ne plus suivre.
- **Une image que le remote refuse** (limite de taille du serveur) échoue comme tout push : le message et
  les suivants attendent. GitHub n'en refuse pas sous le plafond.
