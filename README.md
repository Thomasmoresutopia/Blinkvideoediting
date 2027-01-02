# Contrechamp

Montage, étalonnage et effets visuels pilotés à la voix par l'agent IA de votre choix. Application de bureau, projets et rushes sur votre machine.

**Contrechamp est un logiciel libre**, sous licence [GNU GPL version 3 ou ultérieure](LICENSE), comme Blender. Vous pouvez l’utiliser, l’étudier, le modifier et le partager, y compris pour un travail payé. Les films que vous faites avec lui vous appartiennent. Pour participer : [CONTRIBUTING.md](CONTRIBUTING.md).

## Se déplacer dans la timeline

- **Bande du film entier**, sous la timeline : glisser le cadre pour se déplacer, tirer un de ses bords pour zoomer, cliquer ailleurs pour y aller, double-cliquer pour tout voir.
- **Molette** : avance dans le film. Avec Ctrl, ou en pinçant le pavé tactile, zoome sous le pointeur. Quand des pistes sont cachées plus bas, elle les fait défiler ; Maj, ou le pointeur sur la règle, garde alors le déplacement dans le temps. Le bouton du milieu tire la timeline.
- **Aller à** (touche G, ou clic sur le timecode) : un numéro de plan, un nom, un repère ou un temps comme `1:20`.
- **Clavier** : `+` et `-` zooment, `Z` montre tout le film puis ramène où l'on était, `Maj Z` cadre la sélection, `Page ↑ ↓` change d'écran, `Maj ↑ ↓` va d'un repère à l'autre.
- La vue suit la tête de lecture, défile quand un plan, un bord ou la tête est tenu contre le côté, et se retrouve en changeant de page ou de sous-montage.

À la voix : « plan 12 », « repère suivant », « zoome sur la sélection », « vue d’ensemble ». L'agent passe par l'outil `control` (`go`, `show`, `view`). Essai : `node tests/navigation.mjs rush.mp4`.

## Annuler une commande vocale

Dites « annule » pour défaire le dernier changement, ou « annule la dernière commande », « je me suis trompé », « pas ça » pour défaire votre dernier ordre lui-même. Un bouton **Annuler cet ordre** suit aussi chaque phrase, sous la conversation. L’ordre se défait en entier : toutes ses étapes de montage, une page ouverte, un réglage, un nouveau projet, un calcul ou un export en cours, un travail confié à l’agent, qui s’arrête. « Rétablis » le rend, sauf un calcul ou une demande interrompus. Un fichier déjà enregistré ou exporté reste sur le disque.

## Créer avec vos comptes en ligne

**Montage → Créer** fabrique un plan, une image, un bruitage, une musique ou une voix off à partir d’un texte. Le résultat arrive dans les médias, puis **Insérer ici** le pose à la tête de lecture.

