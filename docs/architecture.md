# Repères d’architecture

[Développement local](../README.md#développement-et-déploiement) · [Contrats API](api-integrations.md) · [Changelog](../CHANGELOG.md) · [Roadmap](../ROADMAP.md)

## Application Web et données

- Le frontend est statique dans `public/`. `index.html` charge les scripts dans l’ordre et `boot.js` démarre l’app. `sessions.js` rend d’abord la semaine, puis charge les données secondaires. `offline.js` associe le cache de lecture et les écritures en attente au compte. Le service worker met en cache les assets, tandis que le mode hors ligne gère les données de l’API. Incrémenter la version du cache lors d’une livraison des assets.
- Le point d’entrée `src/worker.js` applique les contrôles HTTP de `src/http.js` et distribue les routes. `src/auth.js` gère les routes d’authentification, les mots de passe et les sessions. D1 applique le socle dans `migrations/`, puis les migrations versionnées de `src/schema.js`. [Ordre des migrations D1](migrations.md) L’intensité cardiovasculaire et les résultats détaillés restent facultatifs pour les séances historiques. Les mutations composées et leurs préconditions se valident ensemble dans D1.
- Le **prévisionnel** et le **réalisé** sont distincts. Le modèle d’un WOD porte son descriptif. Le contenu d’une semaine réunit les cinq types de blocs déclarés dans `public/js/wod-structure.js`. Les résultats d’une séance alimentent l’historique, le Focus mouvement et les statistiques. Une séance peut suggérer un PR. Sa création exige une confirmation de l’athlète.
- Pour un programme personnel, une séance réalisée verrouille le modèle et le contenu du WOD de la semaine correspondante. Les autres semaines peuvent encore évoluer. Le verrou est vérifié lors de l’écriture manuelle ou de la régénération, y compris via API. Les règles des programmes de coach et des WOD de box sont propres à leurs flux.
- L’intensité cardiovasculaire est saisie sur le réalisé. Les niveaux 3 et 4 comptent chacun pour une exposition par séance. La cible de programme utilise un seul champ dans l’interface et les clients existants conservent les deux champs de l’API. Le bilan alimentation agrège les repas existants par jour de saisie et garde les jours manquants distincts des apports à zéro. Le commentaire de coach reste fondé sur les données sportives.

## Génération des WOD

Les trois générateurs internes partagent la consigne du Metcon dans `src/ai.js`. Le catalogue fournit les noms des mouvements reconnus et leurs identifiants pour le suivi. Les exercices hors catalogue figurent dans le texte du WOD.

## Intégrations

L’assistant externe génère le contenu dans sa conversation. L’API myFitFactory prépare puis valide et stocke le WOD dans la même programmation que l’IA intégrée. Les écritures externes s’appuient sur les permissions, la confirmation, l’idempotence et une précondition de version. Les règles et les contrats sont dans [external-wods.md](external-wods.md) et [l’OpenAPI](external-wods.openapi.json).

Le dépôt [myFitFactoryIA Business](https://github.com/mattxfast/myfitfactoryia-business) est séparé. Le socle versionné simule les lectures via des données de test. L’état du raccordement à l’API de production et de la recette OAuth est suivi au [point 102 de la roadmap](../ROADMAP.md#intégrations).
