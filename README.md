# Contrechamp

Montage, étalonnage et effets visuels pilotés à la voix par l'agent IA de votre choix. Application de bureau, projets et rushes sur votre machine.

## Démarrer depuis les sources

    npm install
    npm start

`npm run dist` fabrique l'installateur de la machine courante (dmg sur Mac, exe sur Windows, AppImage sur Linux). Le flux `.github/workflows/installateurs.yml` fabrique les trois.

## Architecture

| Dossier | Rôle |
|---|---|
| `src/core` | Modèle de projet, 43 commandes, opérations de montage, échanges FCPXML / EDL / OTIO / SRT |
| `src/engine` | Rendu WebGL2 en flottants, ACEScg linéaire : couleur, effets, transitions, titres |
| `src/audio` | Graphe de mixage et mesure de sonie BS.1770 |
| `src/agent` | Outils donnés à l'agent, tours de dialogue |
| `src/voice` | Micro, ordres instantanés, réponse parlée |
| `src/ui` | Interface |
| `electron` | Fichiers, FFmpeg, modèles locaux (worker séparé), serveur MCP, liaison ACP, export |

Une règle tient l'ensemble : tout changement du projet passe par une commande de `src/core/commands.ts`. L'interface, la voix et l'agent appellent les mêmes, chaque commande s'annule, et une valeur mal formée est refusée avant d'atteindre le rendu. L'aperçu et l'export partagent le même moteur de rendu.

## Agents

ACP pour les agents intégrés (Claude Code, Codex, OpenCode, Gemini CLI, Hermes, Goose, Cursor, Copilot, Qwen Code, Kimi, Vibe, ou toute commande ACP). Tout autre client MCP peut se brancher sur le serveur local ; l'adresse et le jeton sont dans la fenêtre de l'agent.

## Recherche de fichiers

`electron/library.ts` tient l'index (SQLite sur disque, colonnes typées en mémoire) et `electron/library-worker.ts` le fait vivre dans son propre processus : parcours, surveillance, analyse de fond. Le texte se balaie dans un seul tampon (`src/core/search.ts`), les vecteurs d'image et de son en WebAssembly SIMD (`src/core/vectors.ts`, module fabriqué par `node build/dot.mjs`). Rien n'est parcouru avant l'accord de l'utilisateur, et rien ne quitte la machine.

## Essais

    npm test                                    # commandes, couleurs, invariants de timeline
    node tests/engine.mjs                       # effets et références de couleur
    CONTRECHAMP_GL=systeme node tests/engine.mjs  # idem avec le pilote OpenGL de la machine, en textures 16 bits
    node tests/export.mjs                       # le fichier exporté est-il exactement l’aperçu ?
    node tests/search.mjs                       # recherche de fichiers ; CONTRECHAMP_MODELS=<dossier> ajoute le contenu
    CONTRECHAMP_CLIPS=a.mp4,b.mp4 node tests/agent.mjs [--http]   # chaîne complète avec un agent factice
    CONTRECHAMP_CLIPS=a.mp4 node tests/cloud.mjs                  # modèles en ligne contre un faux serveur

## Licences

Contrechamp : GPL-3.0-or-later. FFmpeg 6.1.1 (GPL, binaire de `ffmpeg-static`), police Archivo (OFL). Modèles téléchargés à la première utilisation : SAM 2.1, Depth Anything V2 Small, LaMa, Whisper (Apache-2.0 / MIT), RIFE et Silero VAD (MIT), SigLIP 2, CLAP et Opus-MT fr-en (Apache-2.0), Real-ESRGAN (BSD-3).
