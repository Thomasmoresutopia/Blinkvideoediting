# Mesures de départ, version 2.1.0

Obtenues avec `node tests/bench/measure.mjs`, application compilée, machine virtuelle à 4 cœurs sans carte graphique. Données brutes : [bench/2.1.0.json](bench/2.1.0.json).

| Mesure | 100 plans | 500 plans | 3 000 plans |
| --- | --- | --- | --- |
| Poser tous les plans d'un coup | 37 ms | 232 ms | **9 658 ms** |
| Couper un plan (médiane de 21) | 1,7 ms | 7,2 ms | 23,5 ms |
| Annuler (médiane de 21) | 3,9 ms | 3,9 ms | 6,9 ms |
| Taille du projet | 0,1 Mo | 0,22 Mo | 1 Mo |

| Mesure | Valeur |
| --- | --- |
| Démarrage jusqu'au premier appel de l'agent | 836 ms |
| Outils envoyés à l'agent | 155, soit 132 652 caractères, environ **36 800 jetons** |
| Lecture d'une timeline de 3 000 plans par l'agent | 57 ms, 87 671 caractères |
| Sauvegarde automatique, 3 000 plans | 29 ms |
| Mémoire de l'application, 3 000 plans | 831 Mo |

Les jetons sont estimés à 3,6 caractères chacun. La latence d'un vrai modèle et la VRAM ne sont pas mesurées ici : il n'y a ni compte d'agent ni carte graphique sur cette machine.

**Points à corriger** : la pose d'un long montage est quadratique, et la panoplie d'outils occupe une place considérable dans le contexte de l'agent.
