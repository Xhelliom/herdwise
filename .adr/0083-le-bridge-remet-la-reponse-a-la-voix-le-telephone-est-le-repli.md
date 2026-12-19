# 0083 — Le bridge remet la réponse de l'agent à la voix ; le téléphone est le repli

**Status:** Accepted
**Date:** 2026-12-19
**Amends:** [0067](./0067-la-voix-en-direct-passe-par-gpt-live-le-bridge-relaie-le-sdp.md)
(« le tick de poll existant du navigateur la porte à la voix ») et
[0068](./0068-le-bridge-suit-chaque-appel-par-le-sideband.md) (une connexion perdue ne termine plus l'appel aussitôt)

## Context

La réponse attendait le tick du téléphone : 0 à 4 s, et sans limite sur une page cachée, qui ne poll plus.
Le bridge tient pourtant déjà une connexion à la session, pour compter l'appel.

## Decision

- **Le bridge envoie la réponse lui-même, dès qu'il la reçoit** : `thinking` en `session.thinking.append`,
  `say` en `session.commentary.append`, rattachés à la dernière délégation.
- **Une réponse a un seul porteur par appel.** L'app annonce à l'ouverture qu'elle connaît ce partage
  (`bridgeSays`) et reçoit ces réponses marquées `said` : elle cesse d'attendre, sans les redire. Une app en
  cache ne l'annonce pas : le bridge se tait sur son appel, et elle les dit comme avant.
- **Le téléphone reprend** ce qu'OpenAI refuse, ce qui n'est pas accusé quand la connexion tombe, et tout ce
  qui arrive pendant la coupure. Le bridge se rattache pendant ce temps (5 essais, 3 s entre deux). S'il n'y
  arrive pas, l'appel se termine comme avant : 0068 tient, on ne garde pas un appel qu'on ne compte pas.
- **Avant de dire « il cherche encore », le téléphone regarde si la réponse est là.** Pas de boucle de plus :
  c'est la minuterie d'attente qui existait.
- **Le journal note `voiced`**, de l'arrivée de la réponse à l'accusé d'OpenAI. `handed` reste la mesure du
  chemin par le téléphone.

## Ce que dit la doc OpenAI (vérifiée le 2026-12-19)

- Permis : le sideband d'une session WebRTC peut envoyer les deux, avec « the same validation and
  delegation rules as on the primary connection » (guide *voice-server-controls*).
- L'accusé (`session.commentary.appended`, `client_event_id`) vient à l'injection, pas à la fin de la parole.
  Une erreur porte `error.client_event_id`. Un rattachement rejoue les 3 dernières secondes, à dédoublonner
  par `event_id`.
- **En veille, non documenté** : ni réveil, ni rejet, ni file d'attente ; seulement que l'accusé peut rester en
  attente. La réponse part quand même, comme le faisait le téléphone. La retenir jusqu'au réveil ne la ferait
  dire que plus tard. Non vérifié sur un appel réel.

## What this rules out

- **Les deux envoient, OpenAI dédoublonne.** Aucune idempotence par `event_id` n'est documentée.
- **Rendre au téléphone une réponse non accusée après un délai.** En veille l'accusé peut tarder : elle serait
  dite deux fois. Limite acceptée : une réponse reçue par OpenAI mais pas encore accusée quand la connexion
  tombe peut être redite ; la perdre serait pire.
