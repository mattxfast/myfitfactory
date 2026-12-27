# myFitFactory

myFitFactory (anciennement FitFactory, et avant CFPlanner) est une application web responsive de planification et de suivi de l'entraînement CrossFit. Elle sépare la programmation prévue, les séances réellement effectuées et les records personnels (PR).

## Accès des membres

La migration automatique `v62-member-access` ajoute deux droits indépendants aux comptes existants et futurs, désactivés par défaut. Seul le compte principal défini par `ADMIN_ACCOUNT_EMAIL` possède toujours les deux et peut les modifier dans **Administration → Utilisateurs**. Les étincelles indiquent le droit IA et la couronne le droit Premium. Nommer un administrateur ne donne aucun de ces droits.

- **IA** permet la génération et la lecture de WOD par photo, les commentaires de bilan et les intégrations de coaching IA. Le WOD commun déjà publié reste accessible à tous.
- **Premium** donne accès à l’alimentation, aux rappels repas et au volet nutrition des bilans. L’analyse IA des repas demande les deux droits. Santé conserve en plus la restriction personnelle `ENERGY_OWNER_USER_ID` et sa base séparée.

Le serveur vérifie les droits à chaque requête. Recharger l’application après une modification pour actualiser les menus. Le retrait d’un droit conserve les données.

Dans **Administration → Autres paramétrages**, l’étoile désigne le sport ou le type de WOD par défaut. Utilisez ⇅ pour afficher les flèches de tri. La migration `v63-default-wod-type` conserve le premier type actuel comme défaut. Le tri ultérieur ne change plus cette sélection. La route administrateur `PUT /api/admin/wod-types/default` reçoit l’identifiant `id`.

## Démarrage rapide

Sur l’application, créez un compte, ajoutez un programme et ses WOD, puis enregistrez vos entraînements dans **Séances** et vos records dans **PR**. [Guide d’utilisation](docs/utilisation.md)

Dans **Mon fitness → Forme → Progression**, les courbes montrent les séances et les expositions cardio intenses par semaine sur 3, 6 ou 12 mois (6 mois par défaut). **Bilans** présente le détail d’un mois à la fois.

### Développement et déploiement

Avec Node.js 22.12 ou une version ultérieure compatible, installez les outils du projet et initialisez la D1 locale.

```bash
npm ci
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply myfitfactory --local
npx wrangler dev --local
```

Ouvrez l’adresse locale affichée par Wrangler. Le premier appel API applique les migrations applicatives. Pour tester les routes d’administration, créez un compte local qui correspond à l’adresse dans `.dev.vars`. [Architecture](docs/architecture.md) · [Migrations D1](docs/migrations.md)

## Vérifications

```bash
npm run format:check
npm run lint
npm run vendor:check
npm test
npm run test:coverage
```

Les tests d’intégration utilisent Wrangler et des bases D1 locales temporaires. Le rapport de couverture compte les modules chargés par Node. Les parcours exécutés dans Workerd et dans le navigateur ne produisent pas de mesure de couverture. GitHub Actions publie le rapport dans le journal de l’étape de tests.

Wrangler, Prettier, ESLint et zxing-wasm sont épinglés dans le lockfile avec leurs dépendances transitives. Après une mise à jour de zxing-wasm, exécutez `npm run vendor:sync` et versionnez ensemble le script, le binaire WASM et la notice. SheetJS est utilisé uniquement pour construire et exporter des classeurs. Sa version et son empreinte sont documentées dans le manifeste vérifié par la CI. [Manifeste SheetJS](public/vendor/sheetjs.json)

## Configuration Cloudflare

`wrangler.toml` déclare le Worker `myfitfactory`, son binding D1, les tâches planifiées et les logs Cloudflare. Configurez `ADMIN_ACCOUNT_EMAIL` comme secret du Worker avant de publier ce changement. Utilisez l’adresse du compte administrateur principal actuel pour conserver ses droits et la propriété du référentiel commun d’activités. Le fichier `.dev.vars` est réservé au développement local.

```bash
npx wrangler secret put ADMIN_ACCOUNT_EMAIL
npx wrangler secret list
```

