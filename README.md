# Contrechamp

Montage, étalonnage et effets visuels pilotés à la voix par l'agent IA de votre choix. Application de bureau, projets et rushes sur votre machine.

## Démarrer depuis les sources

    npm install
    npm start

`npm run dist` fabrique l'installateur de la machine courante (dmg sur Mac, exe sur Windows, AppImage sur Linux). Le flux `.github/workflows/installateurs.yml` fabrique les trois.

## Architecture

| Dossier | Rôle |
|---|---|
| `src/core` | Modèle de projet, 58 commandes, opérations de montage, échanges FCPXML / XML de Premiere / EDL / OTIO / SRT |
| `src/engine` | Rendu WebGL2 en flottants, ACEScg linéaire : couleur, effets, transitions, titres |
| `src/audio` | Graphe de mixage et mesure de sonie BS.1770 |
| `src/agent` | Outils donnés à l'agent, tours de dialogue |
| `src/voice` | Écoute mains libres, une centaine d'ordres compris sans l'agent, numéros à l'écran, réponse parlée |
| `electron/voice-worker.ts` | Processus de la voix : détection de parole, reconnaissance (Parakeet) et synthèse (Supertonic), sur la machine |
| `src/comp` | Compositions animées : réglages, charte, empreinte |
| `src/ui` | Interface |
| `modeles` | Modèles animés, aides d'animation, guides de style d'OpenMotion |
| `electron` | Fichiers, FFmpeg, modèles locaux (worker séparé), serveur MCP, liaison ACP, export |

Une règle tient l'ensemble : tout changement du projet passe par une commande de `src/core/commands.ts`. L'interface, la voix et l'agent appellent les mêmes, chaque commande s'annule, et une valeur mal formée est refusée avant d'atteindre le rendu. L'aperçu et l'export partagent le même moteur de rendu.

## Transitions

`src/engine/transitions.ts` contient la bibliothèque : chaque transition porte sa famille, ses réglages et son shader (`A(uv)` sortant, `B(uv)` entrant, `uT` de 0 à 1, plusieurs passes si besoin). L'interface (`src/ui/Transitions.tsx`), l'agent et l'export lisent cette même définition. `tests/engine.mjs` vérifie que chacune part et arrive exactement sur les bons plans, à l'endroit et à l'envers ; `tests/export.mjs` compare chacune à l'aperçu.

## Compositing par nœuds

`src/engine/nodes.ts` décrit les nœuds (entrées, réglages, shaders), et tous les effets et générateurs y servent aussi de nœuds. `src/engine/graph.ts` calcule le graphe d'un plan en couleurs linéaires flottantes : les transformations qui se suivent sont réunies en un seul rééchantillonnage, une étape inutile n'est pas calculée, et une mémoire garde ce qui n'a pas changé pendant un réglage ou d'une image à l'autre. `src/engine/templates.ts` contient les graphes prêts à l'emploi. La page Composition (`src/ui/Graph.tsx`) et la commande `edit_graph` de l'agent modifient le même graphe. `tests/nodes.mjs` compare les nœuds à leurs formules ; `tests/graph.mjs` compose à la souris dans l'application, puis compare le film exporté à l'aperçu.

## Étalonnage

Un nœud d'étalonnage est un seul shader (`GRADE` dans `src/engine/shaders.ts`), calculé en flottants : zones d'exposition et balance en lumière linéaire, roues, courbes et maillage de couleur en valeurs vidéo. L'erreur d'aller-retour entre ces deux espaces est retirée à chaque nœud, vingt nœuds neutres rendent donc l'image intacte. `renderer.selection()` calcule la sélection (couleurs prélevées, plages, débruitage, bords) et `grade()` relie les nœuds à la suite, en parallèle, en calque ou hors de la sélection précédente. Les instruments lisent des valeurs flottantes, pas l'image à 8 bits de l'écran. `src/app/lut.ts` sort une table .cube, `src/core/cdl.ts` des valeurs ASC CDL ; tous deux nomment ce que le format ne peut pas porter.

## Agents

ACP pour les agents intégrés (Claude Code, Codex, OpenCode, Gemini CLI, Hermes, Goose, Cursor, Copilot, Qwen Code, Kimi, Vibe, ou toute commande ACP). Tout autre client MCP peut se brancher sur le serveur local ; l'adresse et le jeton sont dans la fenêtre de l'agent.

## Recherche de fichiers

