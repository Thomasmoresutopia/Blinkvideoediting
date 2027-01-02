# Logiciels et dépôts comparés

Relevé du 30 décembre 2026, d'après les pages citées. Aucun de ces logiciels n'a été essayé ici : ce document ne prétend à aucune supériorité.

## Logiciels du commerce

| Logiciel | Ce que fait l'IA | Contrôle et données | À retenir |
| --- | --- | --- | --- |
| Adobe Premiere, [AI Assistant](https://www.provideocoalition.com/premiere-ai-assistant/amp/) (bêta) | Range, renomme, cale les caméras, pose des repères, assemble un premier montage | Annulable, mais les gestes de l'assistant se mêlent à ceux du monteur dans l'historique. Service en ligne | Un tour de l'IA doit rester annulable d'un bloc |
| DaVinci Resolve [21](https://digitalproduction.com/2026/07/29/how-much-intelligence-in-davinci-resolves-ai/) et [21.1](https://www.redsharknews.com/davinci-resolve-21.1-new-features-release) | IntelliSearch (visages, objets, scènes), lecture du clap, montage d'après un scénario depuis la [version 20](https://www.engadget.com/apps/davinci-resolve-20s-latest-ai-feature-can-create-an-entire-timeline-based-on-a-script-120009351.html), serveur MCP natif dans Studio | Local. Recherche en anglais seulement selon l'essai cité, plus de faux positifs que d'oublis | Rechercher en français ; dire pourquoi un passage est proposé |
| Avid Media Composer [2026.8](https://www.avid.com/press-room/2026/08/avid-shows-the-future-of-agentic-editing-at-ibc2026) | PhraseFind AI, coupe automatique entre caméras selon qui parle, panneau Gemini annoncé | Couche d'agents montrée au salon, sans date | Le lien entre scénario et prises reste la force d'Avid |
| Final Cut Pro [12](https://www.newsshooter.com/2026/01/28/final-cut-pro-12-0/) | Recherche dans les paroles et les images, temps de la musique | Mac Apple silicon | Recherche en langage courant |
| Descript [Underlord](https://help.descript.com/getting-started/underlord-beta-your-ai-co-editor-in-descript.md) | Agent de montage par le texte | En ligne, à crédits ; la page conseille de tout relire | Montrer coûts et doutes |
| Blender, [serveur MCP du Lab](https://www.blender.org/?p=96198) | L'agent écrit du Python dans Blender 5.1 et plus | Exécute le code sans garde-fou, selon la page | Échanger des fichiers glTF plutôt que d'exécuter du code |

## Trucages par IA (relevé du 2 janvier 2027)

| Service | Ce qu'il fait | Limites relevées | Réponse de Contrechamp |
| --- | --- | --- | --- |
| Beeble [SwitchX 3.0](https://sceneos.io/kb/beeble-switchx-3-0) | Nouveau décor et nouvelle lumière régénérés ensemble, d'après un texte ou une image | 240 images par l'API, 1080p ; l'image est régénérée, sans garantie sur chaque pixel ; 0,10 à 0,30 $ les 30 images | Éclairage et décor locaux sur les vrais pixels ; SwitchX reste utilisable avec votre compte, tenu au vrai plan |
| Beeble [SwitchLight 3.0](https://beeble.ai/research/switchlight-3-0-is-here) | Vidéo vers passes de matière (normales, rugosité, albédo) | Studio local sous Windows avec carte NVIDIA | Normales et distance seulement, sur tout ordinateur. Pas d'albédo ni de rugosité |
| Higgsfield [Genjutsu](https://higgsfield.ai/blog/higgsfield-genjutsu) | Transfert de mouvement, remplacement d'objet | 4 à 30 s, 1080p, en ligne ; aucun masque décrit | Ne le remplace pas : sa vidéo importée est recalée et réduite à la zone changée |
| [ComfyUI](https://docs.comfy.org/development/comfyui-server/comms_routes) | Graphes de modèles ouverts | Pas de montage ; carte graphique nécessaire pour la vidéo | Ses workflows deviennent des modèles de Contrechamp |

Aucun rendu de ces services n'a été payé ni comparé image par image. Le tableau compare des fonctions et des limites écrites, pas une qualité d'image.

## Dépôts libres

| Dépôt | Licence lue | Méthode utile | Décision |
| --- | --- | --- | --- |
| [hyperframes](https://github.com/heygen-com/hyperframes) | Apache-2.0 | Compositions HTML rendues image par image | Déjà lisible dans Contrechamp (`import_composition`). Rien à ajouter |
| [OpenMontage](https://github.com/OpenMontageInc/OpenMontage) | AGPL-3.0 | Étapes à valider, coût annoncé, journal des décisions, relecture finale | Idées reprises. Pas de code : l'AGPL imposerait ses conditions |
| [video-use](https://github.com/browser-use/video-use) | MIT | Le modèle lit un texte compact et ne regarde une planche qu'aux points de décision ; trois reprises au plus | Méthode reprise, réécrite |
| [lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar) | non établie par la page | 99 styles de films écrits en code | Non retenu : hors du montage de rushes, licence à vérifier |
| [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) | Apache-2.0, Remotion à part | Fiches de plans pour films de produit | Non retenu : dépend de Remotion |
| [autoclip](https://github.com/zhouxiaoka/autoclip) | MIT | Formats courts tirés d'un long entretien ; modèles locaux par Ollama ou LM Studio | Idée des modèles locaux reprise, réécrite |
| [openmotion](https://github.com/nexu-io/openmotion) | Apache-2.0 | Guide de mouvement, imitation d'une référence | Déjà intégré depuis la 1.3 |
| [rea-video](https://github.com/JuneYaooo/rea-video) | Apache-2.0 | Une preuve mesurée l'emporte sur l'impression visuelle ; les conflits sont signalés | Principe repris dans la vérification |
| [ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill) | MIT | 12 outils exposés sur 41, chaque sortie relue | Principe repris : panoplie courte et fichiers relus |

Les nombres d'étoiles et performances annoncés par ces projets ne sont pas repris : ils ne sont pas vérifiés.

## Où se place Contrechamp 2.1

**Acquis** : montage, étalonnage, compositing, 3D, mixage et livraison dans une seule application libre et locale ; un seul bus de commandes pour la souris, la voix et l'agent ; un tour de l'agent annulé d'un geste.

**Manques constatés dans le code** : rien ne dit ce qu'une modification entraîne avant de l'appliquer ; aucune mémoire du film ni des choix ; conducteur perdu à la fermeture ; un seul projet de secours par film, écrasé toutes les huit secondes ; erreurs de sauvegarde tues ; pas de modèle local ; 155 outils envoyés en bloc à l'agent.