| Compte | Ce qu’il crée |
|---|---|
| [fal.ai](https://fal.ai/dashboard/keys) | Vidéo, image, son, musique, voix, et la retouche de plans filmés |
| [Google AI Studio](https://aistudio.google.com/apikey) | Vidéo (Veo), image (Nano Banana), musique (Lyria) |
| [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) | Son, musique, voix de votre compte |
| [Replicate](https://replicate.com/account/api-tokens) | Tout modèle public, ajouté par son nom |
| [Beeble](https://developer.beeble.ai) | SwitchX : nouveau décor et nouvelle lumière sur un plan filmé, 240 images au plus |

- **Clés.** Une par compte, dans Réglages → Comptes de génération. Elles restent dans le trousseau du système et ne partent que chez leur fournisseur. **Essayer la clé** ne coûte rien.
- **Prix.** Il s’affiche avant l’envoi et suit la durée et la définition. Rien ne part sans votre accord. Le budget par projet et le mode local strict s’appliquent. Les prix sont indicatifs : votre fournisseur fait foi.
- **Images de départ et de fin.** Selon le modèle, partez de l’image que montre la tête de lecture ou d’une image des médias.
- **Autre modèle.** Collez l’adresse de sa page chez fal.ai ou Replicate. Contrechamp lit sa fiche et remplit texte, images, durée, définition et format.
- **OpenRouter et les fournisseurs connus, déjà remplis.** Réglages → Autres fournisseurs : un bouton par service (OpenRouter, Vercel AI Gateway, Requesty, Hugging Face, OpenAI, Anthropic, Google, Mistral, xAI, DeepSeek, Groq, Together…), puis il ne reste qu’à coller la clé. OpenRouter arrive avec des modèles d’image, de vidéo, de voix et de musique, et **Lire ses modèles** propose les autres.
- **Mettre à jour ou supprimer un fournisseur.** Chaque ligne de la liste a ses boutons. **Mettre à jour** relit ce que le fournisseur propose : les nouveaux modèles de création se cochent (quand il les décrit, comme OpenRouter), les durées et les voix suivent, et les disparus sont signalés. **Supprimer** efface aussi sa clé.
- **Votre serveur ComfyUI.** Réglages → Autres fournisseurs → ComfyUI, puis un workflow exporté par « Exporter (API) ». Contrechamp reconnaît où entrent le plan, le détourage, les images et la consigne, et reprend le résultat dans le montage. Avec un serveur sur votre ordinateur, rien n’en sort.
- **N’importe quel autre fournisseur.** Réglages → Autres fournisseurs : un nom, l’adresse de l’API, la clé, puis les modèles. Les services au format d’OpenAI (images, voix, vidéos, modèles de langage) fonctionnent avec leur adresse. Pour les autres, **Requête sur mesure** reprend l’exemple de leur documentation : chemin, corps JSON, et suivi si le travail est long. Un serveur sur votre ordinateur ou votre réseau convient aussi. La clé ne part que vers l’adresse donnée.
- **Le bon outil, et son prix.** Sous le modèle choisi, Contrechamp donne son rang dans les classements publics d’[Artificial Analysis](https://artificialanalysis.ai/) (relevés le 2 janvier 2027), ou dit « qualité non mesurée », et propose **Meilleure qualité**, **Bon rapport** et **Moins cher** avec la raison. Avant tout envoi, il montre le prix et d’où il vient, ou dit qu’il est inconnu, et signale un modèle moins cher proche en qualité. L’agent suit le même conseil.
- **À la voix ou par écrit.** « Crée une ambiance de forêt la nuit de dix secondes et pose-la ici. » L’agent propose, vous acceptez le prix.

Essai après compilation, sans réseau ni dépense : `node tests/create.mjs`.

## Trucages qui gardent la prise de vue

Page Effets → **IA**, ou à la voix. Ces outils tournent sur votre ordinateur, sans compte ni abonnement.

- **Lumière.** Trois lampes épousent les volumes du plan et portent des ombres ; celles du tournage s’effacent. Huit éclairages de départ, puis les lampes se glissent dans l’image. Rien n’est redessiné : un visage ou un texte reste celui du tournage. « Fais-en un clair de lune, lumière de gauche. »
- **Nouveau décor, gratuit.** Le sujet détouré garde ses vrais pixels et prend la lumière du nouveau décor, qui suit la caméra et reçoit le grain du plan. Les cheveux et les bords flous sont d’abord relus pixel par pixel sur votre ordinateur (modèle de 104 Mo, téléchargé une fois).
- **Trucages courants.** Quinze trucages prêts à l’emploi, à commencer par **Remplacer le décor** : effacer, remplacer, ajouter, ciel, décor prolongé, écran, nuit, météo, feu et fumée, tirs, foule, époque, dégâts, hologramme. Contrechamp écrit la consigne, l’envoie au modèle que vous avez branché après votre accord sur le prix, et ne garde du résultat que ce qui devait changer. La voie gratuite est rappelée quand elle existe.
- **Votre compte Higgsfield.** Réglages → Comptes de génération → Higgsfield → **Se connecter**. La connexion se fait dans votre navigateur, par leur serveur MCP officiel : Relight, Retouche, Genjutsu, Wan 3.0, Happy Wan et MAGI-2.5, payés avec vos crédits. Le prix exact est redemandé avant chaque lancement. Wan 2.7 se branche aussi en direct, avec une clé Alibaba Cloud.
- **Garder le vrai plan.** Une IA générative redessine toute l’image : elle glisse, change de teinte et adoucit. Contrechamp recale sa vidéo, puis n’en prend que la zone changée, ou que la lumière. Cela vaut pour une vidéo créée ici comme pour une vidéo importée de Beeble, Higgsfield ou Runway.
- **Comparer des essais.** Ressemblance, glissement, teinte, tremblement : chaque essai est mesuré contre le plan filmé, et le plus fidèle est désigné.
- **Passe de relief.** L’effet du même nom sort les normales ou la distance, pour Nuke, Blender ou Resolve.

Le premier calcul du relief prend une à trois secondes par image sans carte graphique (modèle de 151 Mo, téléchargé une fois). Ensuite, l’éclairage se règle sans le refaire.

Essai après compilation, sans réseau ni dépense : `node tests/vfx.mjs`.

## Version 3.0 · L’IA prépare le film, vous le dirigez

- **Mon film.** Personnes, scènes, décisions et préférences que Contrechamp garde d’une séance à l’autre. Tout se lit, se corrige, s’efface et s’exporte. Aucune préférence n’est retenue sans votre accord.
- **Lecture des rushes sur la machine.** Voix séparées, visages, valeurs de plan, mouvements, netteté. « Trouve quand elle parle de son père » ramène au passage exact, avec la raison de chaque résultat.
- **Premier jet et variantes.** Un conducteur en cartes, relié au montage, à partir des rushes ou d’un scénario. Six styles de variantes se comparent côte à côte, sans recopier un seul rush.
- **Décisions.** L’agent propose, l’application simule et montre les conséquences, vous acceptez tout, une partie ou rien. Un plan protégé le reste.
- **Objet posé dans un plan filmé.** La caméra du plan est retrouvée, le sol, l’ombre, la lumière, le grain et ce qui passe devant sont accordés. Ce qui n’a pas pu être mesuré est écrit.
- **Musique.** Les temps d’un morceau se repèrent, même s’il change d’allure, et les coupes s’y calent : « Cale les coupes sur la musique ».
- **Contrôle.** Vérifications techniques, de continuité et de fidélité à votre demande, puis relecture du fichier livré.
- **Sûreté.** Enregistrement d’un seul tenant, copies échelonnées, reprise après un plantage, vraie interruption des calculs longs, mode local strict, budget.

Tout ce que l’agent fait se fait aussi à la main, sans IA et sans réseau. Mesures et échecs : [docs/BENCHMARKS.md](docs/BENCHMARKS.md). Limites : [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md).

Essais après compilation : `node tests/bench/scenarios.mjs`, `node tests/film.mjs`, `node tests/mission.mjs`, `node tests/place.mjs`, `node tests/rhythm.mjs`.

## Version 2.1 · Espace 3D, voix plus légère, logiciel libre

- **Scène 3D dans la timeline.** Images, formes, texte et logo en volume, modèles glTF, GLB, FBX, OBJ, STL, PLY et USDZ avec leurs animations, lumières à ombres douces, ciel, caméra avec profondeur de champ et flou de bougé. Effets → Espace 3D, ou « Ajoute un titre en volume qui dit… ».
- **Poignées et vue libre.** Un objet se glisse, se tourne et s’agrandit dans l’image ; Maj le fait glisser sur le sol. La vue libre tourne autour de la scène sans toucher à la caméra du film.
- **Caméra d’un plan filmé.** Panneau IA → Caméra du plan : le mouvement de la caméra est retrouvé sur la machine, trois clics montrent le sol, et un objet posé dans le décor y reste.
- **Reconnaissance vocale TinyASR.** Le modèle français passe de 660 à 34 Mo et comprend mieux les ordres dans nos essais.
- **Logiciel libre.** Licence GPL version 3 ou ultérieure, composants et licences listés dans Réglages → À propos.

Sans carte graphique, une scène 3D se calcule lentement : baissez « Poses superposées » du nœud Rendu 3D pendant le travail, remontez-le avant l’export.

Essais après compilation : `node tests/space3d.mjs`, `node tests/models3d.mjs`, `node tests/space-ui.mjs`, `node tests/match.mjs`.

## Version 2.0 · Finir un film

Chaque fonction existe à la souris, à la voix et comme outil de l’agent.

- **Sous-montages.** Clic droit sur des plans, **Réunir en sous-montage**. Le double-clic l’ouvre, **Revenir au film** en sort. Il se coupe, s’étalonne et change de vitesse comme un seul plan.
- **Vitesse variable.** Réglages → Vitesse : cinq préréglages, puis une courbe dont on tire les points. Le son garde sa hauteur.
- **Console.** Page Son : traitements sur chaque plan, piste, bus et sur la sortie (égaliseur, compresseur, porte de bruit, dé-esseur, réverbération, écho, saturation, son filtré, limiteur), départs, automatisation, égalisation des dialogues.
- **Groupes et versions.** Page Étalonnage : des nœuds communs à une scène, avant ou après ceux du plan, et plusieurs étalonnages gardés pour un même plan.
- **Trucages.** Page Livraison : envoi des plans en EXR, DPX ou TIFF avec marges et feuille de route, puis remontée de la dernière version revenue. Une suite d’images s’importe comme un rush.
- **Livraison.** File d’attente, un fichier par plan ou par marqueur, timecode incrusté, comparaison de deux timelines, import de sous-titres SRT, VTT et ASS.

Vers Resolve, Premiere ou Avid, un sous-montage est déplié et une vitesse variable devient sa vitesse moyenne : l’export le signale.

Essais après compilation : `node tests/finish.mjs`, `node tests/finish-ui.mjs`, `node tests/finish-agent.mjs`.

## Version 1.9.9 · Analyse à l’import et montage

Dans **Montage → Médias → Gemini**, enregistrez la clé, cochez **Inclure le son et les fichiers audio** pour traiter aussi les dialogues et les sons séparés puis activez **Analyser automatiquement les médias du projet**. L’autorisation s’applique aux vidéos présentes et futures du projet sur cette machine. Pour changer le traitement du son, désactivez puis réactivez l’analyse avec le réglage voulu. Google peut facturer les traitements.

Les images sont envoyées en JPEG, les fichiers audio autorisés en MP3 mono. Les vidéos passent une à une dans Gemini 3.5 Flash-Lite par tranches de trois minutes maximum, à une image toutes les deux secondes. Les extraits de 15 s ou moins gardent une image par seconde. Le son autorisé reste continu. Les réponses automatiques sont limitées à 1 024 tokens par extrait. La recherche par mots-clés dans les fiches est locale. La demande de montage inclut au maximum quatre extraits de description de 220 caractères chacun. L’agent peut demander davantage de détails avec video_notes. Les repères des fiches partent du début de chaque extrait. Les descriptions sont mises en cache et disponibles à l’agent. Les actions brèves et les détails visuels demandent une vérification ciblée. Le bouton **Monter avec l’agent** demande un montage à partir de la fiche. Pour une sélection plus large, demandez par exemple « Monte les meilleures réactions dans l’ordre chronologique ». L’agent peut consulter les fiches avec `video_notes`, contrôler l’analyse automatique avec `auto_video` et placer les extraits avec `add_clips`.

## Version 1.9.5 · Recherche Gemini

L’indexation se poursuit en arrière-plan, par lots de huit extraits maximum. Sur Linux, la lecture et l’export suspendent l’extraction Gemini. Les envois déjà engagés peuvent se terminer. Vous pouvez chercher dans les passages déjà traités ou arrêter le travail et le reprendre avec les mêmes réglages.

Avec l’agent, essayez « Indexe les vidéos sélectionnées en arrière-plan ». L’outil `video_index` permet de démarrer, suivre et arrêter cette tâche. `search_video` interroge les passages prêts et `understand_video` décrit un extrait.

Dans **Montage → Médias**, sélectionnez les rushes et ouvrez **Recherche Gemini**. Sans sélection, la liste filtrée est utilisée. Créez une clé API sur https://aistudio.google.com/apikey et collez-la dans le champ dédié. Elle est conservée dans le trousseau lorsque disponible, sinon pour la session. Le bouton **Retirer la clé** la supprime de l’application.

- **Par plan** est un mode optionnel. Un premier passage FFmpeg local détecte les coupes à basse résolution. Chaque plan détecté est subdivisé en intervalles de trois secondes maximum. Une image JPEG de 640 pixels maximum est prélevée au milieu de chaque intervalle. Le détail des mouvements et les fondus ne sont pas garantis. Le nombre d’images et le coût estimé sont présentés avant envoi.
- **Éco** extrait une image JPEG au milieu de chaque tranche de 10 secondes. **Équilibré**, le mode par défaut, prélève une image toutes les 3 secondes. Ces deux modes utilisent des images de 448 pixels maximum et évitent la détection initiale des coupes. Les plans fugaces peuvent manquer. Le logiciel utilise la copie fluide lorsqu’elle convient, sinon l’original. Le montage et l’export ne changent pas.
- **Inclure le son** ajoute des extraits de 30 secondes au maximum, mono MP3 16 kHz à 32 kbit/s. Ce format privilégie les voix. Il perd la stéréo et les hautes fréquences. Images et sons sont classés séparément dans la même liste de résultats.
- Cliquez sur **Indexer la sélection**, vérifiez les noms et confirmez. Seuls les extraits sans empreinte en cache sont envoyés à Google. Les quotas dépendent du compte. Les tarifs indicatifs affichés supposent une indexation complète et excluent les recherches texte. Vérifiez https://ai.google.dev/gemini-api/docs/pricing avant envoi. Évitez les rushes confidentiels sur une offre qui permet la réutilisation des données.
- Décrivez le passage puis cliquez sur **Rechercher via Google**. Seul le texte part à cette étape. Les empreintes sont comparées sur votre ordinateur. Les résultats sont des candidats. **Vérifier avec l’agent** lance une demande distincte auprès de l’agent configuré, qui peut accéder aux images du passage.
- Après interruption, reprenez avec la même sélection et les mêmes options. Vider le cache efface aussi les empreintes. Retirer la clé ne les efface pas.

**Comprendre ce passage** envoie jusqu’à 12 secondes de vidéo à Gemini 3.8 Flash, à 4 images/s et avec le son si activé. La description est conservée dans le cache. Sur un seul rush, **Comprendre le début du rush** est disponible directement. Google facture cette opération selon le modèle d’analyse.

Essai hors réseau avec réponse simulée après compilation via `node tests/gemini.mjs`.

## Version 1.9.1 · Analyse rapide

Dans **Montage → Médias**, sélectionnez jusqu’à 12 vidéos, puis cliquez sur **Analyse rapide**. Sans sélection, le bouton prend les vidéos visibles après filtrage. Vérifiez le nombre affiché avant de cliquer.

Contrechamp extrait localement jusqu’à six images par vidéo, avec un maximum de 36 par planche. Avec un agent qui accepte les images, la première demande contient déjà la planche, les noms et les repères temporels. Ces données peuvent quitter la machine selon l’agent choisi. Ce bouton ne joint ni la bande sonore ni le fichier vidéo. Avec les autres agents, la demande indique comment obtenir la planche par l’outil MCP `survey_media`.

Le survol peut manquer un plan court. Pour affiner une sélection, demandez à l’agent d’inspecter le passage, de mesurer les coupes, les silences et la sonie (`analyze_media`) ou de transcrire les dialogues (`transcribe`). La préparation des images et la transcription peuvent démarrer avant la fin de la copie optimisée. Les vignettes et les mesures complètes sont mises en cache séparément sur la machine.

## Version 1.9 · Conducteur

Depuis **Montage → Médias** après import, ou **Montage → Texte**, ouvrez **Conducteur**. Pour le premier essai, utilisez deux prises d’une même scène dialoguée.

1. Transcrivez les rushes sur la machine. Le modèle se télécharge à la première utilisation. La langue se règle dans les préférences.
2. Collez le dialogue, une réplique par ligne, et choisissez **Retrouver les prises**. Vous pouvez aussi ajouter chaque phrase depuis le volet gauche. Avec un agent configuré, essayez « Propose un conducteur de 45 secondes sur le départ. Garde la révélation pour la fin. » L’agent peut recevoir le texte des rushes. Pour garder ce travail local, utilisez la recherche et le collage sans agent.
3. Vérifiez le choix et la durée de chaque prise. Le bouton d’écoute joue le son de la prise, y compris le son synchronisé lorsqu’il couvre le passage. Modifiez l’ordre avec les flèches. Corrigez les lignes signalées en rouge ou retirez-les. Le temps cible est indicatif.
4. Cochez les repères ou les sous-titres souhaités puis cliquez sur **Créer la timeline**. Le montage actif reste disponible. Une annulation suffit pour retirer la variante. Fermer le dialogue conserve le brouillon en mémoire jusqu’au changement de projet ou à la fermeture de l’application.
5. Ouvrez **Livraison → Contrôle**. Les lignes datées permettent de rejoindre le problème. **Rapport .txt** produit un compte rendu local du montage. Un changement du montage invalide le résultat.

Le nouvel outil MCP `propose_script` reçoit des lignes ordonnées. Exécuter d’abord une simulation, puis passer `dry_run` à `false` pour ouvrir la proposition. Les identifiants de rush et les positions sources `near` en secondes sont facultatifs. L’outil renvoie les correspondances et les conflits. La commande interne `assemble_script` est réservée à la validation du conducteur.

```json
{
  "name": "Le départ",
  "target": 45,
  "margin": 0.12,
  "dry_run": true,
  "lines": [
    { "quote": "La mer était calme.", "why": "Installer le lieu" },
    { "quote": "On est partis.", "why": "Déclencher le récit" }
  ]
}
```

[Positionnement, limites et protocole de comparaison](docs/positionnement.md)

## Démarrer depuis les sources

    npm install
    npm start

`npm run dist` fabrique l'installateur de la machine courante (dmg sur Mac, exe sur Windows, AppImage sur Linux). Le flux `.github/workflows/installateurs.yml` fabrique les trois.

## Architecture

| Dossier | Rôle |
|---|---|
| `src/core` | Modèle de projet, commandes, conducteur, contrôle qualité, opérations de montage, échanges FCPXML / XML de Premiere / EDL / OTIO / SRT |
| `src/engine` | Rendu WebGL2 en flottants, ACEScg linéaire : couleur, effets, transitions, titres |
| `src/audio` | Graphe de mixage et mesure de sonie BS.1770 |
| `src/agent` | Outils donnés à l'agent, tours de dialogue |
| `src/voice` | Écoute mains libres, une centaine d'ordres compris sans l'agent, numéros à l'écran, réponse parlée |
| `electron/voice-worker.ts` | Processus de la voix : détection de parole, reconnaissance (TinyASR) et synthèse (Supertonic), sur la machine |
| `src/comp` | Compositions animées : réglages, charte, empreinte |
| `src/ui` | Interface |
| `modeles` | Modèles animés, aides d'animation, guides de style d'OpenMotion |
| `electron` | Fichiers, FFmpeg, modèles locaux (worker séparé), serveur MCP, liaison ACP, export |

Une règle tient l'ensemble : tout changement du projet passe par une commande de `src/core/commands.ts`. L'interface, la voix et l'agent appellent les mêmes, chaque commande s'annule, et une valeur mal formée est refusée avant d'atteindre le rendu. L'aperçu et l'export partagent le même moteur de rendu.

## Transitions

`src/engine/transitions.ts` contient la bibliothèque : chaque transition porte sa famille, ses réglages et son shader (`A(uv)` sortant, `B(uv)` entrant, `uT` de 0 à 1, plusieurs passes si besoin). L'interface (`src/ui/Transitions.tsx`), l'agent et l'export lisent cette même définition. `tests/engine.mjs` vérifie que chacune part et arrive exactement sur les bons plans, à l'endroit et à l'envers ; `tests/export.mjs` compare chacune à l'aperçu.

## Compositing par nœuds

`src/engine/nodes.ts` décrit les nœuds (entrées, réglages, shaders), et tous les effets et générateurs y servent aussi de nœuds. `src/engine/graph.ts` calcule le graphe d'un plan en couleurs linéaires flottantes : les transformations qui se suivent sont réunies en un seul rééchantillonnage, une étape inutile n'est pas calculée, et une mémoire garde ce qui n'a pas changé pendant un réglage ou d'une image à l'autre. `src/engine/templates.ts` contient les graphes prêts à l'emploi. La page Composition (`src/ui/Graph.tsx`) et la commande `edit_graph` de l'agent modifient le même graphe. `tests/nodes.mjs` compare les nœuds à leurs formules ; `tests/graph.mjs` compose à la souris dans l'application, puis compare le film exporté à l'aperçu.

## Espace 3D

`src/engine/space.ts` porte les calculs de position, de caméra et de projection, sans dépendance. `src/engine/scene3d.ts` dessine la scène avec three.js dans le contexte WebGL du moteur, en couleurs linéaires flottantes : flou de bougé, profondeur de champ et ombres douces viennent de la moyenne de plusieurs poses. `src/engine/trace.ts` transforme un texte ou un logo en volume. `electron/solve.ts` retrouve la caméra d’un plan : points suivis, première paire d’images, ajout des autres, puis ajustement de l’ensemble. `src/engine/solved.ts` règle ensuite le sol, l’origine et l’échelle. `tests/match.mjs` filme un décor dont la caméra est connue, la fait retrouver, y pose une bille et mesure son glissement.

## Étalonnage

Un nœud d'étalonnage est un seul shader (`GRADE` dans `src/engine/shaders.ts`), calculé en flottants : zones d'exposition et balance en lumière linéaire, roues, courbes et maillage de couleur en valeurs vidéo. L'erreur d'aller-retour entre ces deux espaces est retirée à chaque nœud, vingt nœuds neutres rendent donc l'image intacte. `renderer.selection()` calcule la sélection (couleurs prélevées, plages, débruitage, bords) et `grade()` relie les nœuds à la suite, en parallèle, en calque ou hors de la sélection précédente. Les instruments lisent des valeurs flottantes, pas l'image à 8 bits de l'écran. `src/app/lut.ts` sort une table .cube, `src/core/cdl.ts` des valeurs ASC CDL ; tous deux nomment ce que le format ne peut pas porter.

## Agents

ACP pour les agents intégrés (Claude Code, Codex, OpenCode, Gemini CLI, Hermes, Goose, Cursor, Copilot, Qwen Code, Kimi, Vibe, ou toute commande ACP). Tout autre client MCP peut se brancher sur le serveur local ; l'adresse et le jeton sont dans la fenêtre de l'agent.

## Recherche de fichiers

`electron/library.ts` tient l'index (SQLite sur disque, colonnes typées en mémoire) et `electron/library-worker.ts` le fait vivre dans son propre processus : parcours, surveillance, analyse de fond. Le texte se balaie dans un seul tampon (`src/core/search.ts`), les vecteurs d'image et de son en WebAssembly SIMD (`src/core/vectors.ts`, module fabriqué par `node build/dot.mjs`). Rien n'est parcouru avant l'accord de l'utilisateur, et rien ne quitte la machine.

`src/core/ask.ts` lit une demande en français : « plans verticaux de la mer en 4K, plus de 10 secondes, tournés en juillet » donne quatre filtres et une description, montrés au-dessus des résultats. Le sens des paroles est comparé par un modèle multilingue, en plus des mots exacts. Les musiques se cherchent par ambiance, par instrument, par battements par minute ou par force, tempo et force étant mesurés sur le morceau.

## Son à part, plusieurs caméras, livraison

`electron/sync.ts` cale deux enregistrements d'une même scène à l'oreille : enveloppe d'abord, puis corrélation fine, décalage et dérive d'horloge compris, et un score qui préfère se taire. `src/core/post.ts` en tire les scènes à plusieurs caméras, `src/voice/record.ts` les prises de voix. `src/core/conform.ts` relit un montage fait ailleurs ; un rush absent garde sa place.

`electron/dcp.ts` écrit la copie cinéma sans outil extérieur : images JPEG 2000 de FFmpeg, son 24 bits, deux fichiers MXF, listes et empreintes. Le générique (`src/core/credits.ts`) avance d'un nombre entier de pixels par image.

## Compositions animées

Une composition est une page HTML filmée image par image. `electron/comp-page.ts` remplace l'horloge de la page (dates, minuteries, animations CSS, WAAPI, GSAP, anime.js, vidéos), `electron/comp.ts` la fait avancer et écrit un fichier avec transparence, que le reste de l'application monte comme un rush. La page n'a pas accès au réseau. `src/app/comps.ts` refait le rendu quand le code, un réglage ou la charte change. Les projets OpenMotion et HyperFrames s'importent en ZIP, en dossier ou par leur page (`electron/motion.ts`). Un nouveau modèle est un fichier de plus dans `modeles/`, avec sa planche `.webp` de huit images.

## Essais

Les essais vidéo nécessitent FFmpeg dans le PATH. Pour les tests WebGL, installer Chromium avec `npx playwright install chromium --only-shell`. Les comparaisons colorimétriques externes utilisent Python avec NumPy et colour-science. Un affichage graphique est nécessaire pour les tests Electron. La variable `CONTRECHAMP_EXE` permet de viser une application déjà construite.

    npm run check                               # TypeScript
    npm run build                               # interface et processus Electron
    node tests/survey.mjs                       # Bouton Analyse rapide, agent ACP simulé et outils MCP
    node tests/script.mjs                       # Electron + MCP, deux rushes synthétiques, transcription fournie, export H.264
    npm test                                    # commandes, couleurs, invariants de timeline
    node tests/engine.mjs                       # effets et références de couleur
    CONTRECHAMP_GL=systeme node tests/engine.mjs  # idem avec le pilote OpenGL de la machine, en textures 16 bits
    node tests/export.mjs                       # le fichier exporté est-il exactement l’aperçu ?
    node tests/nodes.mjs                        # nœuds de compositing comparés à leurs formules
    node tests/grade.mjs                        # chaque outil d’étalonnage comparé à sa formule
    node tests/looks.mjs                        # étalonner à la souris, relire .cube et CDL ailleurs
    node tests/graph.mjs                        # composer dans l’application, puis exporter
    node tests/search.mjs                       # recherche de fichiers ; CONTRECHAMP_MODELS=<dossier> ajoute le contenu
    CLIP=a.mp4 node tests/orders.mjs            # défaire une commande vocale : phrases simulées après l’oreille, bouton, agent factice
    CONTRECHAMP_MODELS=<dossier avec ears-fr-de, mouth et vad> node tests/voice.mjs  # l'application pilotée par du son dans le micro, rien d'autre
    node tests/scene.mjs <dossier>              # fabrique une scène à trois caméras et une perche
    SCENE=<dossier> node tests/post.mjs [son|cam|prise|pistes|reprise|generique|salle]  # toute la postproduction ; CLAIRMETA=<script> fait contrôler la copie cinéma
    OPENMOTION=<dossier d'un projet> node tests/compositions.mjs  # compositions, charte, versions, archive
    CONTRECHAMP_CLIPS=a.mp4,b.mp4 node tests/agent.mjs [--http]   # chaîne complète avec un agent factice
    CONTRECHAMP_CLIPS=a.mp4 node tests/cloud.mjs                  # modèles en ligne contre un faux serveur

## Licences

Contrechamp : GPL-3.0-or-later, texte complet dans [LICENSE](LICENSE). Une modification redistribuée doit l’être sous la même licence, avec son code source.

Chaque compilation rassemble dans `LICENCES-TIERCES.txt` la licence de tous les paquets réellement embarqués, et s’arrête si l’un d’eux n’est pas libre. Les composants repris hors de npm (FFmpeg, TinyASR, Draco, OpenMotion) et les modèles téléchargés sont décrits dans [build/licences.txt](build/licences.txt). Deux d’entre eux sont gratuits sans être libres, et ne sont donc pas livrés : la voix de synthèse Supertonic 3 (OpenRAIL-M) et le SDK de Claude Code (Anthropic), reçu seulement par ceux qui choisissent cet agent.
