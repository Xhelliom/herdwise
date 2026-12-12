# 0079 — Les images d'un document sont lues dans l'arbre git, par chemin relatif, jamais d'URL externe ni de SVG

**Status:** Accepted
**Date:** 2026-12-12

## Context

L'onglet Documents rend le Markdown d'un dépôt, écrit par un agent ou par n'importe qui. Les images
restaient du texte. Trois raccourcis seront reproposés : charger aussi les URL externes (badges,
captures hébergées ailleurs), accepter le SVG, lire le fichier sur le disque pour voir une image pas
encore fusionnée.

## Decision

- Une image s'affiche seulement si le document la nomme par un **chemin relatif du dépôt**. L'app
  résout ce chemin et construit elle-même l'URL `GET /api/docs/image?repo=&path=`. Tout le reste
  (`http:`, `//`, `data:`, `javascript:`, `file:`, chemin absolu) n'est jamais chargé. Hors de
  l'onglet Documents, une image reste du texte.
- Le bridge lit l'octet **dans l'arbre git de la branche par défaut**, comme les documents, jamais
  dans le dossier de travail. Un lien symbolique n'est pas suivi : dans l'arbre, ce n'est pas un fichier.
- **png, jpg, jpeg, gif, webp**, et le type MIME vient de l'extension, avec `nosniff`. **Jamais de
  SVG** : ouvert directement, il exécute ses scripts sur l'origine du board.
- La CSP du board ne change pas : `img-src 'self'` suffit.

## Consequences

- Une URL externe dirait à un tiers quand et d'où le document est lu, et obligerait à ouvrir
  `img-src`. Un badge externe reste donc un lien ou du texte.
- Un schéma SVG doit être exporté en PNG pour s'afficher.
- Une image d'une branche pas encore fusionnée ne se voit pas, comme le document qui la cite.
- Plafond de 25 Mo, celui des livrables ([0045](./0045-an-agent-publishes-its-deliverables-into-a-per-card-store-the-bridge-keeps.md)).
