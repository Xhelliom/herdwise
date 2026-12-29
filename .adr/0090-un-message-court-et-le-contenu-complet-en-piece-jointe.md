# 0090 — Dans un fil, un message court, et le contenu complet en pièce jointe

**Status:** Accepted
**Date:** 2026-12-29
**Précise :** [0087](./0087-un-chef-par-phase-sous-l-orchestrateur.md) (la forme des retours du chef).

## Context

Les chefs de phase et l'orchestrateur écrivaient dans la discussion des rapports de 3 000 caractères,
pénibles à lire pour l'opérateur. Ce fil est aussi leur canal de travail : rien ne doit s'y perdre.

## Decision

Un commentaire porte un champ facultatif `attachment: {title, text}`, dans la même ligne de journal que
le message. Un message envoyé avec `x-herdwise-pane` est limité à 500 caractères (liens de carte et images
non comptés) ; le reste va en pièce jointe, que toute lecture du fil rend entière. Le chef n'écrit plus
« Fait », « Bloqué » ou « À décider » : il le dit en phrases.

Écartés :

- **Une réécriture par un modèle** à l'affichage ou à l'envoi : elle peut déformer le fond, et elle
  dépense le quota de l'opérateur à chaque message. Celui qui sait écrit lui-même les deux niveaux.
- **Deux fils** (un pour les personnes, un pour les agents) : le contexte se couperait en deux, et la
  question posée à l'opérateur vivrait loin de ce qui la justifie.

## Consequences

La limite est un verrou du bridge, le ton reste une consigne. Les mentions ne se lisent que dans le
message : un `@orchestrateur` rangé dans la pièce jointe ne réveille personne. Les images d'une pièce
jointe ne voyagent pas sur un dépôt partagé. Un bridge plus ancien ignore le champ à la lecture : un
collègue pas à jour ne voit que le message.
