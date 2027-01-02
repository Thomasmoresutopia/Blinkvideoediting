# Outils de l'agent

L'agent passe par les mêmes commandes que l'interface. Chaque commande a un schéma typé et vérifié (`zod`), refuse ce qu'elle ne sait pas faire en disant pourquoi, et rend un résultat structuré.

## Comment ils sont offerts

- **Panoplie complète** : tous les outils sont listés au client MCP.
- **Panoplie courte** (modèles locaux, mode économique) : une quarantaine d'outils, plus `find_tools` pour trouver les autres et `call_tool` pour les appeler. Les règles sont dans `src/agent/toolbox.ts`.
- **Calcul long** : au-delà de 45 secondes, l'outil rend `{ running, job }`. `wait_job` attend, `jobs` montre, arrête ou relance.
- **Accord** : un geste lourd devient une proposition au lieu d'être appliqué. Un client ne peut ni s'accorder un droit, ni accepter sa propre proposition, ni lire une clé.
- **Données non fiables** : transcriptions, scénarios, pages HTML et métadonnées reviennent comme des données. Le guide de l'agent le rappelle et aucun droit n'en dépend.

## Correspondance avec la demande

La demande 3.0 nommait vingt-trois outils. Certains sont regroupés, parce qu'un outil de plus coûte du contexte à chaque message.

| Demandé | Dans Contrechamp | Remarque |
| --- | --- | --- |
| `get_project_context` | `get_project_context` | |
| `get_project_memory`, `update_project_memory` | `project_memory` | `action` : `get`, `brief`, `person`, `scene`, `fact`, `forget`, `export`, `prefer` |
| `inspect_selection` | `inspect_selection` | Plans choisis, tête de lecture, zone montrée du doigt |
| `search_shots` | `search_shots` | Français libre ou critères ; dit ce qui a été vérifié et ce qui ne l'a pas été |
| `search_dialogue` | `search_dialogue` | |
| `find_reactions` | `find_reactions` | |
| `compare_takes` | `compare_takes` | Sept critères séparés, aucun score unique |
| `analyze_continuity` | `analyze_continuity` | |
| `propose_rough_cut` | `propose_rough_cut` | Écrit des conducteurs, ne touche pas au montage |
| `create_edit_variant` | `create_edit_variant` | |
| `compare_variants` | `compare_variants` | |
| `simulate_transaction`, `inspect_consequences` | `simulate_transaction` | `detail` donne la liste complète des conséquences |
| `apply_transaction` | `apply_transaction` | Refusé tant que l'utilisateur n'a pas accepté, si son réglage l'exige |
| `revert_transaction` | `revert_transaction` | |
| `inspect_dependencies` | `inspect_dependencies` | |
| `verify_timeline` | `verify_timeline` | Trois niveaux, chaque remarque dit si elle est mesurée ou estimée |
| `verify_render` | `verify_render` | Relit le fichier livré et le compare au montage |
| `estimate_cost` | `estimate_cost` | Argent, durée de calcul, envoi en ligne ou non |
| `inspect_job`, `cancel_job`, `resume_job` | `jobs` | `action` : `list`, `cancel`, `resume` |

## Ajoutés avec la 3.0

| Outil | Rôle |
| --- | --- |
| `propose_edit`, `proposals` | Préparer une modification importante, la réviser, la suivre |
| `story_board` | Conducteurs nommés : créer, corriger, couvrir, relier au montage, monter |
| `mission` | Travail long en étapes, repris après une coupure, avec limites de durée, d'essais et de dépense |
| `understand_rushes`, `annotate_shot`, `explore_film` | Lire les rushes, les annoter, parcourir le graphe du film |
| `get_project_context` | Tout ce que l'application sait du film, une ligne par rush ; `query` les range selon une demande |
| `settings` avec `reading` | Lire les rushes tout seul en arrière-plan, ou non |
| `protect_clips` | Verrouiller des plans ; seul l'utilisateur les déverrouille |
| `find_beats`, `cut_on_beats` | Temps d'une musique, et coupes calées dessus |
| `place_object`, `check_anchor` | Poser un objet dans un plan filmé, mesurer s'il glisse |
| `camera_report`, `mend_camera` | Bilan image par image d'une caméra retrouvée, correction d'un passage |
| `group_objects3d`, `transform_objects3d`, `inspect_model` | Groupes, gestes à plusieurs, diagnostic d'un modèle |
| `ai_costs` | Jetons, dépenses, volume envoyé, économies, budget restant |
| `analyze_surface`, `relight_shot` | Lire le relief d'un plan, le rééclairer avec trois lampes sans rien redessiner |
| `replace_background` | Changer le décor derrière un sujet, qui en prend la lumière |
| `refine_matte` | Relire les bords d'un détourage : cheveux, tissus légers, flou de bougé |
| `make_vfx` | Faire un trucage courant, décor en tête ; `preview` montre la voie gratuite, les modèles et leur prix |
| `protect_edit`, `check_edit` | N'accepter d'une vidéo d'IA que ce qui devait changer ; mesurer et classer des essais |
| `add_ai_model` avec `comfyui` | Ajouter un workflow du serveur ComfyUI de l'utilisateur |

## Ajouter un outil

1. Écrire la commande dans `src/core` si elle change le montage : l'interface l'appelle aussi, et l'annulation vient seule.
2. Sinon écrire l'outil dans `src/agent`, avec la logique partagée dans `src/app`.
3. Donner son libellé dans `LABEL` (`src/agent/session.ts`) et sa ligne dans `electron/guide.ts`.
4. L'essayer par un client MCP dans l'application lancée, refus compris.
