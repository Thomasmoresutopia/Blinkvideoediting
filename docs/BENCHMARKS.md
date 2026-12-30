# Mesures

Même machine que [BENCHMARK_BASELINE.md](BENCHMARK_BASELINE.md) : Intel Xeon à 2,10 GHz, 4 cœurs, 16 Go, sans carte graphique. Même commande : `node tests/bench/measure.mjs`. Résultats bruts : [bench/2.1.0.json](bench/2.1.0.json) et [bench/3.0.0.json](bench/3.0.0.json).

| Mesure | 2.1.0 | 3.0.0 | Ce qui explique l'écart |
| --- | --- | --- | --- |
| Poser 3 000 plans d'un coup | 9 658 ms | 97 ms | La fin de chaque piste est tenue à jour au lieu d'être recalculée à chaque plan |
| Poser 500 plans | 232 ms | 15 ms | Idem |
| Couper un plan sur 3 000 | 24 ms | 24 ms | Inchangé |
| Annuler sur 3 000 plans | 7 ms | 7 ms | Inchangé |
| Enregistrer 3 000 plans | 29 ms | 37 ms | L'écriture passe par un fichier temporaire vérifié, pour qu'une coupure n'abîme rien |
| Contrôler 3 000 plans | absent | 56 ms | Nouveau |
| Démarrage | 0,84 s | 0,88 s | Variation de mesure |
| Mémoire après la même suite de gestes | 831 Mo | 952 Mo | Mémoire du film, contrôle et nouveaux outils |
| Outils donnés à un agent complet | 155, soit 36 800 jetons estimés | 195, soit 48 200 | Quarante outils de plus |
| Outils donnés en mode économique | absent | 28, soit moins de 10 000 jetons | Panoplie courte et deux portes vers les autres |
| Charge du processus d'affichage pendant un calcul long | 63 à 75 % d'un cœur | sous le seuil de mesure | Le point d'activité ne bat plus soixante fois par seconde |

La mémoire de la 3.0 dans `bench/3.0.0.json` (1 598 Mo) est relevée après des lectures d'images que la première version du script ne faisait pas. La ligne du tableau vient du script d'origine, joué sur les deux versions.

## Lire un long entretien

Entretien de synthèse de trente minutes et huit plans de coupe, calcul sur le processeur seul.

| Étape | Durée | Par minute de rush |
| --- | --- | --- |
@LECTURE@

Pour deux heures de rushes parlés, la même cadence donne environ @DEUXH@ de lecture, une seule fois. **C'est une extrapolation, pas une mesure** : aucun rush de deux heures n'a été lu ici.

## Les vingt scénarios

Conduits par un programme écrit d'avance, avec les mêmes outils qu'un agent. Ils prouvent que les outils tiennent la demande. Ils ne disent pas si un modèle de langage ferait les bons choix, ni si le film est beau. Pour les rejouer avec un vrai agent : `AGENT="commande" node tests/bench/scenarios.mjs`.

Ce qui n'est pas mesuré ici : la mémoire vidéo (aucune carte graphique), le coût d'un agent en ligne (aucun n'a été appelé), le temps de travail humain et le jugement à l'aveugle ([EVALUATION.md](EVALUATION.md), protocole écrit et pas encore mené). Aucune comparaison avec un autre logiciel n'a été faite.

<!-- banc -->
<!-- /banc -->
