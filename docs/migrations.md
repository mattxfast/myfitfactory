# Migrations de base de données

La migration Wrangler `0001_init.sql` installe le socle initial (utilisateurs, sessions, programmes et anciennes entrées hebdomadaires).

Le schéma courant se reconstruit en appliquant `migrations/0001_init.sql` avec Wrangler, puis les migrations versionnées de `src/schema.js` dans leur ordre d’exécution. Le premier appel API ou la première tâche planifiée déclenche cette seconde étape. Le registre D1 `app_migrations` conserve les versions terminées. Toute évolution reçoit une nouvelle migration additive.

## Historique des évolutions
- V2 crée les tables et colonnes nécessaires à l'application actuelle.
- V3 ajoute l'index sur les mouvements cochés dans les séances.
- V7 ajoute la table `session_catalog_movement_checks` (mouvements du catalogue cochés dans une séance d'un programme sans mouvement à travailler).
- V8 ajoute la table `login_attempts` (tentatives de connexion échouées, indexées par clé e-mail/IP et date).
- V9 ajoute les tables `app_settings` (clés VAPID), `push_subscriptions` (un abonnement par téléphone) et `reminder_settings` (jours sans séance, heure, dernier envoi).
- V10 ajoute la table `password_resets` (empreinte du jeton, utilisateur, expiration, date d'utilisation).
- V11 renomme « Hors programme » un ancien programme par défaut qui n'a ni WOD visible ni mouvement (il devient le programme technique caché).
- V12 rétablit le marqueur `is_default` du programme technique « Hors programme » s'il avait été retiré par la modification d'un autre programme (bug corrigé).
- V13 ajoute la colonne `users.is_admin` (administrateurs nommés en plus du compte `ADMIN_ACCOUNT_EMAIL`).
- V14 ajoute les tables `boxes` (nom unique sans tenir compte de la casse, ville), `box_members` (box, utilisateur, rôle `member` ou `manager`, statut `pending` ou `approved`) et `box_categories` (catégories de score d'une box, ordonnées).
- V15 ajoute la table `box_wods` (box, date, nom, contenu, type de score `time`, `reps`, `load` ou `none`), indexée par box et date.
- V16 ajoute à `training_sessions` les colonnes `box_wod_id`, `score_value` et `score_category_id` (séance sur un WOD de box et son score), avec un index pour les classements.
- V17 ajoute la colonne `programs.is_public` et la table `program_follows` (un programme suivi par utilisateur).
- V18 ajoute à `program_follows` les dates choisies par l'utilisateur (`start_monday`, `end_monday`, reprises de celles de l'auteur pour les suivis existants).
- V19 ajoute les colonnes `users.theme` (thème du compte, vide = thème par défaut) et `reminder_settings.enabled` (rappels activés pour le compte). Les valeurs par défaut sont gardées dans `app_settings` (`default_theme`, `default_reminder_days`, `default_reminder_hour`, `default_reminders_enabled`).
- V45 donne le type par défaut (le premier de la liste) aux WOD de box, WOD de programme et séances enregistrés sans type.
- V44 remplace les types de WOD par box par une liste commune gérée par l'administrateur : table `wod_types`, colonnes `box_wods.wod_type_id`, `program_wods.type_id`, `training_sessions.type_id` (`box_wod_types` n'est plus lue).
- V20 ajoute la table `box_wod_types` (types de WOD d'une box, ordonnés) et la colonne `box_wods.type_id` ; chaque box existante reçoit les types WOD, Haltéro, Gym, FBB, Hyrox, Endurance et ses WOD existants deviennent des « WOD ».
- V23 ajoute la table `box_wod_movements` (mouvements du catalogue travaillés dans un WOD de box).
- V24 ajoute la colonne `users.box_prompt_dismissed` (fenêtre d'accueil des box à ne plus proposer).
- V25 ajoute les tables `ai_profiles` (profil d'athlète pour la génération par IA) et `ai_generations` (journal des générations, indexé par utilisateur et date).
- V26 ajoute les tables `meals` (repas : aliments et valeurs en JSON, totaux en colonnes, index par utilisateur, date et heure) et `meal_analyses` (journal des analyses de repas par IA, sans la photo).
- V20 supprime le thème « Automatique (selon le téléphone) » : un compte réglé ainsi suit le thème par défaut, un thème par défaut « auto » devient « Sombre ».
- V21 ajoute l'index `reminder_settings_hour` (heure du rappel, dernier envoi) pour les passages de la tâche des rappels.
- V22 ajoute les index `programs_user` (programmes d'un utilisateur) et `box_members_role_status` (demandes en attente), pour une box de plusieurs centaines de membres.
- V33 ajoute la table `program_wod_movements` (mouvements à travailler propres à un WOD de programme).
- V34 ajoute aux WOD du jour `benchmark_id` et `score_type`, aux séances `score_scaled` (Rx / Scaled), et la table `benchmark_results` (résultats de benchmarks saisis dans la page PR).
- V35 ajoute les tables `monthly_reports` (commentaire du coach d'un bilan mensuel) et `monthly_report_notices` (notification du bilan, une par mois).
- V42 ajoute la colonne `users.common_wod_enabled` (option « Recevoir le WOD aléatoire du jour », désactivée par défaut).
- V43 ajoute les programmes de coach : colonnes `users.coach_status`, `programs.coach_mode` (`dated` ou `free`), `programs.coach_weeks` et `programs.published_at`, tables `coach_invites` (invitations, une par programme et par personne) et `coach_wod_history` (contenu remplacé après publication).
- V40 ajoute le WOD aléatoire du jour : tables `common_wods` et `common_wod_notices`, colonnes `users.common_wod_push` et `daily_wods.common_wod_id`.
- V37 ajoute la table `food_products` (fiches Open Food Facts des produits scannés, gardées 30 jours).
- V41 ajoute la table `ai_usage` (tokens envoyés, en cache, produits et de réflexion de chaque appel à OpenAI, avec la fonctionnalité, le modèle, l'utilisateur s'il y en a un et le jour de Paris ; index par jour).
- V36 ajoute la colonne `box_wods.blocks` (blocs Échauffement, Force / Skill, Metcon, Finisher en JSON — « Force / Skill » est devenu « Force », et un bloc « Travail technique » (clé `technique`) s'ajoute avant lui, sans migration ; `content` garde le texte complet, chaque bloc précédé de son titre).

Le Worker consulte `app_migrations` et n'exécute que les versions qui ne sont pas marquées comme terminées. Les migrations applicatives sont additives : elles ne réinitialisent pas les comptes ni les données existantes. Toute nouvelle évolution de schéma doit recevoir une nouvelle version de migration ; ne pas modifier rétroactivement une migration déjà appliquée.
- V61 ajoute la taille facultative au profil utilisateur.
