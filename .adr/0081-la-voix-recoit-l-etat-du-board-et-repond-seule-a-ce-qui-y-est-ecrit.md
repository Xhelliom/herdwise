# 0081 — La voix reçoit l'état du board, et répond seule à ce qui y est écrit

**Status:** Accepted
**Date:** 2026-12-19
**Amends:** [0067](./0067-la-voix-en-direct-passe-par-gpt-live-le-bridge-relaie-le-sdp.md)
(« ce que la voix sait du projet, c'est cette conversation et ce que l'agent choisit de lui dire », et ce
qui part chez OpenAI)

## Context

Toute question sur le projet passait par l'agent : 6, 18, 35 et 70 s d'attente sur un appel réel, y
compris pour « qu'est-ce qui tourne ? », que le bridge sait sans demander à personne.

## Decision

- **Le bridge donne à la voix un état du board** (`bridge/voice-state.ts`) : lots en cours, agents au
  travail, cartes bloquées ou arrêtées et pourquoi, dernières livraisons, ce qui attend une décision ou une
  relecture. Des phrases, des titres et des nombres, passés par `redactText` et `cleanForSpeech`. Dérivé à
  chaque lecture, rien de stocké. L'agent d'une carte : sa carte et son lot. Un pane hors carte : rien.
- **À l'ouverture** dans `session.input`, pris sur le budget de l'historique (8 192 tokens en tout) ;
  **ensuite à chaque changement**, en `session.thinking.append` sur le sideband. Accroché à
  `engine.onUpdate`, une lecture toutes les 5 s au plus, rien sans appel ouvert, rien si le texte est le
  même, rien sur un snapshot `disconnected`. 1 500 caractères au plus, donc un seul envoi (500 tokens) ;
  une liste trop longue dit combien elle en tait.
- **La voix répond seule uniquement à ce qui est écrit dans le dernier état reçu.** Le reste, le doute et
  toute action restent délégués. C'est une consigne donnée au modèle, pas un verrou.
- **Une réponse peut venir en deux temps.** `POST /api/voice/reply` accepte `more: true` : ce `say` est dit,
  mais la réponse reste due. Le raccrochage prévient donc toujours, « et alors ? » n'est pas retapé, le
  téléphone continue de patienter à voix haute (ce qui tient la session éveillée), et un tour fini sans la
  suite est dit depuis le pane.
- **Le journal d'appel horodate chaque étape** d'une délégation (`step`), avec sa durée. Il reste local.

## Ce que dit la doc OpenAI (vérifiée le 2026-12-19)

- Réveil : avec `wake_policy: speech`, la session attend la parole pour lancer l'inférence. Aucun envoi de
  contexte n'est décrit comme un réveil, mais la doc ne l'exclut pas en toutes lettres. Quand la session est
  arrêtée, l'accusé d'un envoi reste en attente. **Donc rien ne part en veille** : le dernier état part à
  `session.resumed`.
- Raccrochage : `idle_timeout_s` ne compte que les transcriptions ; un contexte silencieux ne le repousse
  pas, et le minuteur de 5 min du bridge ne bouge pas non plus.
- Un envoi annule l'accusé vocal automatique d'une délégation en cours (« je regarde »). Sans
  conséquence : le téléphone dit « Attends, il cherche » de lui-même.

## Ce qui part en plus chez OpenAI

Pendant un appel, en plus de la liste de 0067 : **les titres des cartes et des lots du projet appelé**, leur
avancement et leur statut, la cause d'un blocage (au besoin la phrase du lead), la date des dernières
livraisons, et le texte des décisions en attente. Pour l'agent d'une carte, seulement sa carte et son lot.
Jamais un autre projet, une spec, un diff, un chemin ni un id. Le masquage des secrets est celui des autres
textes du board : une atténuation, pas une garantie. Ne pas mettre dans un titre ce qui ne doit pas sortir.

## What this rules out

- **Un outil que la voix appellerait pour lire le board.** La délégation client n'en a pas, et la délégation
  `responses` a été écartée par 0067.
- **Faire dire l'état par le petit modèle texte.** Un appel de plus, donc l'attente qu'on veut supprimer.
- **Compter la recette dans l'état.** Son compte exact dépend des regroupements et des mises de côté de la
  page « À tester » ; un compte approché serait faux à l'oral. Ces questions restent déléguées.
