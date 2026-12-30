# Participer à Contrechamp

Contrechamp est un logiciel libre, sous licence GNU GPL version 3 ou ultérieure. En proposant une modification, vous acceptez qu’elle soit publiée sous cette licence. Vous gardez vos droits d’auteur.

## Signaler un défaut

Ouvrez un ticket avec la version (Réglages, À propos), votre système, ce que vous avez fait ou dit, ce qui s’est passé et ce que vous attendiez. Ne joignez ni rush confidentiel, ni clé, ni jeton.

## Proposer une modification

1. `npm ci`, puis `npm start` pour lancer l’application.
2. Tout changement du projet passe par une commande de `src/core`, pour que l’interface, la voix et l’agent partagent la même et qu’elle s’annule. Les autres règles sont dans [AGENTS.md](AGENTS.md).
3. `npm run check` et `npm test` doivent passer. Une fonction nouvelle vient avec son essai.
4. Une dépendance, un modèle, une police ou une image ajoutés doivent être libres et compatibles avec la GPL version 3. La compilation le vérifie pour les paquets npm. Pour le reste, ajoutez l’origine et la licence dans `build/licences.txt`.
5. Ouvrez une demande de fusion qui dit ce qui change pour la personne qui monte.
