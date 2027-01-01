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

## Sur un petit portable, 3.3.0

Mesuré le 31 décembre 2026 sur un vrai PC : Intel i7-6500U (2 cœurs), Intel HD Graphics 520, 8 Go de mémoire, écran 1366 × 768, Fedora 43. Trois rushes H.264 : deux en 1080p à 20 Mb/s, un en 4K à 60 Mb/s. Commande : `node tests/bench/pc.mjs <dossier du code> <rushes>`. Une seule série par colonne : compter 10 à 20 % d'écart d'une fois à l'autre.

| Mesure | Avant | 3.3.0 | Ce qui explique l'écart |
| --- | --- | --- | --- |
| Lire le film juste après l'import | 15,5 images/s, 73 sautées | 24,5 images/s, aucune sautée | Pilote vidéo complet embarqué, copies de travail en 720p, travaux de fond suspendus pendant la lecture |
| Lire le film étalonné | 24,4 images/s, 2 sautées | 24,6 images/s, aucune sautée | Idem |
| Sauter ailleurs dans la timeline | 194 ms | 29 à 56 ms | Décodage par la puce, copies plus légères |
| Exporter 11 s en H.264 | 36,9 s | 20,5 s | Encodage par la puce, couleurs converties en deux temps |
| Exporter 11 s en H.265 | 98,4 s | 22,4 s | Encodage par la puce, en 8 bits sur cette machine |
| Exporter 11 s en ProRes 422 HQ | 125,6 s | 25,5 s | Encodeur ProRes « aw », plus fidèle ; fichier plus gros, jusqu'au double sur une image très bruitée |
| Exporter 4 s de scène 3D | 75,1 s | 19,8 s | Une pose par pixel parcouru au lieu de 32 partout, poses ajoutées quatre par quatre |

« Avant » est la 3.3.0 en cours de route, avec le pilote de Fedora ; la 3.1.0 n'a pas été mesurée sur ce PC. La fréquence du film est de 25 images par seconde.

`CONTRECHAMP_PROF=32` ajoute au banc le temps réel de chaque passe de la carte graphique à l'export. C'est ainsi qu'ont été trouvées les deux passes qui prenaient 85 % du temps : 70 ms pour ranger une image en 4:2:0 (9 ms désormais), 57 ms pour lire une image 4K (18 ms désormais). Les anciennes et les nouvelles passes donnent les mêmes valeurs sur une image de bruit, à une unité sur 65 535 près.

Scène 3D : l'écart entre 32 poses et le nombre calculé est de 54 dB sur un travelling lent, 60 dB sur une caméra qui tourne vite.

## Vitesse ressentie, 3.0.0 et 3.1.0

Du geste à l'image dessinée, dans la vraie application, sur la même machine sans carte graphique et le même jour : `xvfb-run -a node tests/bench/perf.mjs <dossier de rushes>`. Résultats bruts : [bench/perf-3.0.json](bench/perf-3.0.json) et [bench/perf-3.1.json](bench/perf-3.1.json).

| Mesure | 3.0.0 | 3.1.0 | Ce qui explique l'écart |
| --- | --- | --- | --- |
| Survoler un plan, 3 000 plans à l’écran | 149,6 ms | 36,7 ms | La timeline ne redessine que les plans concernés |
| Choisir un plan, 3 000 plans à l’écran | 85,8 ms | 33,2 ms | Idem |
| Couper, 3 000 plans | 94,8 ms | 44,1 ms | Idem, et la coupe ne lit plus tout le montage à travers ses enveloppes de modification |
| Annuler, 3 000 plans | 96,2 ms | 44,6 ms | Les rushes inchangés ne sont plus recréés |
| Tourner un réglage, 3 000 plans | 95,9 ms | 43,9 ms | Idem |
| Déplacer la tête, 3 000 plans | 52 ms | 51,6 ms | Inchangé |
| Survoler un plan, timeline zoomée | 64,5 ms | 16,6 ms | Une image d’écran, le minimum |
| Lire un film | 2,5 images/s | 16,9 images/s | Images envoyées en trois plans, réduction plus légère quand la machine peine |
| Lire un film étalonné | 6 images/s | 17,8 images/s | Idem |
| Avancer d’une image | 190,1 ms | 95,3 ms | Image rapide pendant le geste, image pleine dès qu’il s’arrête |
| Lire une scène 3D | 1,3 images/s | 11,8 images/s | Une seule prise pendant la lecture, sans flou ni ombre douce |
| Avancer d’une image en 3D | 695,9 ms | 144,8 ms | Idem |
| Vignettes et ondes de 6 fichiers, dont un film de 92 minutes | 42426 ms | 18588 ms | Images clés seules, ondes lues en plusieurs passages |
| Vignettes et ondes de deux heures de rushes, 121 fichiers d'une minute en H.264 | 54,9 s | 16,3 s | Idem, avec plus de fichiers à la fois |

