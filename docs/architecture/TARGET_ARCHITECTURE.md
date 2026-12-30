# Architecture visée pour la 3.0

Principe : **un modèle propose, le moteur calcule, l'utilisateur décide.** Rien ne s'ajoute à côté du bus de commandes ; tout passe par lui.

```
 demande (texte, voix, geste)
        │
   agent ACP, client MCP ou modèle local ── lit ──▶ contexte court : mémoire du film, fiches, passages
        │ cite des répliques et des plans, jamais des instants
        ▼
   proposition = suite de commandes + intention + raisons        src/app/proposals.ts
        │
        ▼
   simulation sur une copie ──▶ conséquences ──▶ vérifications   src/core/impact.ts, verify.ts
        │
   accepter · en partie · refuser · modifier                     espace Décisions
        │ si le projet a changé : tout est recalculé
        ▼
   application en une étape de l'historique ──▶ relecture ──▶ mémoire des décisions
```

## Responsabilités demandées, et où elles vivent

| Responsabilité | Module | Choix |
| --- | --- | --- |
| Agent Runtime, Model Providers | `electron/agents.ts`, `electron/local-agent.ts` | ACP et MCP conservés ; un agent intégré parle aux serveurs compatibles OpenAI (Ollama, LM Studio, llama.cpp) |
| Tool Registry | `src/agent/tools.ts`, `toolbox.ts` | Un seul registre ; panoplie courte et recherche d'outils |
| Transaction Manager | `src/app/proposals.ts` | Une proposition est une donnée du projet, appliquée par `commit()` |
| Verification Engine | `src/core/verify.ts` | Trois niveaux séparés : mesuré, éditorial, à apprécier |
| Project Memory | `src/core/film.ts` | Dans le fichier du projet, donc sauvegardée, exportée et versionnée avec lui |
| Knowledge Graph | `src/core/knowledge.ts` | Calculé à partir du projet ; seules les affirmations sont stockées |
| Context Manager | `src/agent/session.ts` | Mémoire de travail et fiches utiles, avec une borne de taille |
| Task Planner | `src/app/missions.ts` | Étapes enregistrées dans le projet, reprises après fermeture |
| Job Scheduler, Event Bus | existants (`job()`, abonnements zustand) | Rien de nouveau |
| Permission Manager | existant (`askSpend`, demandes ACP) | L'accord reste humain ; mode local strict en plus |
| Cost Manager | `src/app/usage.ts` | Relevés de l'agent et appels payants, plafond réglable |

## Décisions de structure

1. **La mémoire est dans le projet, pas dans une base à part.** Un film déménage en un fichier. L'index des médias du disque reste dans SQLite, où il est déjà.
2. **Le graphe n'est pas une copie.** Scènes, plans, prises et livrables se déduisent des timelines : une copie se désynchroniserait. On n'enregistre que ce qui ne se déduit pas : personnages, scènes nommées, liens affirmés, corrections.
3. **Les préférences personnelles sont hors du projet**, dans les réglages, désactivées tant que l'utilisateur n'a pas accepté.
4. **Aucun score artistique global.** Les critères restent séparés, avec leur origine : mesuré, cité, ou avis d'un modèle.
