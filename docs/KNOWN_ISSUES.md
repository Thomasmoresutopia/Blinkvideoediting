# Limites connues

- **Windows et macOS** : le paquet Windows est construit ici, sur Linux, et n'y a pas été lancé. Aucun paquet macOS.
- **Carte graphique** : toutes les mesures sont faites sans carte graphique, avec un rendu logiciel. La lecture en temps réel sur une vraie carte reste à mesurer.
- **Voix** : l'empreinte des voix et la transcription ont été essayées sur des voix de synthèse propres. Un son de tournage chargé donnera davantage d'erreurs. Une voix reconnue reste à confirmer dans « Personnes ».
- **Contenu des images** : la recherche compare une phrase et des images. Elle classe, elle ne certifie pas. Les résultats disent « parmi les images les plus proches ».
- **Réactions** : un visage qui écoute est repéré par sa présence sans parole. Aucune émotion n'est affirmée.
- **Lumière d'un plan** : quantité et teinte sont mesurées, la direction est supposée. L'agent doit la regarder et la donner.
- **Profondeur** : la carte vient d'un modèle à une image. Sur un décor abstrait ou très texturé elle peut contredire la caméra : elle est alors refusée, et il faut détourer ce qui passe devant.
- **Caméra sur pied** : sans déplacement, aucune distance ne se déduit. Le sol et l'échelle sont supposés.
- **Panoplie** : avec un agent complet, les descriptions d'outils pèsent encore environ 38 000 jetons. Le mode économique les ramène à moins de 10 000.
- **Coût** : le prix d'un agent extérieur n'est connu que s'il l'annonce. Contrechamp affiche alors les jetons, sinon rien.
- **Blender** : l'échange se fait par fichiers (glTF, FBX, USD). Il n'y a pas de liaison en direct.
