# 0083 — Protéger la branche principale est une case, cochée par le partage et jamais remise à zéro

**Status:** Accepted
**Date:** 2026-12-19
**Complète :** 0077 (dont elle livre, en le précisant, le défaut sur un dépôt partagé).

## Context

0077 annonçait : « sur un dépôt partagé, la branche par défaut de GitHub est protégée tant que
l'opérateur ne l'a pas décochée ». Appliqué à la lettre à la mise à jour, cela arrête des lots qui
fusionnent aujourd'hui ; et sur certains projets partagés l'opérateur fusionne beaucoup et vite.

## Decision

- Une case par dépôt (`repo_pref.protect_main`), visible dans « Relecture et fusion ». Trois valeurs :
  cochée, décochée, jamais choisie (= non protégée).
- **Activer** le partage coche la case jamais choisie, et la montre dans la confirmation. Un choix fait
  n'est jamais remis à zéro. Les dépôts déjà partagés à la mise à jour restent « jamais choisie ».
- Le nom vient de GitHub (`defaultBranchRef`), relu à chaque fois, jamais du `origin/HEAD` du clone.
  Illisible et case cochée : `protectedRefusal()` refuse toute fusion et le dit.
- Décocher retire aussi ce nom de la liste des branches protégées : un seul toucher suffit.

## Ce que ça écarte

- Cocher par défaut à la mise à jour les dépôts déjà partagés.
- Retenir le dernier nom lu pour fusionner quand GitHub ne répond pas.
