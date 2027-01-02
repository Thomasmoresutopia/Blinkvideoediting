# État de l'art : montage par agents

Relevé du 30 décembre 2026. Les chiffres viennent des articles cités ; aucun n'a été reproduit ici, sauf mention.

## Ce que mesurent les bancs d'essai

| Banc | Contenu | Meilleur résultat publié | Ce qui échoue |
| --- | --- | --- | --- |
| [Timeline-Bench](https://huggingface.co/papers/2609.35143) (2609.35143) | 56 vrais travaux de montage : brief, sources, tests | 15 réussis sur 56 (26,8 %), moyenne des agents 14,0 % | 562 échecs sur 771 ne tiennent qu'au test de qualité : fichiers conformes, montage pauvre |
| [AgenticVBench](https://arxiv.org/html/2605.27705v1) (2605.27705) | 100 tâches : assembler, réparer, remettre en ordre, raccourcir | environ 30 %, contre 0,81 à 0,95 pour un expert selon la famille | budget épuisé à regarder les rushes avant de monter ; mauvaise fenêtre coupée ; rendu jamais revérifié |
| [VEBENCH](https://arxiv.org/html/2605.03276) (2605.03276) | 3 080 questions sur les coupes et le choix des rushes | 34,7 % pour reconnaître une coupe, 0,11 d'IoU temporelle | instants inventés, son mal intégré |
| [CutVerse](https://arxiv.org/html/2605.19484) (2605.19484) | 186 tâches dans l'interface de logiciels du commerce | environ 36 % | boutons confondus, contexte perdu, boucles |

**Conséquences pour Contrechamp**
1. Un modèle ne doit jamais écrire un instant : il cite une réplique ou un passage trouvé, le moteur donne le temps.
2. Les rushes se lisent par une fiche courte, faite une fois, gardée, puis par le passage utile. Le dépouillement ne doit pas manger le budget du montage.
3. Le résultat se relit après coup, par des mesures indépendantes du modèle qui a monté.
4. Un fichier conforme n'est pas un bon montage. Les contrôles automatiques ne peuvent pas prétendre le contraire : ils séparent le mesuré de l'appréciation.

## Systèmes étudiés

- **[Crayotter](https://arxiv.org/pdf/2606.07636)** (2606.07636). Trois phases séparées par des documents stables : rushes couverts, plan de montage par temps du récit, exécution avec journal. Reprise depuis le dernier document validé, écritures sur la timeline mises à la file. Notes humaines 3,40 sur 5, contre 3,23 pour ChatCut, avec des écarts-types de 0,59 et 0,75 : l'avance n'est pas nette. Repris : plan inspectable avant exécution, journal par opération, reprise, écritures en série.
- **[WeVisCut](https://arxiv.org/pdf/2610.38352)** (2610.38352). Un état de production persistant, global et par plan. Le modèle ne voit que la dernière observation, un résumé et les fiches utiles. Appels refusés avec un motif typé, réparations bornées. Repris : contexte local, refus explicites, nombre de reprises limité.
- **[CutClaw](https://arxiv.org/html/2603.29664)** (2603.29664). Rushes de plusieurs heures découpés en réserve de passages avant toute écriture ; le planificateur exprime des contraintes de recherche, pas des temps. Licence CC BY-NC-SA : idées seulement, aucun code.
- **[VideoAgent](https://arxiv.org/pdf/2606.23327)** (2606.23327) et **[montage piloté par le récit](https://arxiv.org/html/2509.16811v1)** (2509.16811) : repérés, non étudiés en détail.

## Longues vidéos, mémoire et recherche

- **[Homer](https://arxiv.org/pdf/2607.02588)** (2607.02588). Trois étages : images clés, entités, événements. Plus de 80 % des erreurs viennent de ce qui n'a pas été gardé, pas de la recherche. Des liens de cause ajoutés font perdre 7,3 points sur les questions à plusieurs étapes. Repris : garder des faits fins et datés ; ne pas ajouter de relations supposées au graphe.
- **[Graphe de connaissances sur vidéos longues](https://arxiv.org/html/2606.01933)** (2606.01933). Entités et relations datées dans SQLite, requête stricte puis desserrée, retour aux images quand il le faut : 55 % contre 43 % sur 185 questions. Repris : requête stricte puis élargie, et chaque réponse ramène au passage d'origine.

## Vérifier un travail composé

- **[CoVEBench](https://arxiv.org/html/2606.08415v2)** (2606.08415). Découper une demande en points vérifiables par oui ou non ; juger à part ce qui devait changer et ce qui devait rester. Repris dans la vérification éditoriale : éléments demandés, éléments verrouillés, changements non demandés.

## Trucages par IA (relevé du 2 janvier 2027)

- **[SceneAnything](https://arxiv.org/html/2611.25340)** (2611.25340, NVIDIA). Des agents reconstruisent une vidéo en scène Blender modifiable. Caméra et profondeur sont des hypothèses à corriger ; une révision n'est gardée que si les contrôles passent et si un juge à l'aveugle la préfère. LPIPS 0,51 contre 0,66 pour un agent direct, environ 47 $ par scène au médian, code non publié, personnes et objets souples exclus. Repris : mesurer chaque essai contre le plan et ne garder que le meilleur (`check_edit`, décision 26). Non repris : la reconstruction complète, trop coûteuse et inadaptée aux plans avec des acteurs.
- **Modèles de relief.** Retenu : Metric3D v2 petit, 151 Mo, normales et distance en un passage, 0,75 à 1,4 s par image sur processeur. Écartés : MoGe (poids non commerciaux), Marigold (1,7 Go), AlayaInverseRenderer (29 Go).

## Limites de cette étude

Les articles ont été lus par extraits résumés. Les PDF longs ont pu être tronqués. Les licences des jeux de données de Timeline-Bench et d'AgenticVBench ne sont pas établies : aucune de leurs vidéos n'est utilisée ici.
