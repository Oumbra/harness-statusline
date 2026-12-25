# Traitements longs : barre de progression dans la status line

Dès qu'un traitement de fond (commande lancée en arrière-plan, script, agent, boucle…) a un **nombre d'éléments connu à l'avance** (N fichiers, N pages, N tests…), le déclarer **au lancement** avec la commande `progress`. La status line affiche alors, sous la ligne principale, une barre par traitement :

`Libellé ████████░░░░░░░░░░░░ 42/89 47% remaining: 12 min`

L'utilisateur ne doit jamais être « aveugle » sur un traitement en cours. Ne pas attendre qu'il le demande.

```
{{PROGRESS}} start <id> <total> --label "Libellé court" <source>
```

Cette commande est la même dans tous les shells. Ci-dessous, `progress` la désigne.

Choisir la source d'avancement, dans cet ordre de préférence :

| Le traitement… | Source |
| --- | --- |
| écrit des lignes `[k/N]` dans un journal | `--log journal.log` |
| écrit une ligne reconnaissable par élément fait | `--log journal.log --pattern 'REGEX'` |
| produit un fichier par élément | `--glob 'dossier/*.ext'` |
| ne laisse aucune trace exploitable | `progress tick <id>` (ou `set <id> <k>`) à chaque élément, depuis le script ou la boucle |

- `<id>` : court, sans espace, propre au traitement (ex. `build-images`). Le relancer avec `start` remet le compteur à zéro.
- Le traitement est rattaché au **dossier courant** au moment du `start` : lancer `start` depuis la racine du projet de la session, sinon la barre ne s'affiche pas dans cette session.
- Pour un script que l'on écrit soi-même, lui faire écrire des lignes `[k/N]` dans son journal : c'est la source la plus simple et la plus fiable.
- Fin : la barre disparaît dès que l'avancement atteint le total. Traitement abandonné ou arrêté avant la fin : `progress rm <id>` (sinon il reste affiché « no progress » jusqu'à 2 h).
- Le temps restant est estimé d'après le débit des 10 dernières minutes ; il s'affiche après deux mesures.
- `progress list` liste les traitements connus.
