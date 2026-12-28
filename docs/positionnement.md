# Contrechamp 1.9 · Du dialogue au premier montage

**Décision produit.** Concentrer la première évolution sur les interviews, le documentaire et les scènes dialoguées. Une proposition de l’agent doit pouvoir se vérifier à l’écoute, se modifier prise par prise et devenir une timeline indépendante. Le monteur conserve la décision éditoriale.

Cette étude compare les fonctions décrites par les éditeurs et le code de l’archive Blinkvideoediting fournie, au 28 décembre 2026. Aucune mesure comparative de vitesse, de qualité créative ou de part de marché n’a été réalisée.

## Ce qui fixe le niveau attendu

| Solution | Fonction documentée | Conséquence pour Contrechamp |
|---|---|---|
| Adobe Premiere | L’assistant organise les médias, assemble une première version et ajoute sous-titres ou effets à partir de consignes. [Adobe, Assistant IA](https://helpx.adobe.com/premiere/desktop/premiere-ai-assistant/overview.html) | Une conversation seule distingue peu le produit. Montrer les choix, leur provenance et l’effet d’un changement de prise sur la durée. |
| DaVinci Resolve Studio | IntelliScript assemble d’après le dialogue et conserve d’autres prises sur des pistes désactivées. Audio Assistant prépare le mixage selon la livraison. [Blackmagic, prises, p. 25](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_20_New_Features_Guide.pdf#page=25) · [Mixage, p. 97](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_20_New_Features_Guide.pdf#page=97) | Comparer les alternatives avant montage. Une correspondance textuelle ne dit rien du jeu. Rendre explicite le contrôle du son séparé. |
| Avid Media Composer | ScriptSync AI associe les prises aux répliques du scénario avec le moteur PhraseFind. [Avid, guide du montage, p. 579](https://resources.avid.com/SupportFiles/attach/Media_Composer/Media_Composer_v2025.x_Editing_Guide.pdf#page=579) | Pouvoir partir du dialogue écrit et contrôler les prises d’une même phrase. Prochaine étape à évaluer, la gestion des scènes et des personnages. |
| Final Cut Pro | Recherche dans les mots prononcés, les descriptions visuelles et les métadonnées. [Apple, recherche des plans](https://support.apple.com/en-mk/guide/final-cut-pro/ver65764b45/mac) | Réutiliser l’index image et son déjà présent dans Contrechamp pour suggérer ensuite des plans de coupe contextualisés. |
| Descript | Underlord applique des demandes de coupe, de réorganisation et de sous-titrage. [Descript, Underlord](https://help.descript.com/getting-started/underlord-overview) | Garder une entrée simple et offrir une sortie vers un montage détaillé, modifiable image par image. |
| Adobe Firefly | Quick Cut transforme une intention et des médias choisis en première version, y compris pour les interviews. [Adobe, Quick Cut](https://helpx.adobe.com/firefly/web/firefly-video-editor/create-quick-cut/create-video-quick-cut.html) | Rendre visibles la durée, les citations retenues et les passages qui exigent un arbitrage. |

## Ce que change la version 1.9

L’archive 1.8 contenait déjà transcription locale, montage par suppression de mots, agents ACP, accès MCP, versions, mixage, étalonnage et sorties cinéma. Le conducteur permet désormais de construire le récit depuis les rushes avant de les poser sur la timeline.

1. Demander une proposition à l’agent ou coller le dialogue, une réplique par ligne. Le rapprochement local recherche des mots consécutifs dans une même source. Il tolère les différences de casse, d’accents et de ponctuation. Une pause supérieure à deux secondes interrompt la recherche.
2. Relire le motif proposé par l’agent, choisir la prise, l’écouter et régler la respiration. Le compteur affiche l’écart à la cible. Changer une prise peut allonger le montage. Aucun mot n’est coupé automatiquement pour tenir une durée.
3. Créer une nouvelle timeline avec le format de la timeline active. Les repères facultatifs indiquent la réplique, le nom du rush et la position relative du début d’extrait à la cadence de montage. Ils ne constituent pas le timecode absolu de la caméra.
4. Dans **Livraison → Contrôle**, inspecter les problèmes classés par gravité et enregistrer le rapport texte. Le contrôle distingue une piste nommée « Sous-titres » d’un carton autonome pour détecter les trous d’image. Il vérifie les sources son audibles et suspend les mesures qui seraient trompeuses.

**Limites actuelles.** Le texte est comparé à la transcription, qui peut elle-même contenir des erreurs. Une citation exacte peut changer de sens hors contexte. Un rush audio seul ne produit aucune image. Les vignettes aident au repérage et l’écoute joue les extraits avant mixage. Il faut relire les raccords son et image sur la timeline. Le brouillon reste en mémoire pendant la session du projet. Les prises non retenues restent dans les rushes. Les titres automatiques peuvent nécessiter une correction. Le contrôle visuel par échantillonnage ne certifie pas un master.

## Prochaines priorités proposées

| Ordre | Travail | Critère de réussite proposé |
|---|---|---|
| 1 | Valider le conducteur sur des interviews françaises, des scènes à prises multiples et des micros séparés. Mesurer aussi la transcription avec accents, bruit et chevauchements. | Mesurer le temps jusqu’à un premier montage jugé exploitable, le nombre de corrections et le taux de mots coupés. Aucune validation silencieuse d’une citation absente du texte. |
| 2 | Enregistrer plusieurs conducteurs nommés, conserver les choix écartés et restituer la phrase avant et après chaque extrait. | Après fermeture et réouverture, retrouver les choix, le contexte et les variantes. Signaler toute source modifiée. |
| 3 | Exploiter les recherches image et son pour proposer des plans de coupe sans modifier la continuité des voix. | Faire vérifier sources, droits, durée et pertinence par un monteur. Conserver intégralement le dialogue verrouillé. |
| 4 | Contrôler le fichier rendu, puis les échanges avec les outils de finition. | Comparer nombre d’images, cadence, canaux, niveaux et sous-titres après réimport. Faire vérifier le DCP sur un équipement de projection indépendant. |

**Protocole de comparaison proposé.** Fournir les mêmes rushes autorisés et le même brief à plusieurs monteurs. Alterner l’ordre des logiciels. Comparer un portrait de 60 secondes, une scène à trois prises et un entretien multicaméra avec perche. Chronométrer séparément indexation, intervention humaine et rendu. Faire noter à l’aveugle fidélité des citations, rythme, continuité et qualité sonore. Publier les réglages, les échecs et les temps médians avant toute revendication de supériorité.
