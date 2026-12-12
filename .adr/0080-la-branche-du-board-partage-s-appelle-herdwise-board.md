# 0080 — La branche du board partagé s'appelle `herdwise-board`, l'ancienne est unie tant qu'elle existe

**Status:** Accepted
**Date:** 2026-12-12
**Amends:** [0048](./0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md) (nom de la branche,
§ 3, § 7), [0064](./0064-les-membres-sont-nommes-par-un-fichier-du-depot.md) (chemin du fichier),
[0076](./0076-collie-board-devient-herdwise-anciens-noms-acceptes.md) (« ce qui est un format »)

## Context

0076 avait gardé `collie-board` et `.collie/people.toml` : les pairs lisent ces noms, et en changer
d'un coup coupait les machines entre elles. Mais ils se voient — sur le remote, dans le dépôt — et
plus on attend, plus il y a de machines. Décision de l'opérateur : un seul nom pour tous les projets,
anciens compris, avant la 1.0.

## Decision

**Toute écriture va sur `herdwise-board`.** Si elle n'existe pas et que `collie-board` existe, le
premier envoi d'une machine à jour la crée par un commit posé sur le dernier de `collie-board` : même
historique, aucune ligne réécrite. Même sans rien à envoyer, pour qu'un projet au repos migre aussi.
Le push n'est jamais forcé : de deux machines qui migrent ensemble, une gagne, l'autre relit et unit.

**Tant que `collie-board` est sur le remote, elle est lue à chaque fetch et unie** : les lignes qui
manquent sont ajoutées aux mêmes fichiers, et son dernier commit devient un parent du commit d'union.
« Déjà unie » se lit donc dans l'historique (`merge-base --is-ancestor`), rejouer ne fait rien.

**La détection « branche réécrite » de 0048 § 3 compare aux deux branches** : un état connu encore
entier sur l'ancienne n'est pas une réécriture. Un force-push de `collie-board` avant la migration
reste signalé et retient les envois.

**Une machine pas à jour se reconnaît à l'historique.** Chaque commit de cette version porte
`Herdwise-Pair: <pair>`, celui de la migration `Moved-From:`. Un pair qui a écrit sur l'ancienne
branche après la migration, sans avoir jamais signé la nouvelle, est à mettre à jour : les réglages
du projet le disent. Une machine mise à jour reste donc signalée jusqu'à sa première écriture.

**Supprimer `collie-board` est un geste de l'opérateur.** Le board ne la supprime pas, n'y écrit pas,
et une fois supprimée ne la recrée pas. Une machine pas à jour, elle, peut encore la recréer : elle
serait alors lue de nouveau, plutôt que de perdre ses lignes.

**Une branche `herdwise-board` qui n'est pas un journal** (aucun fichier de journal dans son arbre)
n'est ni lue ni écrasée : erreur claire, envois retenus, reprise seule quand elle a disparu.

**Un pair sans droit de pousser** continue de lire `collie-board`. Le refus de la seule migration ne le
met pas en « lecture seule » ; le refus d'une écriture à lui, si, comme avant.

**Membres** : `.herdwise/people.toml`, sinon `.collie/people.toml`. Le premier trouvé est lu seul, ils
ne se fusionnent pas.

### Les réservations pendant la transition (0048 § 7)

La réservation est une comparaison-et-échange sur **une** branche ; pendant la transition il y en a
deux.

- **Garanti** : entre machines à jour, une seule gagne, y compris quand la réservation est ce qui crée
  `herdwise-board`.
- **Garanti** : une carte réservée par une ancienne machine est refusée à une machine à jour dès que le
  push de l'ancienne est arrivé, sans attendre le fetch suivant — les deux branches sont relues avant
  de réserver, au prix d'un fetch de plus par lancement.
- **Non garanti** : une ancienne machine ne voit pas les réservations des machines à jour. Elle peut
  lancer une carte déjà lancée. De même si les deux poussent à la même seconde.
- **Signalé** : la machine à jour qui tient la carte l'écrit dessus (`card.double_launch`) et le dit
  dans la cloche, au fetch suivant (une minute au plus si elle est en ligne), tant que la carte n'est
  pas finie. L'ancienne machine, elle, ne dit rien : elle ne peut pas le savoir.

Le remède est de mettre à jour la machine, pas d'écrire sur les deux branches.

## What this rules out

- **Écrire sur les deux branches pendant la transition.** L'ancienne machine verrait tout, mais deux
  pushes ne sont pas atomiques : il faudrait décider laquelle fait foi quand un seul passe, et
  `collie-board` ne finirait jamais.
- **Renommer la branche sur le remote, ou supprimer l'ancienne.** Une ancienne machine la recréerait
  de ce qu'elle connaît, et ce qu'elle écrit entre-temps se perdrait.
- **Renommer les refs locales `refs/collie-board/*`**, le `kind` des sauvegardes ou les tables :
  personne ne les voit, la règle de 0076 tient pour elles.

## Retirer la transition

Tout est dans `bridge/legacy-journal.ts`, dont l'en-tête dit où sont ses appels. À faire quand plus
aucun projet n'a de `collie-board` sur son remote : après, un projet jamais migré ne serait plus lu.
