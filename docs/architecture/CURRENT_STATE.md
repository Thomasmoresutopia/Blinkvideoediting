# État du code au départ de la 3.0 (version 2.1.0)

Environ 1,9 Mo de TypeScript, 155 outils pour l'agent, 426 contrôles de calcul, 28 séries d'essais dans l'application réelle.

| Dossier | Rôle | À conserver |
| --- | --- | --- |
| `src/core` | Modèle de projet, commandes, calculs purs | `commands.ts` : seul chemin d'écriture, validé par zod, partagé par la souris, la voix et l'agent |
| `src/app` | État (zustand), historique, lecture, import | `commit()` applique une liste de commandes d'un bloc, ou rien |
| `src/agent` | Outils MCP, tours de conversation | `RunCtx` : annulation, images rendues, accord pour les dépenses |
| `src/engine` | Moteur WebGL2 flottant, nœuds, 3D | Même moteur à l'écran et à l'export |
| `src/audio` | Mixage | Même calcul à l'écoute et à l'export |
| `src/voice` | Ordres parlés, conversation | Ordres simples exécutés sans modèle |
| `src/ui` | Interface React | Timeline dessinée sur un canevas : seuls les plans visibles sont peints |
| `src/comp` | Compositions HTML animées | Lecture des projets HyperFrames et OpenMotion |
| `electron` | Fichiers, FFmpeg, modèles locaux, MCP, ACP | Recherche dans un processus à part, index SQLite et vecteurs |
| `tests` | Vitest et essais dans l'application | Client MCP extérieur : ce que voit un vrai agent |

## Ce qui sert déjà la 3.0

- Une commande lancée sur une copie du projet donne le même résultat que la vraie : la simulation ne demande donc pas un second moteur.
- L'historique garde l'état avant et après chaque geste, avec son auteur et le tour de conversation.
- L'index de recherche sait déjà rapprocher texte, images et sons, sur la machine.
- `matchScript` refuse une citation absente de la transcription.

## Défauts relevés pendant l'audit

| Défaut | Où | Conséquence |
| --- | --- | --- |
| Erreurs de sauvegarde automatique ignorées | `ui/App.tsx`, `.catch(() => {})` | Disque plein : le travail n'est plus gardé et rien ne le dit |
| Une seule sauvegarde de secours, écrasée | `project.autosave` | Un projet abîmé remplace le bon |
| Fichier temporaire à nom fixe, sans vidage sur le disque | `SAVE` | Deux écritures simultanées se mêlent ; coupure de courant possible au mauvais moment |
| Fichier de projet lu sans contrôle | `openProject` | Un fichier tronqué donne une erreur technique, sans solution proposée |
| « Nouveau projet » du menu ferme sans prévenir | `ui/App.tsx` | Un travail non enregistré disparaît de l'écran |
| Pose d'un long montage quadratique | `add_clips` | 9,7 s pour 3 000 plans |
| Conducteur gardé en mémoire vive | `store.script` | Perdu à la fermeture |
| Jetons et coûts annoncés par l'agent, jamais montrés | événement `usage` | L'utilisateur ne sait pas ce qu'il dépense |
| Outils envoyés en bloc | `toolDefs` | Environ 36 800 jetons avant le premier mot |