La branche `main` est reliée à Cloudflare Workers Builds. Vérifiez la présence du secret avant tout push et contrôlez les statuts GitHub Actions et Cloudflare après livraison. Pour un déploiement manuel autorisé, utilisez `npx wrangler deploy`. Sur une D1 distante neuve, appliquez d’abord le socle avec `npx wrangler d1 migrations apply myfitfactory --remote`.

### Services facultatifs

Envoi des e-mails « mot de passe oublié » via [Resend](https://resend.com) : vérifier le domaine d’envoi dans Resend, créer une clé autorisée à envoyer des e-mails depuis ce domaine, puis l’ajouter au Worker de production comme secret :

```bash
npx wrangler secret put RESEND_API_KEY
```

Renseigner l’expéditeur dans `wrangler.toml`, sous `[vars]` (`MAIL_FROM = "myFitFactory <adresse@domaine-verifie>"`), puis déployer et vérifier la réception sur une boîte de test. L’adresse de l’application peut rester sur `workers.dev` si le domaine d’envoi est vérifié séparément. Les journaux du Worker indiquent uniquement le type d’échec et, si Resend répond, le statut HTTP. En attendant l’activation, l’administrateur peut générer un lien ponctuel depuis la liste des utilisateurs.

Génération de WOD par IA (facultatif) : créer une clé d'API sur [platform.openai.com](https://platform.openai.com) (crédit prépayé), puis

```bash
npx wrangler secret put OPENAI_API_KEY
```

Pour varier les Metcons, le modèle reçoit jusqu’à dix Metcons communs précédents. Pour un WOD personnel, il reçoit aussi jusqu’à dix combinaisons qu’il a récemment générées pour ce compte, y compris les brouillons générés puis abandonnés.

Le modèle utilisé par défaut est `gpt-5-mini` ; pour en changer, ajouter `OPENAI_MODEL = "…"` dans la section `[vars]` de `wrangler.toml`. `OPENAI_API_URL` ne sert qu'aux tests (faux service local), comme `OFF_API_URL` pour Open Food Facts (aucune clé nécessaire). La même clé sert à l'analyse des repas (onglet Alimentation). Sans clé, la génération et l'analyse sont simplement indisponibles.

## Intégrations IA et API

Dans **Mon compte → Intégrations IA & API**, créez une clé personnelle avec les permissions nécessaires (lecture des programmes, entraînements ou records, création et modification des entraînements, consultation et gestion du planning hebdomadaire, ou gestion de l’historique des records personnels), puis copiez-la pour configurer votre intégration. Voir [la documentation de l’API](docs/api-integrations.md) pour les routes, les quotas, la révocation et la migration D1 automatique.

Le bouton **Nouvelle clé** ouvre le formulaire, avec les permissions de lecture et d’écriture séparées. Chaque clé affiche son statut et propose un détail de ses permissions. Le bouton **Supprimer** retire définitivement une clé déjà révoquée après confirmation.

Une intégration munie de `coaching:read` et `wods:write` peut préparer et enregistrer le contenu prévisionnel d’un WOD de programme ou d’un WOD libre, directement dans les listes existantes. L’assistant produit le contenu et myFitFactory le valide puis l’enregistre après confirmation. Le formulaire de programme inclut des consignes générales de coaching facultatives. La migration D1 V52 ajoute ces consignes, les versions des WOD et les reçus d’écriture, en conservant l’historique. [Guide myFitFactoryIA et exemples](docs/external-wods.md) · [Contrat OpenAPI](docs/external-wods.openapi.json)

## API conservées

Le Worker conserve notamment les routes de statistiques et d'export (`/api/stats` et `/api/export-data`) pour préserver une compatibilité éventuelle avec des consommateurs externes, même si elles ne sont pas utilisées par l'interface actuelle.

La [création conversationnelle de cycles](docs/external-wods.md#créer-un-cycle-depuis-chatgpt)
permet de créer un programme privé et ses modèles après confirmation, avec
ou sans WOD détaillés.

Les assistants externes peuvent modifier un programme privé avec la permission
`programs:edit`. L’API prépare un aperçu signé avant l’enregistrement et
archive les modèles et mouvements retirés pour conserver l’historique.
Consulter [le contrat d’intégration](docs/api-integrations.md#modifier-un-programme-privé).

## Sécurité et limites connues

- Les pages et l’API envoient une CSP, HSTS, une politique de référent et une protection contre l’intégration en iframe. La CSP des pages autorise les scripts locaux et WebAssembly pour la lecture de codes-barres.
- Les écritures avec session et les routes de connexion exigent une origine identique à celle du Worker. Une intégration hors navigateur peut omettre l’en-tête `Origin` si elle s’authentifie par clé Bearer.
- Les mots de passe sont hachés avec PBKDF2-SHA256. Le cookie de session expire au bout de 30 jours et porte les attributs HttpOnly, Secure et SameSite=Lax.
- Les valeurs nutritionnelles estimées par IA sont indicatives. L’application est destinée au suivi personnel.

Le code original est publié sous la mention « Tous droits réservés ». [Licence](LICENSE) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

## Google Health et Fitbit Air (pilote personnel)

Le pilote est désactivé sans configuration. La vérification Google Health est relancée une fois en cas de panne réseau ou de réponse 5xx. Sur 401, le serveur tente un renouvellement. Seule une identité confirmée permet d’enregistrer la connexion. La migration `health-migrations/0001_google_health.sql` crée la table OAuth exclusivement dans la D1 européenne `myfitfactory-health` (binding `HEALTH_DB`). En local, appliquer `npx wrangler d1 migrations apply myfitfactory-health --local`. Seul le compte indiqué par le secret `ENERGY_OWNER_USER_ID` (identifiant exact users.id, indépendant du rôle administrateur) connecté par session peut utiliser les routes sous `/api/google-health/` (GET status et callback, POST connect, diagnostic et disconnect). Les clés API et le coaching n'y ont pas accès.

Dans un projet Google Cloud de test distinct, activer health.googleapis.com. Pour créer ce projet et activer le service depuis Cloud Shell, exécuter `bash scripts/google-health-project.sh IDENTIFIANT_INÉDIT` avec un identifiant disponible. Le script ne lie aucun compte de facturation. Configurer Google Auth Platform avec une audience externe en test, le compte Fitbit comme testeur et les trois permissions en lecture seule sous `https://www.googleapis.com/auth/googlehealth.` (health_metrics_and_measurements.readonly, sleep.readonly et activity_and_fitness.readonly). Créer un client Web avec le retour exact `https://<hôte-test>/api/google-health/callback`. Voir [configuration Google](https://developers.google.com/health/setup).

Utiliser un Worker HTTPS et deux bases D1 de test isolées. Ne jamais associer HEALTH_DB à la base sportive. Avant activation, vérifier l’identité du propriétaire et invalider les anciens liens de réinitialisation et sessions non reconnus. Les autres administrateurs ne peuvent plus générer de lien pour ce compte. Déconnecter Google avant toute suppression ou réattribution du compte, car les suppressions ne se propagent pas entre bases. Définir GH_ORIGIN (origine HTTPS exacte sans barre finale), GH_CLIENT_ID, GH_CLIENT_SECRET et GH_KEY (32 octets aléatoires encodés en base64, par exemple via openssl rand -base64 32) dans les secrets de cet environnement. Ne jamais journaliser les paramètres de retour OAuth, les jetons ou les données. Désactiver les logs de requêtes contenant les URL avant essai. Ne pas réutiliser les secrets de production.

Accès direct via `/#compte`. Le propriétaire peut distinguer un refus, les autorisations manquantes, une erreur de client OAuth, un échec de vérification du compte ou de stockage. En cas d’échec de l’échange OAuth, seuls le statut HTTP et un motif prédéfini peuvent être affichés. Le retour affiche une catégorie locale et ne reprend aucun détail brut de Google. Dans Mon compte, juste avant Déconnexion, ouvrir la rubrique Google Health, connecter le compte puis vérifier les données. Les six lectures sont indépendantes. Une erreur laisse l’indicateur inconnu et conserve les autres résultats. Le test recherche au moins un point par type sur 24 h (deux dates UTC pour les agrégats journaliers). Il ne mesure ni la couverture ni la provenance par appareil. Le diagnostic seul ne stocke aucune mesure. En mode test Google le renouvellement expire généralement après sept jours. Déconnecter pour supprimer le jeton local et demander sa révocation chez Google. En cas d'échec réseau vérifier les autorisations côté Google.

Poids du propriétaire connecté. Mon compte affiche en lecture seule la pesée Google Health la plus récente des 365 derniers jours (25 à 300 kg) et sa date. Elle prime pour la forme et la nutrition. La saisie manuelle reste disponible après déconnexion ou faute de mesure. Le serveur consulte Google à la demande après une heure ou lors de la synchronisation du jour. En cas de panne, il conserve la dernière pesée connue. `GET /api/health?weight=1` est privé. La table `health_weight` est créée automatiquement dans `HEALTH_DB` (health-migrations/0003_weight.sql). Effacer les données Santé vide ce cache. Si Google reste connecté, la prochaine consultation peut le reconstituer.

Import privé Google Health (idée 108). Appliquer health-migrations/0002_energy.sql uniquement sur HEALTH_DB. Le cron traite une demande du propriétaire par tranches de cinq jours en heure de Paris. Les agrégats cardiaques et les pas par quart d’heure, le sommeil et les références quotidiennes sont conservés dans cette base séparée. Aucun import sans demande.

## Santé personnelle

La page Santé affiche uniquement les indicateurs, la courbe et l’historique. Mon compte → Google Health regroupe les réglages, les imports et l’effacement. GET /api/health?settings=1 fournit les préférences et l’état de synchronisation sans les mesures. La saisie du ressenti a été retirée. Le menu Santé reprend le sélecteur de journée d’Alimentation, les bandeaux et les cartes du tableau de bord. Les flèches permettent de parcourir les dates sans changer de période. Le menu Santé du bas est réservé à la session du propriétaire désigné. GET /api/health?day=AAAA-MM-JJ recalcule les 90 derniers jours se terminant à cette date, avec 90 jours supplémentaires pour amorcer le calcul. POST /api/health accepte les actions sync (deux dates incluses, 90 jours maximum), feedback (trois notes de 1 à 5), options (synchronisation horaire et bilan coaching, désactivés au départ) et erase (effacement de l’historique Santé, du ressenti et des options). Les séries ne passent pas par le cache hors connexion. Déconnecter Google supprime le jeton et interrompt les lectures. Effacer séparément les données Santé avant de supprimer le compte.

Le contexte de coaching inclut uniquement sur demande explicite un bilan energy_reserve limité aux scores, facteurs et tendance. Cette autorisation concerne tous les clients habilités à lire ce contexte. Aucune séance n’est modifiée. Voir [le modèle expérimental](docs/energy.md).

Le menu Santé utilise GET /api/health?local=1, limité à la même session propriétaire. Le navigateur rejoue les agrégats en mémoire avec le moteur commun pour limiter le temps CPU du Worker. Une source en panne est indiquée comme non actualisée et ses anciennes valeurs sont préservées. Les requêtes cardiaques sont découpées à la journée.

Les lectures et la révocation Google Health utilisent le mode de redirection manuel compatible avec Workers. Une réponse 3xx est traitée comme un échec sans transmettre le jeton à une autre adresse.

Sommeil Google Health. Le diagnostic et les imports consultent les sessions consolidées via dataPoints:reconcile, puis les données brutes si nécessaire. Une nuit est rangée à sa date de réveil à Paris. Le marquage principal fourni par Google est prioritaire, même pour les nuits de moins de trois heures. Le diagnostic seul ne met pas à jour l’historique.

Dans Santé, « Synchroniser » lance immédiatement une lecture d’hier et d’aujourd’hui (heure de Paris) via POST /api/health avec l’action refresh. Le serveur fixe les dates et protège le travail en cours contre les doublons. La page suit la progression, puis revient à aujourd’hui et recalcule la réserve. Les préférences horaires et de partage restent inchangées.
