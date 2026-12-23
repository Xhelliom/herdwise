# 0087 — Un chef par phase, sous l'orchestrateur ; il ne lance rien et l'opérateur ne lui parle pas

**Status:** Accepted
**Date:** 2026-12-23
**Complète :** [0021](./0021-a-project-is-a-roadmap-phases-and-lots-planned-by-an-agent-that-never-launches.md) (l'orchestrateur), [0023](./0023-the-roadmap-is-a-brainstormed-document-the-steps-are-rendered-and-the-orchestrator-hands-over-on-a-tap.md) (sa mémoire).

## Context

L'orchestrateur d'un dépôt porte toutes ses phases dans une seule conversation. Quand deux phases avancent,
le détail de l'une chasse celui de l'autre, et la compaction finit le travail. Sa note de mémoire (0023)
garde l'essentiel du projet, pas le fil d'une phase.

## Decision

**Un agent par phase ouverte, le « chef de phase »** (`bridge/phase-chief.ts`), qui garde son contexte sur
elle seule : la découper en cartes et en lots planifiés, suivre, débloquer.

- **Un chef par phase, pas par lot ni par thème.** La phase a déjà un objectif, un début et une fin que
  l'opérateur valide (0025) : le chef vit autant qu'elle. Un lot est trop court pour amortir un contexte ;
  un thème n'a pas de fin.
- **Il ne lance rien pour l'instant**, et c'est un verrou : lancer ou reprendre un lot n'est ouvert, côté
  agents, qu'à l'orchestrateur vivant du dépôt. Un chef, un agent de carte ou tout autre terminal reçoit un
  403, autonomie ou objectif actif compris. Les bornes de
  l'autonomie (0030, 0047, 0063) se comptent par dépôt et pour un seul décideur : trois chefs qui lancent
  se disputeraient les mêmes places et le même quota. Il dit qu'un lot est prêt ; l'orchestrateur ou
  l'opérateur le lance. Lui ouvrir ce droit demandera un autre ADR.
- **L'opérateur ne parle qu'à l'orchestrateur.** Trois chefs qui l'interrogent, ce sont trois conversations
  à tenir et des arbitrages contradictoires. Le chef écrit « Fait », « Bloqué » ou « À décider » dans la
  discussion du projet ; l'orchestrateur, qui voit toutes les phases, tranche ou transmet.
- **Un chef bloqué réveille l'orchestrateur à chaque `@orchestrateur`**, son seul droit de plus qu'un agent
  ordinaire : la garde anti-boucle, qui veut le message d'une personne entre deux appels d'agents, l'aurait
  rendu muet au deuxième blocage. La borne : dix réveils de suite dus à des agents, par dépôt, sans message
  d'une personne dans la discussion ; ensuite l'appel attend ce message.
- **Ses fins de tour ne sonnent pas sur le téléphone** : il rend compte à l'orchestrateur. Arrêté sur une
  question à l'écran, il reste signalé, car personne d'autre ne la verrait.
- **Qui le démarre :** l'opérateur, ou l'orchestrateur vivant du dépôt quand l'autonomie est active. Tout
  autre pane reçoit un 403. Trois chefs vivants au plus par dépôt : chacun dépense le quota.
- **Durable :** son prénom et sa note (table `phase_chief`, locale, jamais journalisée). Le prénom est tenu
  tant que la phase est ouverte, chef endormi compris, sans quoi deux chefs relancés pourraient porter le
  même. **Lu dans l'instantané :** s'il vit, par l'étiquette de son terminal.
- **Sa conversation** est retrouvée par les premiers mots de sa consigne, qui portent l'id de la phase :
  l'orchestrateur et les autres chefs travaillent dans le même dossier.
- **Valider la phase ne ferme pas son terminal** : il peut finir une phrase ou une note. Il devient proposé
  dans « Faire le ménage », et n'est plus repris après un redémarrage.

## Consequences

« Ne lance pas » est un verrou du bridge ; « ne code pas » reste une consigne. Le verrou reconnaît un agent
à l'en-tête `x-herdwise-pane` (0010) : un appel sans lui passe toujours pour l'opérateur. Un chef d'une phase validée compte parmi les trois tant que son terminal vit.