Sans carte graphique, la finesse baisse pendant la lecture (jusqu'à 35 %) dans les deux versions. À l'arrêt, l'image est toujours pleine. D'une série à l'autre, ces chiffres varient d'environ 20 %.

Ce qui ne change pas : l'image exportée et son moteur. L'export lui-même n'est pas plus rapide. L'aperçu d'un fichier décodé par le processeur est désormais converti par nos soins et non par le navigateur : l'écart moyen mesuré sur trois films est inférieur à 0,15 sur 255.

## Lire les rushes, après la 3.3.0

Mesuré le 31 décembre 2026 sur une machine à quatre cœurs sans carte graphique, cache vide. Cinq rushes H.264, 5 min 50 d'images : quatre jusqu'au 1080p et un de 40 secondes en 4K. Une seule série par colonne.

| Mesure | Avant | Maintenant | Ce qui explique l'écart |
| --- | --- | --- | --- |
| Tout lire : plans, sons, visages, contenu des images | 139,6 s | 47,5 s, reconnaissance des lieux et sujets comprise | Un seul décodage par rush pour toutes les mesures, petites images gardées pour le contenu, deux rushes à la fois |
| Transcrire 2 minutes d'entretien | 38,8 s | 33,1 s | La parole est repérée d'abord, puis réunie en morceaux pleins ; la langue et le texte se partagent la même écoute |
| Transcrire 2 minutes où l'on parle peu | 16,2 s | 13,3 s | Idem |
| Relire des rushes déjà lus, dans un autre projet | transcription refaite | 1,8 s pour deux rushes | Transcriptions gardées à côté des copies de travail |
| Résumer un projet de 600 rushes et 24 000 phrases pour l'agent | absent | moins de 0,1 s une fois les phrases connues, environ 1 s la première fois | |

Sur les cinq rushes, les fiches de plans, les coupes, les silences et les sonies sont identiques à celles de l'ancien calcul, valeur pour valeur. Pour la transcription, le nombre de phrases et leurs temps sont les mêmes. Rien de ceci n'a encore été mesuré sur le petit portable.

Les étiquettes (lieux, sujets, actions) ont été réglées sur 224 images de films libres et relues à l'œil sur trois films. Elles n'ont pas de taux d'erreur mesuré : elles sont toujours données comme des suppositions.

`tests/reading.mjs` rejoue la lecture de fond, le résumé et une demande qui s'en sert, dans l'application.

## Recherche, 3.3.0

- **Images** : 200 légendes en français, bonne image en premier dans 76 % des cas, dans les cinq premières dans 94 % des cas.
- **Sens des paroles** : une phrase reformulée retrouve le bon passage dans les cinq premiers 61 % du temps, contre 1 % en cherchant les mots exacts. 6 ms par demande.
- **Sons** : quatre premiers résultats justes à 89 % sur 200 extraits d'ESC-50.
- **Musiques** : précision moyenne de 0,50 sur 130 morceaux décrits par leur ambiance (0,47 avant). Calme ou énergique : la force mesurée sépare les deux dans 94 % des paires, le tempo seul ne le fait pas.

## Lire un long entretien

Entretien de synthèse de trente minutes et huit plans de coupe, calcul sur le processeur seul.

| Étape | Durée | Par minute de rush |
| --- | --- | --- |
| Transcrire, séparer les voix, lire les images | 664 s | 22 s |
| Du lancement de l'application au premier montage posé, lecture comprise | 668 s | |
| Exporter un portrait de 90 s à demi-taille | 126 s | |

Pour deux heures de rushes parlés, la même cadence donne environ 44 minutes de lecture, une seule fois. **C'est une extrapolation, pas une mesure** : aucun rush de deux heures n'a été lu ici.

## Les vingt scénarios

Conduits par un programme écrit d'avance, avec les mêmes outils qu'un agent. Ils prouvent que les outils tiennent la demande. Ils ne disent pas si un modèle de langage ferait les bons choix, ni si le film est beau. Pour les rejouer avec un vrai agent : `AGENT="commande" node tests/bench/scenarios.mjs`.

Ce qui n'est pas mesuré ici : la mémoire vidéo (aucune carte graphique), le coût d'un agent en ligne (aucun n'a été appelé), le temps de travail humain et le jugement à l'aveugle ([EVALUATION.md](EVALUATION.md), protocole écrit et pas encore mené). Aucune comparaison avec un autre logiciel n'a été faite.

<!-- banc -->

Joué le 2026-12-30 sur Intel(R) Xeon(R) Processor @ 2.10GHz, 4 cœurs, 16 Go, sans carte graphique. **20 scénarios réussis sur 20 joués.** Un scénario est réussi si tous ses contrôles passent.

| N° | Scénario | Contrôles | Durée | Premier montage | Rendu | Appels d’outils | Jetons lus (estimés) | Mémoire | Ce qui a échoué |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Entretien de 30 minutes vers un portrait de 90 secondes | 12/12 | 793,7 s | 668,3 s | 125,8 s | 10 | 6833 | 3495 Mo | rien |
| 02 | Scène de fiction, trois prises | 6/6 | 28,2 s | 28 s | sans objet | 8 | 2031 | 2184 Mo | rien |
| 03 | Trois caméras et un son enregistré à part | 4/4 | 24,1 s | 23,7 s | sans objet | 3 | 481 | 885 Mo | rien |
| 04 | Documentaire avec illustrations | 4/4 | 171,9 s | 59 s | 104,9 s | 11 | 3021 | 4413 Mo | rien |
| 05 | Publicité de 30 secondes | 5/5 | 90,2 s | 2,4 s | 84,9 s | 9 | 1524 | 1660 Mo | rien |
| 06 | Cinq formats courts | 15/15 | 243,5 s | 1,2 s | 239,1 s | 22 | 1590 | 1337 Mo | rien |
| 07 | Narration sans dialogue | 3/3 | 14,2 s | 12,2 s | sans objet | 8 | 1949 | 2077 Mo | rien |
| 08 | Changement de rythme | 2/2 | 2,9 s | 2,6 s | sans objet | 4 | 2440 | 907 Mo | rien |
| 09 | Correction précise d’un montage existant | 5/5 | 2,1 s | 1,1 s | sans objet | 3 | 301 | 753 Mo | rien |
| 10 | Composition 3D | 4/4 | 89,4 s | 1,1 s | 85,6 s | 5 | 685 | 1478 Mo | rien |
| 11 | Objet inséré dans un plan filmé | 2/2 | 242,8 s | 0,8 s | 186,7 s | 4 | 510 | 2698 Mo | rien |
| 12 | Étalonnage cohérent de plusieurs caméras | 2/2 | 18,5 s | 0,5 s | 13 s | 5 | 445 | 1517 Mo | rien |
| 13 | Nettoyage et mixage de dialogues | 4/4 | 8,7 s | 0,9 s | 1,9 s | 11 | 782 | 1138 Mo | rien |
| 14 | Cinquante modifications successives | 4/4 | 51,8 s | 0,8 s | 36,7 s | 53 | 3213 | 1429 Mo | rien |
| 15 | Annulation et retour complets | 5/5 | 6,6 s | 0,8 s | sans objet | 37 | 2163 | 926 Mo | rien |
| 16 | Projet long : plusieurs centaines de plans | 5/5 | 138,7 s | 95,1 s | 38,2 s | 9 | 50002 | 1257 Mo | rien |
| 17 | Coupure et reprise | 4/4 | 13,3 s | 0,8 s | sans objet | 4 | 426 | 841 Mo | rien |
| 18 | Sans réseau | 3/3 | 46,2 s | 31,4 s | 12,2 s | 8 | 769 | 2795 Mo | rien |
| 19 | Budget d’IA limité | 5/5 | 0,7 s | 0,5 s | sans objet | 7 | 1294 | 686 Mo | rien |
| 20 | Export et réimport du master | 6/6 | 213,4 s | 0,9 s | 175,1 s | 19 | 1038 | 1655 Mo | rien |

<!-- /banc -->

**Le scénario 16 a échoué deux fois avant de réussir.** Lire le montage demandait 2 s puis 3,7 s, pour une limite d'une seconde. Deux causes ont été corrigées : la timeline découpait des vignettes dans des plans larges de deux pixels, et le premier affichage d'un effet arrêtait la fenêtre. Il a ensuite réussi deux fois sur deux (52 et 33 ms). Les dix-neuf autres ont été joués juste avant ces deux corrections.

**Une attente reste.** Dans ces deux passages, juste après la pose des six cents plans, un geste que le scénario ne juge pas a encore attendu : 2,7 s pour rouvrir le projet dans l'un, 2,3 s pour l'enregistrer dans l'autre. Le relevé montre que la fenêtre attend alors le rendu logiciel, qui remplace ici la carte graphique, pendant que les copies de travail des rushes se fabriquent. Ce qu'il en est avec une vraie carte n'a pas été mesuré.

**Le scénario 02 dépendait du hasard.** Il avait réussi dans la passe officielle, puis échoué dans l'application empaquetée : la réplique couverte par un bruit avait été retenue. La cause et la correction sont dans [PROGRESS.md](PROGRESS.md). Rejoué cinq fois ensuite, il a réussi cinq fois.
