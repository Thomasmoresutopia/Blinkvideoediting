# Décisions

Chaque décision dit ce qui a été choisi, pourquoi, et ce qui a été écarté.

| N° | Décision | Pourquoi | Écarté |
| --- | --- | --- | --- |
| 1 | Garder le moteur, le format de projet et `commit()` comme unique chemin d'écriture | 2.1 annule, enregistre et rejoue déjà tout par là : une proposition ou une variante en hérite gratuitement | Une réécriture, un second historique pour l'agent |
| 2 | Une proposition est une liste de commandes rejouées sur une copie | Les conséquences sont calculées, pas racontées. Une proposition périmée est recalculée avant d'être appliquée | Un résumé écrit par le modèle |
| 3 | Un conducteur décrit le récit ; le montage en est une conséquence | On relit et on corrige des phrases, pas des plans. Une variante ne recopie aucun rush | Dupliquer la timeline à chaque version |
| 4 | Une réplique est retrouvée par ses mots exacts dans la transcription | Le modèle ne donne aucun timecode de parole ; des mots introuvables sont une erreur visible | Laisser le modèle écrire les secondes |
| 5 | Le graphe de connaissances est déduit du projet, jamais enregistré | Il ne peut pas contredire le montage | Une base de graphe à part |
| 6 | Trois origines en mémoire : dit, mesuré, supposé | Une supposition ne remplace jamais une parole de l'utilisateur | Une mémoire en texte libre |
| 7 | Une préférence durable demande un accord sur une carte | L'agent ne peut pas s'accorder un droit | Accord déduit d'une phrase |
| 8 | Panoplie courte pour les petits modèles : 28 outils et deux portes vers les autres | Environ 9 800 jetons au lieu de 36 800 | Retirer des outils |
| 9 | Un seul agent, plusieurs contextes de travail | Deux agents sur la même timeline s'écrasent. Un métier est un guide et une panoplie, pas un programme de plus | Une équipe d'agents en parallèle |
| 10 | Le contrôle du montage ne dépend pas du modèle qui a monté | Les règles sont du code ; seul le niveau perceptif lit les images | Demander au monteur de se noter |
| 11 | Le fichier livré est relu et comparé à la timeline | Un export peut réussir et montrer autre chose | Se fier au code de sortie de FFmpeg |
| 12 | Un objet posé dans un plan annonce ce qu'il suppose | Taille, échelle, direction de la lumière ne se lisent pas toujours dans l'image | Une valeur choisie en silence |
| 13 | L'ancrage d'un objet se mesure sur les pixels, sans la caméra calculée | Une caméra fausse se croit juste | Se fier à l'écart moyen du calcul |
| 14 | La finesse de l'image baisse pendant la lecture, jamais à l'arrêt | On juge une image à l'arrêt | Sauter des images sans le dire |
| 15 | Les temps d'une musique se calculent sur la machine, par une mesure, sans modèle | Le résultat est le même à chaque fois, se vérifie sur un morceau connu et suit un changement d'allure | Un modèle en ligne, ou une cadence fixe pour tout le morceau |
| 16 | Annuler un calcul arrête le processus, pas seulement l'attente | Un calcul abandonné occupait encore la machine plusieurs minutes | Ignorer le résultat à son arrivée |
| 17 | Un métier est un guide chargé à la demande (`take_role`) | L'agent garde une seule conversation et une seule timeline, avec la bonne méthode | Treize agents séparés |
| 18 | Un modèle reçu se lit toujours sur le disque, même si la bibliothèque interroge le réseau | La transcription échouait hors ligne avec un modèle complet | Exiger une connexion au démarrage |
| 19 | Une copie de secours part deux secondes après un geste, et s'espace d'elle-même si le projet est très gros | Huit secondes de travail pouvaient se perdre | Une copie à chaque geste |
| 20 | Le banc de scénarios garde ses échecs et dit ce qu'il ne mesure pas | Une réussite d'outil n'est pas un jugement de goût | Une note globale |
| 21 | Un effet jamais affiché se prépare sans arrêter la fenêtre ; l'image précédente reste jusqu'à ce qu'il soit prêt | Sur certaines cartes, fabriquer un programme prend une seconde, pendant laquelle ni la souris, ni l'agent, ni la voix n'avaient de réponse | Attendre la carte graphique, ou préparer tous les effets au démarrage |
| 22 | Entre deux prises au même texte, des mesures choisissent et disent pourquoi ; l'interprétation reste à l'écoute de l'utilisateur | Un choix muet ou variable d'une fois à l'autre ne se discute pas | Une note globale, ou l'ordre des fichiers |
| 23 | « Annule » défait le dernier changement qui dure ; « annule la dernière commande » et le bouton défont l'ordre lui-même, écran compris | On coupe, on regarde, puis on dit « annule » : c'est la coupe qu'on regrette, pas la lecture | Une seule formule pour les deux, ou une étape d'historique par changement de page |
| 24 | Le rééclairage calcule une lumière sur le relief du plan ; il ne régénère pas l'image | Un visage, un texte ou une matière ne peut pas changer, et régler une lampe ne relance aucun calcul long | Un modèle génératif de rééclairage, plus réaliste sur une ombre absente, mais infidèle et trop lourd ici |
| 25 | Une vidéo d'IA ne remplace jamais le plan : elle passe par un recalage, une mesure, puis seulement sa zone | Tous les services redessinent l'image entière ; un plan monté doit raccorder avec ses voisins | Poser leur vidéo telle quelle |
| 26 | Un essai d'IA n'est gardé que s'il est mesuré meilleur que le précédent | Principe de SceneAnything (arXiv 2611.25340) : une révision est acceptée si elle passe les contrôles et gagne la comparaison | Garder toujours le dernier essai |
| 27 | L'agent n'ajoute un serveur ComfyUI que sur cet ordinateur | Un serveur distant recevrait des images du film : c'est un consentement, il reste à l'utilisateur | Une adresse libre pour l'agent |
| 28 | Un décor fait par IA ne remplace que le décor : le sujet détouré garde ses pixels et n'en reçoit que la lumière | Un visage redessiné change le jeu d'un acteur ; le spectateur le voit avant le décor | Garder la vidéo entière du modèle |
| 29 | Chez Higgsfield, un devis supérieur au plafond accepté annule le lancement, et une réponse perdue n'est jamais relancée | Un crédit dépensé deux fois ne se rattrape pas | Réessayer tout seul |
