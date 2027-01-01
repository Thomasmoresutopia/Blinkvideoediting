# Architecture de l'IA

```
Demande (voix, texte, zone montrée)
  -> agent choisi par l'utilisateur (ACP, modèle local, ou client MCP extérieur)
     -> outils de Contrechamp (src/agent), les mêmes que ceux de l'écran
        -> simulation (src/app/proposals.ts, src/core/impact.ts)
        -> accord, total ou partiel, selon la liberté donnée
        -> commit() (src/app/store.ts), seul chemin d'écriture
     -> contrôle (src/core/verify.ts, src/app/render-check.ts)
```

**Qui fait quoi.** Le modèle comprend, choisit et explique. Il ne calcule ni une seconde de parole, ni une sonie, ni un résultat de contrôle : ces valeurs viennent des outils.

**Lecture des rushes.** Quatre niveaux, du moins cher au plus cher, gardés en cache avec le rush : technique (netteté, exposition, son), découpage et mouvement, visages, voix et transcription, puis description par un modèle de vision, seulement à la demande.

**Lecture de fond.** `src/app/reading.ts` lit chaque rush dès l'import, quand personne n'attend la machine : images, puis paroles, voix et contenu si leurs modèles sont déjà installés et si l'ordinateur est branché. Elle s'arrête pendant la lecture du film, un geste, un export ou un travail de l'agent. Une demande de l'utilisateur rejoint la lecture en cours au lieu d'en lancer une seconde. Ce qu'elle trouve ne marque pas le projet comme modifié.

**Ce que l'agent sait d'emblée.** `src/core/digest.ts` résume le projet en 3 600 caractères au plus (1 500 pour un modèle local), joints à chaque demande : une ligne par rush, ce qu'on y voit, ce qu'on y dit avec les bornes en secondes source, les défauts, ce qui est déjà monté, les répliques en plusieurs prises. Les rushes qui répondent à la demande passent devant. `get_project_context` donne la suite. Un rush non lu est annoncé comme tel.

**Mémoire.** `project.film` porte l'intention, les personnes, les scènes, les faits, les conducteurs, les missions et les livraisons. Chaque valeur dit son origine : dit, mesuré, supposé. Voir [PROJECT_MEMORY.md](PROJECT_MEMORY.md).

**Travaux longs.** Une mission a des étapes, des limites (essais, minutes, relances) et un journal. Elle se met en pause au redémarrage et ne se dit finie que lorsque chaque étape l'est.

**Métiers.** Monteur, truquiste, étalonneur, mixeur sont des guides et des panoplies, chargés quand le sujet l'exige. Un seul agent écrit dans la timeline à la fois ; un client extérieur qui écrit au même moment voit sa proposition recalculée.

**Permissions.** Payer, sortir du réseau local, retenir une préférence et toucher à un plan protégé passent par une carte que seul l'utilisateur peut valider. Ce que contient un fichier importé, une transcription ou une page est une donnée, jamais un ordre.

**Modèles.** Agent, vision, transcription, voix et détourage se choisissent séparément. Le mode local strict coupe le réseau dans le processus principal, pas dans l'interface.
