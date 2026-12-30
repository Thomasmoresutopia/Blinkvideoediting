# Limites connues

- **Windows et macOS** : le paquet Windows est construit ici, sur Linux, et n'y a pas été lancé. Aucun paquet macOS.
- **Carte graphique** : toutes les mesures sont faites sans carte graphique, avec un rendu logiciel. La lecture en temps réel sur une vraie carte reste à mesurer.
- **Long film sans carte graphique** : juste après la pose de six cents plans, la fenêtre peut attendre deux à trois secondes, le temps que le rendu logiciel finisse.
- **Voix** : l'empreinte des voix et la transcription ont été essayées sur des voix de synthèse propres. Un son de tournage chargé donnera davantage d'erreurs. Une voix reconnue reste à confirmer dans « Personnes ».
- **Contenu des images** : la recherche compare une phrase et des images. Elle classe, elle ne certifie pas. Les résultats disent « parmi les images les plus proches ».
- **Réactions** : un visage qui écoute est repéré par sa présence sans parole. Aucune émotion n'est affirmée.
- **Lumière d'un plan** : quantité et teinte sont mesurées, la direction est supposée. L'agent doit la regarder et la donner.
- **Profondeur** : la carte vient d'un modèle à une image. Sur un décor abstrait ou très texturé elle peut contredire la caméra : elle est alors refusée, et il faut détourer ce qui passe devant.
- **Caméra sur pied** : sans déplacement, aucune distance ne se déduit. Le sol et l'échelle sont supposés.
- **Panoplie** : avec un agent complet, les descriptions d'outils pèsent environ 48 000 jetons. Le mode économique les ramène à moins de 10 000.
- **Coût** : le prix d'un agent extérieur n'est connu que s'il l'annonce. Contrechamp affiche alors les jetons, sinon rien.
- **Blender** : l'échange se fait par fichiers (glTF, FBX, USD). Il n'y a pas de liaison en direct.
- **Mode local strict** : il refuse les agents et modèles en ligne, les imports par adresse et la lecture d'un site. Il laisse passer une seule chose : le téléchargement des modèles d'IA locaux depuis huggingface.co, qui n'emporte rien de votre projet. Une fois reçus, ils servent sans réseau.
- **Rendu 3D sans carte graphique** : la lecture se contente d'une prise simple, sans flou ni ombre douce ; l'image complète revient à l'arrêt. L'export reste lent : deux secondes de plan avec un objet posé demandent plusieurs minutes d'export. Baissez « Poses superposées » du nœud Rendu 3D pendant le travail.
- **Rythme** : les temps sont trouvés sur une musique où ils s'entendent. Sur une nappe sans attaque, le résultat est annoncé « peu sûr ».
- **Banc d'essai** : les vingt scénarios sont conduits par un programme, pas par un modèle de langage. Ils prouvent que les outils tiennent la demande, pas qu'un agent donné fera les bons choix. Le protocole d'évaluation humaine à l'aveugle est écrit ([EVALUATION.md](EVALUATION.md)) et n'a pas encore été mené.
- **Langue d'un rush** : elle est reconnue sur les premiers passages parlés, puis revérifiée environ toutes les cinq minutes. Deux langues qui alternent phrase à phrase restent mal transcrites. Une transcription faite avant la 3.0 sans langue précisée peut contenir des phrases traduites en anglais : redemandez-la.
- **Homophones** : la transcription confond parfois « mer » et « mère ». La recherche le tolère, le conducteur recopie ce qui a été entendu. Corrigez le texte avant d'incruster des sous-titres.