`electron/library.ts` tient l'index (SQLite sur disque, colonnes typées en mémoire) et `electron/library-worker.ts` le fait vivre dans son propre processus : parcours, surveillance, analyse de fond. Le texte se balaie dans un seul tampon (`src/core/search.ts`), les vecteurs d'image et de son en WebAssembly SIMD (`src/core/vectors.ts`, module fabriqué par `node build/dot.mjs`). Rien n'est parcouru avant l'accord de l'utilisateur, et rien ne quitte la machine.

## Son à part, plusieurs caméras, livraison

`electron/sync.ts` cale deux enregistrements d'une même scène à l'oreille : enveloppe d'abord, puis corrélation fine, décalage et dérive d'horloge compris, et un score qui préfère se taire. `src/core/post.ts` en tire les scènes à plusieurs caméras, `src/voice/record.ts` les prises de voix. `src/core/conform.ts` relit un montage fait ailleurs ; un rush absent garde sa place.

`electron/dcp.ts` écrit la copie cinéma sans outil extérieur : images JPEG 2000 de FFmpeg, son 24 bits, deux fichiers MXF, listes et empreintes. Le générique (`src/core/credits.ts`) avance d'un nombre entier de pixels par image.

## Compositions animées

Une composition est une page HTML filmée image par image. `electron/comp-page.ts` remplace l'horloge de la page (dates, minuteries, animations CSS, WAAPI, GSAP, anime.js, vidéos), `electron/comp.ts` la fait avancer et écrit un fichier avec transparence, que le reste de l'application monte comme un rush. La page n'a pas accès au réseau. `src/app/comps.ts` refait le rendu quand le code, un réglage ou la charte change. Les projets OpenMotion et HyperFrames s'importent en ZIP, en dossier ou par leur page (`electron/motion.ts`). Un nouveau modèle est un fichier de plus dans `modeles/`, avec sa planche `.webp` de huit images.

## Essais

    npm test                                    # commandes, couleurs, invariants de timeline
    node tests/engine.mjs                       # effets et références de couleur
    CONTRECHAMP_GL=systeme node tests/engine.mjs  # idem avec le pilote OpenGL de la machine, en textures 16 bits
    node tests/export.mjs                       # le fichier exporté est-il exactement l’aperçu ?
    node tests/nodes.mjs                        # nœuds de compositing comparés à leurs formules
    node tests/grade.mjs                        # chaque outil d’étalonnage comparé à sa formule
    node tests/looks.mjs                        # étalonner à la souris, relire .cube et CDL ailleurs
    node tests/graph.mjs                        # composer dans l’application, puis exporter
    node tests/search.mjs                       # recherche de fichiers ; CONTRECHAMP_MODELS=<dossier> ajoute le contenu
    CONTRECHAMP_MODELS=<dossier avec ears, mouth et vad> node tests/voice.mjs  # l'application pilotée par du son dans le micro, rien d'autre
    node tests/scene.mjs <dossier>              # fabrique une scène à trois caméras et une perche
    SCENE=<dossier> node tests/post.mjs [son|cam|prise|pistes|reprise|generique|salle]  # toute la postproduction ; CLAIRMETA=<script> fait contrôler la copie cinéma
    OPENMOTION=<dossier d'un projet> node tests/compositions.mjs  # compositions, charte, versions, archive
    CONTRECHAMP_CLIPS=a.mp4,b.mp4 node tests/agent.mjs [--http]   # chaîne complète avec un agent factice
    CONTRECHAMP_CLIPS=a.mp4 node tests/cloud.mjs                  # modèles en ligne contre un faux serveur

## Licences

Contrechamp : GPL-3.0-or-later. FFmpeg 6.1.1 (GPL, binaire de `ffmpeg-static`), polices Archivo, Inter, Bricolage Grotesque, Space Grotesk, Fraunces, Instrument Serif, Anton et JetBrains Mono (OFL), anime.js (MIT). Guides de style et catalogue tirés d'OpenMotion (Apache-2.0, voir `modeles/openmotion/NOTICE.md`). Modèles téléchargés à la première utilisation : SAM 2.1, Depth Anything V2 Small, LaMa, Whisper (Apache-2.0 / MIT), RIFE et Silero VAD (MIT), SigLIP 2, CLAP et Opus-MT fr-en (Apache-2.0), Real-ESRGAN (BSD-3), Parakeet TDT 0.6B v3 de NVIDIA (CC BY 4.0, conversion ONNX d’Ilya Stupakov), Supertonic 3 de Supertone (OpenRAIL-M).
