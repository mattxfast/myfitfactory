# Feuille de route — idées et évolutions

Liste partagée par tous les agents et par Matt. Chaque idée a un **numéro définitif** (on ne renumérote jamais) : on peut
dire « fais l'idée 7 ».

- Idée faite : cocher la case (`[x]`) et ajouter la date et le commit en fin de ligne ; on peut la déplacer dans
  « Fait » plus tard.
- Idée abandonnée : la barrer (`~~…~~`) en disant pourquoi, sans la supprimer (le numéro reste pris).
- Nouvelle idée : l'ajouter dans la bonne rubrique avec le **numéro suivant le plus grand existant**.
- *En italique* : la décision de Matt quand il y en a une.

Prochain numéro libre : **110**

- [x] **108.** Santé personnelle et réserve d’énergie expérimentale (15/12/2026, import a56a6c6 et menu Santé 1675284).
- [ ] **109.** Exporter les nouvelles séances du compte propriétaire vers Google Health. Implémentation testée avec un service simulé, activation OAuth et recette Google Health à confirmer.

## Fiabilité et exploitation

- [ ] **1.** Sauvegardes automatiques de la base D1 (copie hebdomadaire dans R2, en plus du Time Travel de 30 jours). *Reporté à plus tard.*
- [x] **2.** Supprimer l'ancien Worker `fitfactory` (page « déménagé ») et l'ancienne base D1 `fitfactory`. *Après validation de Matt.* — fait le 19/11/2026
- [ ] **3.** Finaliser l’envoi des e-mails de réinitialisation en production. Resend retenu. Lien de secours retiré des logs le 03/12/2026 (commit « Sécuriser l’envoi des liens de réinitialisation via Resend »). Reste à configurer la clé et un expéditeur sur un domaine vérifié, puis à confirmer la réception en production.

## Déploiement

- [ ] **4.** Branche `dev` déployée sur une adresse de test, pour valider avant la production. *Prévu plus tard.*
- [x] **5.** Contrôle automatique sur GitHub (GitHub Action : `node --check`, Prettier, tests) à chaque push. — fait le 19/11/2026 (`.github/workflows/verifications.yml`). ESLint, vérification des bibliothèques embarquées et rapport de couverture Node ajoutés le 09/12/2026 (commit « Épingler les outils et renforcer les vérifications CI »).
- [ ] **6.** Nom de domaine propre (par exemple `myfitfactory.fr`) au lieu de `workers.dev`.

## Code

- [x] **7.** Finir le nettoyage du CSS : supprimer les `!important` restants de `style.css` (52 au 19/11/2026, 374 au départ). — fait le 19/11/2026 : 50 retirés sans aucun changement de rendu (styles calculés comparés sur 116 états × 4 thèmes, mobile et grand écran) ; restent les 2 du réglage « réduire les animations », où ils sont l'usage normal
- [x] **8.** Tests : éviter les collisions de ports entre fichiers de test (port choisi au hasard dans 8790–8889) et les serveurs `wrangler dev` restés ouverts, qui font échouer des tests sans raison. — fait le 19/11/2026 (`ff06c92`, `03c6a78`)
- [x] **91.** Optimiser l’ouverture de l’app. Mesurer sur mobile le délai avant de pouvoir ouvrir un WOD, au démarrage et au retour dans l’app. Afficher la semaine de Séances en priorité, réutiliser les données en cache et charger les autres données selon les besoins de l’écran. — fait le 01/12/2026, scénario vérifié sous Chromium avec un écran iPhone 13 simulé (`daeaadf`).

## Fonctionnalités

- [x] **106.** Dans Alimentation, comparer les apports du jour à la dépense estimée à partir du profil et des séances réalisées. — fait le 08/12/2026, commit « Estimer le bilan énergétique dans Alimentation ».
- [x] **107.** Distinguer les bilans mensuels des courbes de progression sur 3, 6 ou 12 mois. — fait le 09/12/2026, commit « Distinguer les courbes de progression des bilans mensuels ».

