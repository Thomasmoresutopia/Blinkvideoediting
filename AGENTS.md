# Contrechamp

Toute nouvelle fonctionnalité destinée à l’utilisateur doit être utilisable par l’agent IA dès sa livraison, depuis une demande écrite ou vocale.

- Exposer l’action et ses paramètres par un outil MCP enregistré dans src/agent/tools.ts ou dans un module chargé par celui-ci. Étendre un outil existant si son rôle convient. Partager la logique métier avec l’interface.
- Renvoyer les résultats, les limites, la progression et les erreurs nécessaires à l’agent pour poursuivre la tâche. Respecter l’annulation et les autorisations de l’utilisateur. Les secrets et les décisions de consentement restent sous contrôle humain.
- Expliquer dans electron/guide.ts quand appeler l’outil et comment interpréter sa réponse. Ajouter son libellé dans src/agent/session.ts.
- Avant livraison, tester le parcours réel via le dialogue ACP ou un client MCP, avec au moins une demande représentative. Vérifier les refus et les prérequis manquants si pertinents. Simuler les fournisseurs externes dans les tests automatisés.
- Vérifier la parité entre les actions de l’interface et celles de l’agent lors de la revue de chaque modification.
