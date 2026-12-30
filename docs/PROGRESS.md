# Avancement réel de la 3.0

Mis à jour à chaque lot. « Essayé » veut dire : par le vrai chemin, dans l'application lancée, avec un client MCP pour l'agent. Les mesures sont dans [BENCHMARKS.md](BENCHMARKS.md), les limites dans [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

| Phase | État | Ce qui est fait et essayé | Essais |
| --- | --- | --- | --- |
| 0 | Fait | Audit, recherche, mesures de départ, architecture | `tests/bench/measure.mjs` |
| 1 | Fait | Écriture d'un seul tenant, copies échelonnées, récupération par l'interface et par l'agent, projet abîmé rouvert depuis sa copie saine, projets bancals remis d'aplomb, pannes de disque affichées, fermeture bloquée si l'enregistrement échoue, longs montages | `safe.mjs`, `safe.test.ts`, `long.test.ts` |
| 2 | Fait | Propositions simulées, conséquences calculées, accord total ou partiel, recalcul si le projet a changé, plans protégés, modèles locaux et compatibles OpenAI, budget, mode économique, mode local strict | `proposals.mjs`, `proposals.test.ts`, `guard.test.ts`, `toolbox.test.ts` |
| 3 | Fait | Mémoire du film à quatre niveaux, préférences gardées seulement avec accord, graphe, écran « Mon film » | `film.test.ts`, `rushes.mjs` |
| 4 | Fait | Fiches de plans, voix séparées et reconnues, recherche en français avec raisons, répliques, réactions, comparaison des prises, raccords | `rushes.mjs`, `find.test.ts`, `shots.test.ts` |
| 5 | Fait | Premier jet, six styles de variantes, scénario relié aux rushes, conducteur relié au montage, missions reprises après une coupure | `mission.mjs`, `draft.test.ts` |
| 6 | Fait | Espaces Mon film, Studio et Décisions, conducteur en cartes, comparaison côte à côte, zone montrée du doigt | `film.mjs` |
| 7 | Fait | Contrôle sur trois niveaux, veille par catégorie, relecture du fichier livré | `film.mjs`, `mission.mjs` |
| 8 | Fait | Reprise après une perte de la carte graphique, lecture qui s'allège, flash noir au changement de fichier de travail corrigé | `gpu.mjs`, `first-look.mjs`, `measure.mjs` |
| 9 | Fait | Objet posé dans un plan filmé avec ses doutes et son ancrage mesuré, passage derrière un détourage ou un relief, grain et netteté accordés, bilan de caméra image par image, correction d'un passage, zones exclues, groupes et pivots, diagnostic de modèle, calculs longs suivis, arrêtés et relancés | `place.mjs`, `place-ui.mjs`, `groups.mjs`, `jobs.mjs`, `plate.test.ts` |
| 10 | Fait | Vingt scénarios rejouables, temps d'une musique et coupes calées, treize métiers, paquets | `bench/scenarios.mjs`, `beats.test.ts` |

## Défauts trouvés par les essais de la phase 9 et 10

| Défaut | Correction |
| --- | --- |
| Un second objet posé dans un plan qui en portait déjà un était inscrit deux fois ; les grouper faisait disparaître le premier | L'insertion ne recopie plus un nœud présent |
| Un calcul arrêté par l'agent continuait en silence sur la machine | Le signal d'arrêt va jusqu'au processus de calcul, pour le détourage, la profondeur, le suivi, la caméra, l'effacement, le ralenti, l'agrandissement, la transcription et la lecture des rushes |
| Les suppositions faites en posant un objet disparaissaient au changement de page | Elles restent affichées jusqu'à ce que l'utilisateur les valide |
| Aucun moyen de trouver les temps d'une musique | `find_beats`, `cut_on_beats`, traits sur la forme d'onde, aimantation, ordre parlé |
| La transcription échouait hors ligne, même avec son modèle déjà reçu : la bibliothèque interrogeait huggingface.co avant de l'ouvrir | Les modèles reçus se lisent sur le disque ; un modèle absent le dit en clair |
| Une transcription ratée pendant la lecture des rushes passait sous silence | Le rush et la raison reviennent dans `not_transcribed` |
| Le mode local strict laissait passer les imports par adresse et la lecture d'un site | Toute adresse est refusée dans ce mode |
| Une coupure de courant pouvait coûter huit secondes de travail | La copie de secours part deux secondes après le geste |
| Un point d'activité animé prenait les trois quarts d'un cœur sans carte graphique | Trois états par battement : la charge tombe sous la mesure |
| La relecture du fichier livré notait 80 % une image fidèle à 99 % : le navigateur l'assombrissait avant de comparer | Les couleurs sont comparées telles quelles |
| « Le jour où la mer… » ramenait « des journaux quand la mer le permettait » | Recherche par mots entiers, les mots rares comptent davantage, une erreur d'écoute est tolérée |
| Deux styles demandés ensemble gardaient 16 phrases communes sur 18 | Chaque version cherche d'autres passages que la précédente |
| Un agent resté silencieux longtemps pouvait perdre sa connexion à l'application | Connexions tenues dix minutes |
| Sans langue précisée, la transcription supposait l'anglais et traduisait une partie d'un entretien français | La langue parlée est reconnue, puis revérifiée en cours de rush |
| Le premier jet reprenait plusieurs fois presque la même phrase | Une redite ne vient qu'en dernier recours |
| Le premier affichage d'un effet figeait la fenêtre jusqu'à deux secondes, et l'agent attendait avec elle | L'effet se prépare en arrière-plan, l'image précédente reste à l'écran ; `first-look.mjs` le garde |
| Un film de six cents plans vu en entier figeait la fenêtre plusieurs secondes : chaque plan de deux pixels recevait sa vignette, sa découpe et son cadre arrondi | Un plan étroit devient un trait à la couleur moyenne de son rush |
| À texte égal, la prise d'une réplique était choisie d'après un identifiant tiré au sort, et pouvait être celle couverte par un bruit. L'essai de l'application empaquetée l'a révélé | Le son, la diction, la netteté et la tenue du cadre départagent, avec la mesure écrite sur la ligne ; cinq passages sur cinq gardent la prise propre |