- [x] **99.** Intégrer les repas au bilan mensuel : suivi des saisies, apports moyens et répartition hebdomadaire. — fait le 02/12/2026 (`68d145a`).
- [ ] **100.** Rapprocher alimentation et entraînement dans le bilan. Comparer les jours avec et sans séance enregistrée, en affichant la couverture de saisie par groupe. Pour les performances, comparer des répétitions du même WOD et de la même catégorie, avec le nombre d’observations et la période d’apports retenue.
- [ ] **101.** Calculer le pilier Conditionnement à partir des benchmarks personnels et de scores de référence publiés pour le même protocole. Masquer les piliers sans données dans le radar et le détail. Vérifier les sources et les variantes comparables avant de remplacer le calcul actuel.
- [x] **95.** Préremplir les aliments d’un repas à partir d’une description libre analysée par l’IA. — fait le 02/12/2026 (`978ead9`)
- [x] **96.** Ajouter un rappel repas configurable, indépendant du rappel WOD, à 21 h par défaut si aucun repas n’a été enregistré aujourd’hui. — fait le 02/12/2026 (`fea3a5e`)
- [x] **97.** Harmoniser la fenêtre de saisie d’un repas avec les formulaires en blocs et regrouper les trois modes d’ajout. — fait le 02/12/2026 (`7b1373e`)
- [x] **98.** Séparer l’identification des aliments d’un repas et le calcul des indicateurs nutritionnels après relecture de la liste. — fait le 02/12/2026 (`227bc1f`)
- [x] **9.** Graphiques de progression : séances par semaine, répartition par WOD et par mouvement, régularité. Page PR, rubrique Progression (depuis la semaine de la première séance enregistrée). — fait le 21/11/2026 (`8ec7539`)
- [x] **10.** Score des WOD de la programmation (temps, tours, charge) avec historique personnel par WOD. — fait le 22/11/2026 (`920628b`)
- [x] **14.** WOD du jour : WOD de référence tirés au hasard (Fran, Cindy, Murph…), sans IA, gratuits et hors ligne. Résultats suivis dans la page PR (rubrique Benchmarks). — fait le 21/11/2026 (`1127792`)
- [ ] **15.** Coach virtuel : case à cocher à la création d'un programme, avec le nombre de WOD par semaine. La première semaine est générée tout de suite, puis chaque semaine suivante automatiquement à l'ouverture de l'app (dès le dimanche), en s'appuyant sur les séances réellement faites et les PR ; bouton pour tout générer d'un coup si on préfère. Semaine équilibrée (force, gym, haltéro, engine), avec l'idée 16. *Remplace le mode « Mon coach » ; Matt : option retenue le 22/11/2026.*
- [x] **16.** WOD personnel généré par IA : privilégier les mouvements peu cochés dans les séances des 14 derniers jours, selon le matériel, le niveau et les contraintes. — fait le 30/11/2026 (`7e1147a`)
- [ ] **104.** Limiter les répétitions de Metcons générés. Transmettre les mouvements des derniers WOD communs et des derniers brouillons personnels de l’utilisateur, puis comparer les combinaisons proposées avec le modèle réel. Historique des mouvements intégré et vérifié en local le 03/12/2026 (commit « Varier les Metcons à partir des WOD récents »). Comparaison avec le modèle réel à faire.
- [x] **105.** Créer un WOD à partir d’une photo du tableau. Prendre une photo ou en choisir une, puis utiliser l’IA pour transcrire le contenu et préremplir les blocs du formulaire WOD. L’utilisateur peut relire et corriger le résultat avant de l’enregistrer dans l’application. — fait le 02/12/2026 (commit « Importer un WOD depuis une photo du tableau »)
- [ ] **18.** Affichage dynamique sur un écran dans la box (WOD du jour, scores, anniversaires, mot du jour, événements) : voir le détail plus bas.
- [x] **31.** Score de fitness de l'athlète (0–100) : régularité, force (PR rapportés au poids de corps), gym, engine, polyvalence, progression ; radar par pilier et score global, calculé à partir des données déjà saisies (profil à compléter : poids, sexe, année de naissance, facultatifs). — fait le 20/11/2026 (page PR)
- [x] **32.** PR Engine en « temps sur une distance » ou « distance dans un temps » (allure au km / au 500 m, historique, courbe) et pilier Engine du score de forme. — fait le 20/11/2026
- [ ] **33.** Widget iOS (écran d'accueil / écran verrouillé) : WOD du jour, prochaine séance, séances de la semaine. Demande une vraie app iPhone (Swift, WidgetKit) en plus de l'app web, un compte Apple Developer (99 €/an) et une connexion par jeton pour l'app native. *À décider par Matt.*
- [ ] **34.** Application Apple Watch : chrono de WOD au poignet (rounds, EMOM, Tabata) avec vibrations, WOD du jour affiché, séance enregistrée à la fin. Même prérequis que l'idée 33 (app native, compte Apple Developer) ; à faire avec ou après le widget. *À décider par Matt.*
- [ ] **38.** Widget iOS « léger », sans app native : l'app gratuite Scriptable affiche un widget (écran d'accueil ou verrouillé) à partir d'un petit script JavaScript fourni par myFitFactory, qui lit une route en lecture seule (WOD du jour, WOD de la semaine, séances faites) protégée par un jeton personnel révocable, généré dans « Mon compte ». Pas de compte Apple Developer ; mise à jour du widget toutes les 15 min à quelques heures selon iOS. Alternative à l'idée 33. *À décider par Matt.*
- [x] **39.** Bilan mensuel : récapitulatif du mois écoulé (séances, régularité, répartition, mouvements, PR, scores, score de forme), consultable dans l'app et annoncé par notification le 1er du mois ; commentaire de coach par IA en option. Bandeau dans Séances (7 premiers jours), notification le 1er, rubrique Bilans mensuels de la page PR. — fait le 21/11/2026 (`bb04b75`)
- [x] **41.** Alimentation : scanner un produit (code-barres, caméra ou saisie) pour reprendre les valeurs de l'étiquette depuis Open Food Facts, en grammes ou en portions, sans IA ; Nutri-Score et NOVA dans le détail du repas, part des calories ultra-transformées (NOVA 4) dans le bilan du jour. Pas de liste de produits récents (choix de Matt). — fait le 21/11/2026 (`a8f6614`, `415f465`)
- [x] **40.** Onglet « Mon fitness » (à la place de « PR ») : sous-onglets Forme (score de forme, progression), Records (PR, benchmarks), Bilans (bilans mensuels). — fait le 21/11/2026 (`07249eb`)
- [x] **35.** Interface simplifiée par défaut pour les nouveaux comptes, au choix dans Mon compte → Apparence : page Séances réduite à l'historique puis aux mouvements travaillés (sans rubriques WOD de la programmation, de la box ni WOD du jour), onglet Programmes masqué ; le formulaire de séance propose toujours tous les WOD. — fait le 21/11/2026
- [x] **36.** Programmes : champ du WOD renommé « Thématique / Structure », repris dans la consigne particulière de la génération par IA (un WOD ou tout le programme). — fait le 21/11/2026 (`f440f06`)
- [x] **37.** Programmes : mouvements à travailler propres à chaque WOD, repris par la génération IA et cochés par défaut dans la séance. — fait le 21/11/2026 (`247cc58`)
- [x] **36.** Taguer des partenaires sur une séance : invitation (pastille rouge sur l'onglet Séances, rubrique « Séances partagées »), acceptation qui copie la séance dans son historique (copie indépendante) ou refus. — fait le 21/11/2026
- [x] **37.** Notification push quand on est tagué sur une séance (en plus de la pastille rouge), pour les comptes qui ont activé les notifications. — fait le 21/11/2026
- [x] **41.** Page Séances : plus de rubrique « WOD du jour » séparée (doublon de la séance « Autres », écran alourdi). Les WOD du jour (IA ou WOD de référence) s'affichent « en plus » en fin de rubrique « WOD de la programmation », rattachés à aucun programme et hors de son compteur (« +N ») ; boutons 🎲 et ✨ dans le titre de cette rubrique. — fait le 22/11/2026
- [x] **42.** Page Séances : rubrique « WOD de la programmation » renommée « WOD Perso » (WOD du programme puis WOD générés ; compteur limité au programme, « 2/3 »), même nom pour l'étiquette de l'historique, le groupe du formulaire de séance et la répartition de la progression ; petits boutons ✨ (IA) et 🎲 (WOD de référence) à gauche de la carte « Nombre de séances », l'un sous l'autre, dans les deux interfaces ; WOD générés marqués « Hors prog » ; en interface simplifiée, pas de rubrique « WOD Perso » (le WOD généré est proposé dans le formulaire de séance). — fait le 22/11/2026
- [x] **54.** WOD commun du jour : une tâche planifiée génère chaque jour un seul WOD par IA, le même pour tous les inscrits (avec une version adaptée pour peu de matériel ou les débutants). Il est proposé par une notification et sur la page Séances ; « Je le fais » l'ajoute aux WOD Perso. Classement entre les participants, comme pour les WOD de box. Une seule génération par jour pour toute l'application. — fait le 22/11/2026 (notification à 6 h à tous les abonnés, coupable dans Rappels ; classement en prénom et initiale ; dans les deux interfaces)
- [x] **55.** Programmes de coach : un coach écrit un programme, puis tague des utilisateurs. Chacun reçoit une invitation (pastille rouge sur l'onglet Programmes, comme pour les séances partagées) et doit l'accepter pour que le programme s'applique à lui, comme s'il l'avait choisi parmi les programmes publics à suivre (programme suivi, non modifiable par l'utilisateur). Le programme peut avoir des dates ou non : sans dates, l'utilisateur choisit sa date de début en acceptant. Refus possible. *Décisions de Matt (22/11/2026) :* rôle **coach** nouveau, sur demande de l'utilisateur validée par l'administrateur ; on peut taguer n'importe quel inscrit ; avant de taguer et publier, tous les WOD de toute la période doivent être écrits (ou générés par l'IA), comme pour un programme perso ; en acceptant, le programme du coach remplace le programme suivi sur la même période. Dates facultatives mais nombre de semaines obligatoire (la règle « tous les WOD écrits » porte sur ces semaines). Les modifications du coach après publication sont visibles tout de suite par ceux qui suivent le programme, pour les semaines à venir (les semaines passées ne changent pas). — fait le 22/11/2026 (`5360171`)
- [x] **56.** Suivi des tokens OpenAI, visible par l'administrateur uniquement : enregistrer pour chaque appel à l'IA les tokens envoyés, produits et de réflexion (renvoyés par l'API), puis afficher dans l'espace admin le total du jour et du mois, le coût estimé et la répartition par fonctionnalité (WOD, WOD du jour, WOD commun, repas, bilan mensuel). Réalisé avec une table dédiée `ai_usage` (migration v41) plutôt que dans `ai_generations` et `meal_analyses`, pour compter aussi le WOD commun, le bilan mensuel et les appels en échec. — fait le 22/11/2026
- [x] **57.** « Choisir un WOD » ouvre directement le WOD du jour pour les abonnés depuis une carte aux couleurs du thème, aux côtés de l’IA, du WOD de référence et de la saisie manuelle. « Enregistrer le WOD » l’ajoute à la liste personnelle. — fait le 23/11/2026
- [x] **58.** Ajouter « Core » et « Fonctionnel » au catalogue des mouvements et aux records, avec une catégorie indépendante de la mesure du PR et une seule option « Charge (kg) » pour toutes les catégories. — fait le 24/11/2026
- [x] **59.** Ajouter la mesure « Nombre de répétitions / Temps » pour les records et renommer la mesure simple « Nombre de répétitions ». — fait le 24/11/2026

- [x] **60.** Intégrations IA et API : clés API personnelles révocables avec permissions de lecture par catégorie. — fait le 24/11/2026 ([documentation](docs/api-integrations.md))
- [x] **61.** Intégrations IA et API V3.0 : enregistrer des entraînements avec une clé personnelle. — fait le 24/11/2026 (`82a2b82`, [PR #107](https://github.com/mattxfast/myfitfactory/pull/107))
- [x] **62.** Intégrations IA et API V3.1 : modifier ses propres séances avec une clé personnelle et une précondition de version. — fait le 24/11/2026 (`88dcb1d`, [PR #108](https://github.com/mattxfast/myfitfactory/pull/108))
- [x] **63.** Intégrations IA et API V3.2 : consulter et modifier son planning hebdomadaire avec une clé personnelle. — fait le 25/11/2026 (`c593998`, [PR #109](https://github.com/mattxfast/myfitfactory/pull/109))
- [x] **64.** Intégrations IA et API V3.3 : gérer son historique de records personnels avec une clé personnelle. — fait le 25/11/2026 (`125d9a8`, [PR #110](https://github.com/mattxfast/myfitfactory/pull/110))
- [x] **65.** Afficher une pastille rouge sur l’onglet Membres de l’espace gestionnaire tant qu’une demande d’adhésion attend une réponse. — fait le 25/11/2026
- [x] **66.** Suivre l’intensité cardiovasculaire des séances, fixer une cible d’expositions intenses par programme et afficher les statistiques. Le compteur « Cardio intense » figure dans « Détail », avec une bordure verte de chaque côté dès la première exposition. — fait le 26/11/2026
- [x] **67.** Ouvrir le contexte sportif et l’enregistrement de WOD prévus depuis un assistant externe, avec aperçu et contrôle de version. — fait le 26/11/2026 ([contrat et intégration](docs/external-wods.md))
- [x] **68.** Permettre au propriétaire de supprimer une clé API déjà révoquée depuis « Intégrations IA & API ». — fait le 27/11/2026 ([documentation](docs/api-integrations.md))
- [x] **69.** Harmoniser « Intégrations IA & API » avec les cartes et les fenêtres de Mon compte, avec des statuts lisibles et des permissions regroupées. — fait le 27/11/2026 ([documentation](docs/api-integrations.md))
- [x] **70.** Griser les programmes terminés et espacer la ligne « Expositions cardio intenses » dans le détail des séances. — fait le 27/11/2026
- [x] **71.** Afficher une bordure en pointillés autour de l’en-tête des programmes à venir. — fait le 27/11/2026
- [x] **72.** Signaler les séances cardio intenses dans l’historique et séparer « Ma prog » et « Le coaching » sur la page Programmes. — fait le 27/11/2026
- [x] **73.** Permettre de replier indépendamment « Ma prog » et « Le coaching ». — fait le 27/11/2026
- [x] **74.** Présenter « Ma prog » et « Le coaching » en onglets, comme dans « Mon fitness ». — fait le 27/11/2026
- [x] **75.** Afficher « Expositions cardio intense » dans le détail des séances. — fait le 27/11/2026
- [x] **76.** Réserver le menu « Ma prog » / « Le coaching » aux coachs validés et afficher directement les programmes et invitations pour les autres utilisateurs. — fait le 27/11/2026
- [x] **77.** Retirer le liseré vert des cartes de l’historique des séances. — fait le 27/11/2026
- [x] **78.** Mettre en évidence la cible cardio et présenter les consignes de coaching dans une carte du programme. — fait le 27/11/2026
- [x] **79.** Garder les WOD déjà réalisés dans le formulaire d’enregistrement d’une séance. — fait le 27/11/2026
- [x] **80.** Simplifier le formulaire des programmes avec une cible cardio unique et un seul intitulé pour les consignes. — fait le 27/11/2026
- [x] **81.** Afficher la cible cardio de la semaine à côté du nombre d’expositions réalisées dans « Détail ». — fait le 27/11/2026
- [x] **82.** Afficher le nombre de séances par mouvement sans suffixe « × » dans « Détail ». — fait le 27/11/2026
- [x] **92.** Suggérer un record après la séance. Comparer les séries de charge saisies dans les résultats détaillés aux PR du même mouvement et du même nombre de répétitions. Si une série améliore le record, proposer « Ajouter ce record » avec les valeurs préremplies, puis l’enregistrer après confirmation de l’athlète. — fait le 01/12/2026 (`daeaadf`).

## Look and feel

- [x] **21.** WOD de la box déjà fait : retirer aussi son bouton ＋ (comme pour la programmation). — fait le 19/11/2026
- [x] **22.** Mouvements cochés d'office par le WOD du jour : reconnaître aussi les variantes de noms (« Wall ball » / « Wall balls », pluriels, abréviations). — fait le 19/11/2026
- [ ] **23.** Écrans de démarrage et icône : vérifier le rendu sur Android (icône « maskable »).
- [x] **45.** Couleurs : titres de rubrique en aplat de couleur d'accent (jaune) sur toutes les pages ; blocs de navigation (choix de la semaine ou du jour, en-tête de programme, bandeaux « Mes programmes », « Chrono ») sur fond de carte avec une bordure épaisse (5 px) de la couleur d'accent, pour les 4 thèmes. — fait le 22/11/2026
- [x] **46.** Formulaire de séance plus court : date sur une ligne, « Réalisé / notes » sur 3 lignes qui s'agrandit à la saisie, « Partenaires » replié comme « Focus mouvement » (nombre affiché). — fait le 22/11/2026
- [x] **47.** Menu du bas : libellé court sous chaque icône (Séances, Programmes, Mon fitness, Alimentation, Chrono ; idem pour les menus administration et gestionnaire). — fait le 22/11/2026
- [x] **48.** États vides plus sobres : score de forme sans données (message au lieu du radar vide), « 7 derniers jours » de l'alimentation limité aux jours avec des repas. — fait le 22/11/2026
- [x] **49.** Case « Comp » renommée « Compét. », avec l'info-bulle « Semaine de compétition ». — fait le 22/11/2026
- [x] **50.** Fenêtre de contenu d'un WOD (détail, WOD de référence) : texte du WOD dans un bloc gris, comme les blocs du formulaire de séance. — fait le 22/11/2026
- [x] **51.** WOD générés par l'IA enregistrés par bloc (échauffement, travail technique, force, metcon, finisher) et affichés par rubrique dans la fenêtre de détail, comme le planning des gestionnaires. — fait le 22/11/2026
- [x] **52.** Bouton unique « Nouveau WOD » sur la page Séances : « Créer mon WOD » (formulaire en blocs, écrit à la main ou pré-rempli par l'IA) ou WOD de référence ; WOD modifiable tant qu'aucune séance n'y est rattachée, avec son type de score. — fait le 22/11/2026
- [x] **53.** Fiabiliser le démarrage du Worker de test : de temps en temps (en local comme dans la GitHub Action), un fichier de tests échoue dès sa préparation (« fetch failed », réponse vide) et passe à la relance. Attendre que le Worker réponde vraiment avant de lancer les tests, et relancer son démarrage en cas d'échec. — fait le 22/11/2026 (tests/helpers.mjs : attente d'une réponse JSON de /api/me, 3 essais sur de nouveaux ports)
- [x] **94.** Afficher les affiliations et les demandes en attente dans « Mon compte → Mes box ». Ouvrir la recherche de box et le choix du rôle dans la fenêtre « Ajouter une box ». — fait le 01/12/2026 (`e5040ae`).

## Intégrations

- [ ] **102.** Reprendre la recette de myFitFactoryIA Business sur le [dépôt MCP](https://github.com/mattxfast/myfitfactoryia-business). Au 02/12/2026, `main` est à `0d53b83` et le correctif Zod/recette est sur `audit/novembre-2026-correctifs` à `868abb5`. Examiner ce correctif avant intégration. Valider OAuth et la coupure du relais sur données fictives. Le raccordement aux données réelles reste un lot distinct.

## Écartées

- ~~**20.** Bordure un peu plus foncée pour les blocs « pas de contenu », sur toutes les pages.~~ *Matt : ne sera pas fait.*
- ~~**17.** WOD du jour : proposer d'abord le WOD de la box du jour s'il existe, l'IA en alternative.~~ *Matt : ne sera pas fait.*
- ~~**24.** Accessibilité : respecter « réduire les animations », renforcer les contrastes.~~ *Matt : non.*
- ~~**11.** Objectifs : nombre de séances par semaine ou PR cible, avec une jauge.~~ *Matt a décidé de l’abandonner le 30/11/2026.*
- ~~**12.** Calculateur de charges : pourcentages des PR (WOD « à 75 % du 1RM »).~~ *Matt a décidé de l’abandonner le 30/11/2026.*
- ~~**13.** Rappeler le dernier commentaire laissé sur le même WOD au moment d'enregistrer une séance.~~ *Matt a décidé de l’abandonner le 30/11/2026. L’idée lui paraissait peu claire.*
- ~~**19.** Thèmes de couleur supplémentaires dans « Apparence » : orange, rose, vert citron (maquettes faites le 19/11/2026).~~ *Matt a décidé de l’abandonner le 30/11/2026.*
- ~~**43.** Refaire ce WOD : depuis le détail d’une séance dans l’historique, reprendre son contenu et ses charges, consulter le dernier score et enregistrer un nouveau résultat.~~ *Matt a décidé de l’abandonner le 30/11/2026.*

## Fait

- [x] **103.** Ouvrir les Metcons des trois générateurs internes à tous les mouvements de fitness et de CrossFit. — fait le 02/12/2026 ([changelog](CHANGELOG.md#2026-12-02))
- [x] **93.** Actualiser les données en tirant vers le bas en haut de la page, sans quitter l’onglet ou la période en cours. — fait le 01/12/2026 (`75824ec`).
- [x] **90.** Résultats détaillés facultatifs des séances, Focus issus du réalisé et contexte enrichi pour le coach. Publié le 30/11/2026 (`1875730`). Les blocs sont identifiés par leur type et les totaux se consultent dans l’historique.
- [x] **25.** Logs du Worker, limitation des tentatives de connexion, bibliothèque Excel et polices hébergées dans l'app.
- [x] **26.** Rappels par notification, mode hors ligne avec resynchronisation, chronomètre de WOD.
- [x] **27.** Renommage en myFitFactory (dépôt, Worker, base D1), icône et écran de démarrage, police Saira.
- [x] **28.** WOD du jour généré par IA, chrono préréglé, séance enregistrée plus tard (19/11/2026, `3480ad8`). Fenêtre de génération commune aux autres WOD avec choix de la date et rendu au format tableau blanc le 22/11/2026.
- [x] **29.** Programmes : bouton ✨ sur chaque semaine de la programmation hebdomadaire pour regénérer ce WOD pour cette semaine seulement. — fait le 20/11/2026 (`77012e8`)
- [x] **35.** Texte des WOD générés par IA structuré : une rubrique par bloc choisi (icône et titre), consignes courtes, un mouvement par ligne. — fait le 21/11/2026 (`06523ed`)
- [x] **30.** Attente de l'IA plus agréable : étoiles animées, coche verte à l'arrivée du résultat, effet scanner sur la photo du repas. — fait le 20/11/2026 (`5bd97d3`)

## Détails des idées

### 18. Affichage dynamique sur un écran dans la box

Un écran installé dans la salle fait défiler des informations sur la box : WOD du jour, scores, anniversaires, mot du jour, événements.

#### Contenu

- **Depuis les données de l'application** :
  - WOD du jour de la box (WOD de box existants).
  - Scores et classements des WOD (classements de box existants, par catégorie RX / Inter / Scaled).
  - Anniversaires des membres. Il faudra ajouter une date de naissance au profil, avec une case « Afficher mon anniversaire sur l'écran de la box ». On n'affiche que le jour et le mois, jamais l'âge.
- **Saisi par le gestionnaire de la box** (nouvelle page dans l'espace gestionnaire) :
  - Mot du jour.
  - Événements sociaux : plusieurs en même temps, chacun avec une période d'affichage (dates de début et de fin).

#### Principes

- Plusieurs box : chaque box a son propre écran et son propre contenu.
- Une page dédiée (par exemple `/ecran`) en plein écran, sans interaction. Elle fait tourner des cartes (WOD, scores, anniversaires, mot du jour, événements), chacune avec une durée d'affichage. Une carte sans contenu est sautée.
- Authentification par un **jeton d'écran** propre à la box : lecture seule, généré et révocable par le gestionnaire. On ne laisse pas de session utilisateur ouverte sur un écran public.
- Une seule route qui renvoie tout le contenu de l'écran, interrogée toutes les 1 à 5 minutes, avec un cache côté Worker (limites du plan gratuit Cloudflare).
- Vie privée : un membre doit pouvoir choisir de ne pas apparaître sur l'écran (scores, anniversaire). Afficher le prénom et l'initiale du nom plutôt que le nom complet.

#### Matériel (à décider)

- Idéalement une TV avec navigateur intégré, sinon un Raspberry Pi en mode kiosque.
- Prévoir une mise en page lisible de loin (grands caractères, fort contraste), en 16:9, et éviter que l'écran se mette en veille.

### 19. Création de programmes depuis ChatGPT

- [x] Ajouter la préparation et l’enregistrement atomique d’un cycle privé,
  avec des WOD détaillés facultatifs.

### 20. Modification de programmes depuis ChatGPT

- [x] Modifier un programme privé, ses modèles, et ses mouvements à travailler
  avec aperçu et confirmation, en conservant les séances réalisées.

### 21. WOD enregistrés depuis ChatGPT

- [x] Actualiser les WOD au retour au premier plan (29 novembre 2026).
