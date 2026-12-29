# 0093 — Rejoindre un projet est un seul parcours, et l'invitation git n'a pas de secret

**Status:** Accepted
**Date:** 2026-12-29
**Complète :** [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) § 1 et § 6 (l'activation), [0092](./0092-changer-de-remote-demande-ce-qui-part.md).

## Context

Entrer sur un projet partagé demandait quatre gestes : cloner, ajouter le dossier, ouvrir les réglages,
activer le partage. Le premier se faisait hors de Herdwise. Cloner, c'est aussi la première fois que le bridge
donne à git une adresse écrite par quelqu'un d'autre.

## Decision

- **Un parcours** : coller, vérifier, accepter. La vérification n'écrit rien. Accepter clone si besoin, ajoute
  le projet, sauvegarde et branche le board. Rien ne démarre : ni agent, ni commande du dépôt, ni installation.
- **Une invitation git ne porte aucun secret.** Le droit d'entrer vient de l'hébergeur ; transférer le message
  ne donne rien. C'est une adresse seule, ou un message qui contient une ligne :

  ```
  Herdwise-Join: code=git@github.com:team/app.git board=git@github.com:team/app-board.git
  ```

  `board` est absent quand le board est dans le dépôt du code. Un champ inconnu est ignoré ; deux lignes, ou deux
  adresses pour un même champ, sont refusées.
- **L'accès au code et l'accès au board sont montrés séparément**, avec leur raison. « Refusé ou introuvable »
  n'est pas « hors ligne » : la personne n'a pas la même chose à faire. L'accès montré est la lecture ; le droit
  d'écrire ne se connaît qu'en écrivant.
- **Le partage vient du geste, jamais de la branche** (0048 § 1). Une branche de board est signalée. Sans elle, on
  peut ajouter le projet sans partage, et rejoindre **ne crée pas** de board.
- **Un clone déjà présent sert tel quel**, reconnu par son `origin` quel que soit le protocole. Un board à part
  devient un second remote : la seule écriture dans sa configuration, retirée si le branchement échoue. S'il était
  partagé ailleurs, le choix de 0092 est demandé.
- **Une adresse est `https` ou `ssh`, sans identifiants.** Elle est contrôlée avant git, et git est tenu à la même
  règle (`GIT_ALLOW_PROTOCOL`) pour ses redirections et ses réécritures.
- **L'avancement n'est pas gardé** : ce qui est fait se relit sur le disque et dans le board. Accepter à nouveau,
  même après un redémarrage, reprend où l'on en était.
- C'est le geste de l'opérateur du début à la fin : un pane reçoit 403, aperçu compris.

## Écarté

- **Un secret ou un jeton dans l'invitation** : il ferait de Herdwise un second gardien à côté de l'hébergeur, et
  d'un message transféré une clé.
- **Une adresse avec identifiants** (`https://jeton@…`), même pour dépanner : elle finirait dans la configuration du clone.
- **Suivre la branche de board d'un dépôt cloné** : le contenu d'un dépôt activerait un partage.
- **Cloner directement dans le dossier choisi** : on clone à côté, puis on déplace. Un échec ne laisse rien, et un
  dossier rempli entre-temps n'est pas touché.
- **Deviner le choix de 0092**, ou reprendre un dossier que le board connaît pour un autre projet : ses cartes et son
  partage deviendraient ceux du nouveau.

## Consequences

- Le clone n'a pas les sous-modules. Les récupérer est un geste à part.
- Un serveur ssh jamais vu par la machine est refusé : le bridge n'accepte pas une clé à la place de la personne.
- Sans identité git, on rejoint quand même ; les lignes sont signées de la machine. L'aperçu le dit.
- Un hébergeur dont les messages d'erreur ne sont pas connus donne « inconnu », avec ce que git a dit.
