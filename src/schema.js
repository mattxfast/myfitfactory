import {b64} from "./auth.js";
import {LEGACY_WOD_VERSION} from "./external-wods.js";

const DEFAULT_WOD_TYPES = ["WOD", "Haltéro", "Gym", "FBB", "Hyrox", "Endurance"];

// Versioned, additive D1 migrations. Existing V2 databases already carry
// the v2 marker; new databases apply it once, then apply later migrations.
let schemaReady;

export async function ensureV2Schema(env) {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS app_migrations (version TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('pending','running','done')), applied_at TEXT)"
    ).run();

    // Une seule lecture des migrations déjà appliquées (au lieu d'une requête par migration à chaque démarrage).
    const doneVersions = new Set(
      (await env.DB.prepare("SELECT version FROM app_migrations WHERE status='done'").all()).results.map(r => r.version)
    );
    const runMigration = async (version, apply) => {
      if (doneVersions.has(version)) return;
      await env.DB.prepare(
        "INSERT INTO app_migrations(version,status,applied_at) VALUES(?,'running',NULL) ON CONFLICT(version) DO UPDATE SET status='running'"
      )
        .bind(version)
        .run();
      await apply();
      await env.DB.prepare("UPDATE app_migrations SET status='done', applied_at=CURRENT_TIMESTAMP WHERE version=?")
        .bind(version)
        .run();
    };

    await runMigration("v2-schema-20261113", async () => {
      const schemaStatements = [
        "CREATE TABLE IF NOT EXISTS program_wods (id TEXT PRIMARY KEY, program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, planned_comment TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(program_id, name))",
        "CREATE INDEX IF NOT EXISTS program_wods_user_program ON program_wods(user_id, program_id, sort_order)",
        "CREATE TABLE IF NOT EXISTS activities (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, duration_minutes INTEGER NOT NULL DEFAULT 60, is_default INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,name))",
        "CREATE TABLE IF NOT EXISTS weekly_flags (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, competition INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,week_start))",
        "CREATE TABLE IF NOT EXISTS weekly_plans (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, wod_id TEXT NOT NULL REFERENCES program_wods(id) ON DELETE CASCADE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,week_start,wod_id))",
        "CREATE TABLE IF NOT EXISTS training_sessions (id TEXT PRIMARY KEY, program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE, wod_id TEXT NOT NULL REFERENCES program_wods(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, session_date TEXT NOT NULL, actual_comment TEXT NOT NULL DEFAULT '', session_count INTEGER NOT NULL DEFAULT 1 CHECK(session_count >= 1), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE INDEX IF NOT EXISTS training_sessions_user_date ON training_sessions(user_id, session_date DESC)",
        "CREATE INDEX IF NOT EXISTS training_sessions_wod_date ON training_sessions(wod_id, session_date DESC)",
        "CREATE TABLE IF NOT EXISTS movement_catalog (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE TABLE IF NOT EXISTS personal_records (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, movement_id TEXT NOT NULL REFERENCES movement_catalog(id) ON DELETE RESTRICT, record_date TEXT NOT NULL, value REAL NOT NULL CHECK(value>0), rep_count INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK(rep_count IS NULL OR rep_count BETWEEN 1 AND 20))",
        "CREATE INDEX IF NOT EXISTS personal_records_user_movement_date ON personal_records(user_id,movement_id,rep_count,record_date)",
        "CREATE TABLE IF NOT EXISTS program_movements (id TEXT PRIMARY KEY, program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(program_id,name))",
        "CREATE INDEX IF NOT EXISTS program_movements_program ON program_movements(program_id,sort_order)",
        "CREATE TABLE IF NOT EXISTS session_movement_checks (session_id TEXT NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE, movement_id TEXT NOT NULL REFERENCES program_movements(id) ON DELETE CASCADE, PRIMARY KEY(session_id,movement_id))",
      ];
      for (const statement of schemaStatements) await env.DB.prepare(statement).run();

      const addMissingColumns = async (table, columns) => {
        const info = await env.DB.prepare("PRAGMA table_info(" + table + ")").all();
        const existing = new Set(info.results.map(column => column.name));
        for (const [name, definition] of columns) {
          if (!existing.has(name))
            await env.DB.prepare("ALTER TABLE " + table + " ADD COLUMN " + name + " " + definition).run();
        }
      };
      await addMissingColumns("users", [
        ["first_name", "TEXT NOT NULL DEFAULT ''"],
        ["last_name", "TEXT NOT NULL DEFAULT ''"],
        ["is_active", "INTEGER NOT NULL DEFAULT 1"],
      ]);
      await addMissingColumns("program_wods", [
        ["activity_id", "TEXT"],
        ["duration_minutes", "INTEGER NOT NULL DEFAULT 60"],
      ]);
      await addMissingColumns("program_movements", [["catalog_movement_id", "TEXT"]]);
      await addMissingColumns("movement_catalog", [
        ["measurement_method", "TEXT NOT NULL DEFAULT 'load'"],
        ["sort_order", "INTEGER NOT NULL DEFAULT 0"],
      ]);
      await addMissingColumns("activities", [["sort_order", "INTEGER NOT NULL DEFAULT 0"]]);
      await addMissingColumns("training_sessions", [
        ["activity_id", "TEXT"],
        ["duration_minutes", "INTEGER NOT NULL DEFAULT 60"],
        ["started_at", "TEXT"],
        ["logged_at", "TEXT"],
      ]);
    });

    // Kept separate so databases that already applied V2 receive this index.
    await runMigration("v3-session-movement-index", async () => {
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS session_movement_checks_movement ON session_movement_checks(movement_id)"
      ).run();
    });
    await runMigration("v4-weekly-wod-themes", async () => {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS weekly_wod_themes (program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, wod1_theme TEXT NOT NULL DEFAULT '', wod2_theme TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(program_id,week_start))"
      ).run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS weekly_wod_themes_user_week ON weekly_wod_themes(user_id,week_start)"
      ).run();
    });
    await runMigration("v5-tracked-wod-programming", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(program_wods)").all();
      if (!columns.results.some(column => column.name === "is_tracked"))
        await env.DB.prepare("ALTER TABLE program_wods ADD COLUMN is_tracked INTEGER NOT NULL DEFAULT 0").run();
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS weekly_wod_programming (wod_id TEXT NOT NULL REFERENCES program_wods(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(wod_id,week_start))"
      ).run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS weekly_wod_programming_user_week ON weekly_wod_programming(user_id,week_start)"
      ).run();
    });
    await runMigration("v6-default-program", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(programs)").all();
      if (!columns.results.some(column => column.name === "is_default"))
        await env.DB.prepare("ALTER TABLE programs ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0").run();
      await env.DB.prepare(
        "CREATE UNIQUE INDEX IF NOT EXISTS programs_one_default_per_user ON programs(user_id) WHERE is_default=1"
      ).run();
    });
    await runMigration("v7-session-catalog-movements", async () => {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS session_catalog_movement_checks (session_id TEXT NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE, catalog_movement_id TEXT NOT NULL REFERENCES movement_catalog(id) ON DELETE CASCADE, PRIMARY KEY(session_id,catalog_movement_id))"
      ).run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS session_catalog_movement_checks_movement ON session_catalog_movement_checks(catalog_movement_id)"
      ).run();
    });
    await runMigration("v8-login-attempts", async () => {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS login_attempts (attempt_key TEXT NOT NULL, attempted_at INTEGER NOT NULL)"
      ).run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS login_attempts_key_time ON login_attempts(attempt_key, attempted_at)"
      ).run();
    });
    await runMigration("v9-push-reminders", async () => {
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)").run();
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
      ).run();
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id)").run();
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS reminder_settings (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, days INTEGER NOT NULL DEFAULT 3, hour INTEGER NOT NULL DEFAULT 18, last_sent_on TEXT)"
      ).run();
    });
    await runMigration("v10-password-resets", async () => {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS password_resets (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, used_at INTEGER)"
      ).run();
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets(user_id)").run();
    });
    await runMigration("v11-hors-programme", async () => {
      // Le programme par défaut sans WOD visible ni mouvement devient le programme technique « Hors programme ».
      await env.DB.prepare(
        "UPDATE programs SET name='Hors programme' WHERE is_default=1 AND NOT EXISTS(SELECT 1 FROM program_wods w WHERE w.program_id=programs.id AND w.name<>'__AUTRES__') AND NOT EXISTS(SELECT 1 FROM program_movements m WHERE m.program_id=programs.id)"
      ).run();
    });
    await runMigration("v12-restore-hors-programme", async () => {
      // Répare le programme technique « Hors programme » dont le marqueur avait été retiré par la modification
      // d'un autre programme (bug corrigé) : il redevient caché, s'il n'y a pas déjà un programme par défaut.
      await env.DB.prepare(
        "UPDATE programs SET is_default=1 WHERE name='Hors programme' AND is_default=0 AND start_monday='1970-01-01' AND end_monday='2100-12-31' AND NOT EXISTS(SELECT 1 FROM program_wods w WHERE w.program_id=programs.id AND w.name<>'__AUTRES__') AND NOT EXISTS(SELECT 1 FROM program_movements mv WHERE mv.program_id=programs.id) AND NOT EXISTS(SELECT 1 FROM programs d WHERE d.user_id=programs.user_id AND d.is_default=1)"
      ).run();
    });
    await runMigration("v13-admins", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all();
      if (!columns.results.some(column => column.name === "is_admin"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0").run();
    });
    await runMigration("v14-boxes", async () => {
      for (const statement of [
        "CREATE TABLE IF NOT EXISTS boxes (id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
        "CREATE UNIQUE INDEX IF NOT EXISTS boxes_name ON boxes(name COLLATE NOCASE)",
        "CREATE TABLE IF NOT EXISTS box_members (box_id TEXT NOT NULL REFERENCES boxes(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('member','manager')), status TEXT NOT NULL CHECK(status IN ('pending','approved')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, decided_at TEXT, PRIMARY KEY(box_id,user_id,role))",
        "CREATE INDEX IF NOT EXISTS box_members_user ON box_members(user_id,role,status)",
        "CREATE INDEX IF NOT EXISTS box_members_box ON box_members(box_id,role,status)",
        "CREATE TABLE IF NOT EXISTS box_categories (id TEXT PRIMARY KEY, box_id TEXT NOT NULL REFERENCES boxes(id) ON DELETE CASCADE, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(box_id,name))",
      ])
        await env.DB.prepare(statement).run();
    });
    await runMigration("v15-box-wods", async () => {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS box_wods (id TEXT PRIMARY KEY, box_id TEXT NOT NULL REFERENCES boxes(id) ON DELETE CASCADE, wod_date TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', score_type TEXT NOT NULL DEFAULT 'time' CHECK(score_type IN ('time','reps','load','none')), created_by TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
      ).run();
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS box_wods_box_date ON box_wods(box_id,wod_date)").run();
    });
    await runMigration("v16-session-scores", async () => {
      const columns = new Set(
        (await env.DB.prepare("PRAGMA table_info(training_sessions)").all()).results.map(c => c.name)
      );
      for (const [name, definition] of [
        ["box_wod_id", "TEXT"],
        ["score_value", "REAL"],
        ["score_category_id", "TEXT"],
      ])
        if (!columns.has(name))
          await env.DB.prepare("ALTER TABLE training_sessions ADD COLUMN " + name + " " + definition).run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS training_sessions_box_wod ON training_sessions(box_wod_id,score_category_id)"
      ).run();
    });
    await runMigration("v17-program-sharing", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(programs)").all();
      if (!columns.results.some(column => column.name === "is_public"))
        await env.DB.prepare("ALTER TABLE programs ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0").run();
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS program_follows (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
      ).run();
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS program_follows_program ON program_follows(program_id)").run();
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS programs_public ON programs(is_public,name)").run();
    });
    await runMigration("v18-follow-dates", async () => {
      // Dates propres à chaque utilisateur qui suit un programme (par défaut, celles de l'auteur).
      const columns = new Set(
        (await env.DB.prepare("PRAGMA table_info(program_follows)").all()).results.map(c => c.name)
      );
      for (const name of ["start_monday", "end_monday"])
        if (!columns.has(name)) await env.DB.prepare("ALTER TABLE program_follows ADD COLUMN " + name + " TEXT").run();
      await env.DB.prepare(
        "UPDATE program_follows SET start_monday=(SELECT start_monday FROM programs p WHERE p.id=program_follows.program_id),end_monday=(SELECT end_monday FROM programs p WHERE p.id=program_follows.program_id) WHERE start_monday IS NULL OR end_monday IS NULL"
      ).run();
    });
    await runMigration("v19-user-preferences", async () => {
      // Thème propre au compte (NULL : thème par défaut défini par l'administrateur) ; rappels activés pour le compte.
      const users = new Set((await env.DB.prepare("PRAGMA table_info(users)").all()).results.map(c => c.name));
      if (!users.has("theme")) await env.DB.prepare("ALTER TABLE users ADD COLUMN theme TEXT").run();
      const reminders = new Set(
        (await env.DB.prepare("PRAGMA table_info(reminder_settings)").all()).results.map(c => c.name)
      );
      if (!reminders.has("enabled"))
        await env.DB.prepare("ALTER TABLE reminder_settings ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1").run();
    });
    await runMigration("v20-remove-auto-theme", async () => {
      // Le thème « Automatique (selon le téléphone) » est supprimé : un compte réglé ainsi suit le thème par défaut,
      // et un thème par défaut « auto » devient « Sombre ».
      await env.DB.prepare("UPDATE users SET theme=NULL WHERE theme='auto'").run();
      await env.DB.prepare("UPDATE app_settings SET value='dark' WHERE key='default_theme' AND value='auto'").run();
    });
    await runMigration("v21-reminder-hour-index", async () => {
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS reminder_settings_hour ON reminder_settings(hour, last_sent_on)"
      ).run();
    });
    await runMigration("v22-load-indexes", async () => {
      // Index pour une box de plusieurs centaines de membres : programmes d'un utilisateur, demandes en attente.
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS programs_user ON programs(user_id)").run();
      await env.DB.prepare("CREATE INDEX IF NOT EXISTS box_members_role_status ON box_members(role,status)").run();
    });
    await runMigration("v20-box-wod-types", async () => {
      // Types de WOD propres à chaque box (WOD, Haltéro, Gym…), paramétrables par ses gestionnaires.
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS box_wod_types (id TEXT PRIMARY KEY, box_id TEXT NOT NULL REFERENCES boxes(id) ON DELETE CASCADE, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(box_id,name))"
      ).run();
      const columns = await env.DB.prepare("PRAGMA table_info(box_wods)").all();
      if (!columns.results.some(column => column.name === "type_id"))
        await env.DB.prepare("ALTER TABLE box_wods ADD COLUMN type_id TEXT").run();
      // Box existantes : types par défaut ; leurs WOD existants deviennent des « WOD ».
      const boxes = (await env.DB.prepare("SELECT id FROM boxes").all()).results;
      for (const box of boxes) await env.DB.batch(defaultWodTypeStatements(env, box.id));
      await env.DB.prepare(
        "UPDATE box_wods SET type_id=(SELECT t.id FROM box_wod_types t WHERE t.box_id=box_wods.box_id ORDER BY t.sort_order LIMIT 1) WHERE type_id IS NULL"
      ).run();
    });
    await runMigration("v23-box-wod-movements", async () => {
      // Mouvements du catalogue travaillés dans un WOD de box (cochés par le gestionnaire, proposés aux membres).
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS box_wod_movements (box_wod_id TEXT NOT NULL REFERENCES box_wods(id) ON DELETE CASCADE, catalog_movement_id TEXT NOT NULL REFERENCES movement_catalog(id) ON DELETE CASCADE, PRIMARY KEY(box_wod_id,catalog_movement_id))"
      ).run();
    });
    await runMigration("v24-box-prompt", async () => {
      // « Je ne suis dans aucune box » : la fenêtre d'accueil pour rejoindre une box n'est plus proposée.
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all();
      if (!columns.results.some(column => column.name === "box_prompt_dismissed"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN box_prompt_dismissed INTEGER NOT NULL DEFAULT 0").run();
    });
    await runMigration("v25-ai-wod-generation", async () => {
      // Génération de WOD par IA : profil d'entraînement de l'athlète et journal des générations (traçabilité, quota).
      await env.DB.batch([
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS ai_profiles (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, level TEXT NOT NULL DEFAULT '', goals TEXT NOT NULL DEFAULT '', equipment TEXT NOT NULL DEFAULT '', constraints TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        ),
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS ai_generations (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, wod_id TEXT REFERENCES program_wods(id) ON DELETE SET NULL, week_start TEXT NOT NULL, options TEXT NOT NULL, result TEXT NOT NULL, prompt_version TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        ),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS ai_generations_user_date ON ai_generations(user_id,created_at)"),
      ]);
    });
    await runMigration("v26-meals", async () => {
      // Suivi de l'alimentation : repas (aliments et valeurs en JSON, totaux en colonnes) et journal des analyses par
      // IA (quota, traçabilité ; la photo n'est jamais conservée).
      await env.DB.batch([
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS meals (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, meal_date TEXT NOT NULL, meal_time TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', items TEXT NOT NULL DEFAULT '[]', kcal REAL NOT NULL DEFAULT 0, protein_g REAL NOT NULL DEFAULT 0, carbs_g REAL NOT NULL DEFAULT 0, sugars_g REAL NOT NULL DEFAULT 0, fat_g REAL NOT NULL DEFAULT 0, sat_fat_g REAL NOT NULL DEFAULT 0, fiber_g REAL NOT NULL DEFAULT 0, salt_g REAL NOT NULL DEFAULT 0, confidence TEXT NOT NULL DEFAULT '', remarks TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        ),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS meals_user_date ON meals(user_id,meal_date,meal_time)"),
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS meal_analyses (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, request TEXT NOT NULL, result TEXT NOT NULL, prompt_version TEXT NOT NULL, model TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        ),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS meal_analyses_user_date ON meal_analyses(user_id,created_at)"),
      ]);
    });
    await runMigration("v27-daily-wods", async () => {
      // WOD du jour (page Séances) : entraînement hors programme généré par IA pour aujourd'hui ou demain, gardé pour
      // lancer le chrono et enregistrer la séance plus tard ; la séance enregistrée y est rattachée.
      await env.DB.batch([
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS daily_wods (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, wod_date TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, chrono TEXT, movement_ids TEXT NOT NULL DEFAULT '[]', options TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        ),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS daily_wods_user_date ON daily_wods(user_id,wod_date)"),
      ]);
      const columns = await env.DB.prepare("PRAGMA table_info(training_sessions)").all();
      if (!columns.results.some(column => column.name === "daily_wod_id"))
        await env.DB.prepare("ALTER TABLE training_sessions ADD COLUMN daily_wod_id TEXT").run();
      await env.DB.prepare(
        "CREATE INDEX IF NOT EXISTS training_sessions_daily_wod ON training_sessions(daily_wod_id)"
      ).run();
    });
    await runMigration("v28-athlete-profile", async () => {
      // Score de forme : poids de corps, date de naissance et sexe de l'athlète (facultatifs).
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all(),
        has = name => columns.results.some(column => column.name === name);
      if (!has("body_weight_kg")) await env.DB.prepare("ALTER TABLE users ADD COLUMN body_weight_kg REAL").run();
      if (!has("birth_date")) await env.DB.prepare("ALTER TABLE users ADD COLUMN birth_date TEXT").run();
      if (!has("sex")) await env.DB.prepare("ALTER TABLE users ADD COLUMN sex TEXT NOT NULL DEFAULT ''").run();
    });
    await runMigration("v29-engine-prs", async () => {
      // PR ENGINE : format « temps sur une distance » ou « distance dans un temps » et sa valeur fixe.
      const columns = await env.DB.prepare("PRAGMA table_info(personal_records)").all(),
        has = name => columns.results.some(column => column.name === name);
      if (!has("fixed_kind")) await env.DB.prepare("ALTER TABLE personal_records ADD COLUMN fixed_kind TEXT").run();
      if (!has("fixed_value")) await env.DB.prepare("ALTER TABLE personal_records ADD COLUMN fixed_value REAL").run();
    });
    await runMigration("v30-interface-mode", async () => {
      // Interface du compte : « advanced » (complète) ou « simple » (séances sans programmes ni rubriques de WOD).
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all();
      if (!columns.results.some(column => column.name === "interface_mode"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN interface_mode TEXT NOT NULL DEFAULT 'advanced'").run();
    });
    await runMigration("v31-session-tags", async () => {
      // Partenaires tagués sur une séance : invitation en attente, acceptée (copie de la séance dans l'historique du
      // partenaire, qui garde la trace de l'auteur) ou refusée.
      await env.DB.batch(
        [
          "CREATE TABLE IF NOT EXISTS session_tags (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES training_sessions(id) ON DELETE CASCADE, from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, responded_at TEXT, UNIQUE(session_id,to_user_id))",
          "CREATE INDEX IF NOT EXISTS session_tags_to ON session_tags(to_user_id,status)",
        ].map(sql => env.DB.prepare(sql))
      );
      const columns = await env.DB.prepare("PRAGMA table_info(training_sessions)").all();
      if (!columns.results.some(column => column.name === "shared_from_user_id"))
        await env.DB.prepare("ALTER TABLE training_sessions ADD COLUMN shared_from_user_id TEXT").run();
    });
    await runMigration("v32-session-tag-push", async () => {
      // Notification push d'une invitation : date d'envoi (une seule notification par invitation).
      const columns = await env.DB.prepare("PRAGMA table_info(session_tags)").all();
      if (!columns.results.some(column => column.name === "notified_at"))
        await env.DB.prepare("ALTER TABLE session_tags ADD COLUMN notified_at TEXT").run();
    });
    await runMigration("v33-program-wod-movements", async () => {
      // Mouvements à travailler d'un WOD de programme (catalogue) : repris par la génération IA et cochés par
      // défaut dans la séance.
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS program_wod_movements (wod_id TEXT NOT NULL REFERENCES program_wods(id) ON DELETE CASCADE, catalog_movement_id TEXT NOT NULL REFERENCES movement_catalog(id) ON DELETE CASCADE, PRIMARY KEY(wod_id,catalog_movement_id))"
      ).run();
    });
    await runMigration("v34-benchmarks", async () => {
      // WOD de référence (benchmarks) : WOD du jour tiré de la liste (sans IA), score de la séance (Rx ou Scaled) et
      // résultats saisis à la main dans la page PR.
      const dw = await env.DB.prepare("PRAGMA table_info(daily_wods)").all();
      for (const [name, definition] of [
        ["benchmark_id", "TEXT"],
        ["score_type", "TEXT"],
      ])
        if (!dw.results.some(column => column.name === name))
          await env.DB.prepare("ALTER TABLE daily_wods ADD COLUMN " + name + " " + definition).run();
      const ts = await env.DB.prepare("PRAGMA table_info(training_sessions)").all();
      if (!ts.results.some(column => column.name === "score_scaled"))
        await env.DB.prepare("ALTER TABLE training_sessions ADD COLUMN score_scaled INTEGER").run();
      await env.DB.batch([
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS benchmark_results (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, benchmark_id TEXT NOT NULL, result_date TEXT NOT NULL, value REAL NOT NULL, scaled INTEGER NOT NULL DEFAULT 0, comment TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        ),
        env.DB.prepare(
          "CREATE INDEX IF NOT EXISTS benchmark_results_user ON benchmark_results(user_id,benchmark_id,result_date)"
        ),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS daily_wods_benchmark ON daily_wods(user_id,benchmark_id)"),
      ]);
    });
    await runMigration("v35-monthly-reports", async () => {
      // Bilan mensuel : commentaire du coach (IA, facultatif) et notification du 1er du mois (une par mois).
      await env.DB.batch([
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS monthly_reports (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, month TEXT NOT NULL, comment TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,month))"
        ),
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS monthly_report_notices (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, month TEXT NOT NULL)"
        ),
      ]);
    });
    await runMigration("v36-box-wod-blocks", async () => {
      // Blocs d'un WOD de box (échauffement, force / skill, metcon, finisher), en JSON ; content garde le texte complet.
      const columns = await env.DB.prepare("PRAGMA table_info(box_wods)").all();
      if (!columns.results.some(column => column.name === "blocks"))
        await env.DB.prepare("ALTER TABLE box_wods ADD COLUMN blocks TEXT").run();
    });
    await runMigration("v37-food-products", async () => {
      // Produits scannés : fiches Open Food Facts gardées 30 jours (données publiques, partagées entre comptes).
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS food_products (barcode TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
      ).run();
    });
    await runMigration("v38-program-wod-scores", async () => {
      const [wods, sessions] = await Promise.all([
        env.DB.prepare("PRAGMA table_info(program_wods)").all(),
        env.DB.prepare("PRAGMA table_info(training_sessions)").all(),
      ]);
      const changes = [];
      if (!wods.results.some(column => column.name === "score_type"))
        changes.push(
          env.DB.prepare(
            "ALTER TABLE program_wods ADD COLUMN score_type TEXT NOT NULL DEFAULT 'none' CHECK(score_type IN ('none','time','rounds','load'))"
          )
        );
      if (!sessions.results.some(column => column.name === "program_score_type"))
        changes.push(
          env.DB.prepare(
            "ALTER TABLE training_sessions ADD COLUMN program_score_type TEXT CHECK(program_score_type IN ('time','rounds','load'))"
          )
        );
      changes.push(
        env.DB.prepare(
          "CREATE INDEX IF NOT EXISTS program_wod_scores ON training_sessions(user_id,wod_id,session_date DESC,created_at DESC) WHERE program_score_type IS NOT NULL AND score_value IS NOT NULL"
        )
      );
      await env.DB.batch(changes);
    });
    await runMigration("v39-ai-wod-blocks", async () => {
      // Blocs des WOD générés par l'IA (échauffement, travail technique, force, metcon, finisher), en JSON, pour les
      // afficher par rubrique dans le détail : WOD du jour et contenu semaine par semaine d'un WOD de programme.
      for (const table of ["daily_wods", "weekly_wod_programming"]) {
        const columns = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.results.some(column => column.name === "blocks"))
          await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN blocks TEXT`).run();
      }
    });
    await runMigration("v40-common-wods", async () => {
      // WOD aléatoire du jour (un seul par jour pour toute l'application), notifications envoyées, réglage de la
      // notification, et lien entre le WOD du jour d'un membre (« Je le fais ») et le WOD aléatoire.
      await env.DB.batch(
        [
          "CREATE TABLE IF NOT EXISTS common_wods (id TEXT PRIMARY KEY, wod_date TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'pending', title TEXT, content TEXT, blocks TEXT, score_type TEXT, movement_ids TEXT NOT NULL DEFAULT '[]', model TEXT, attempt_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
          "CREATE TABLE IF NOT EXISTS common_wod_notices (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, wod_date TEXT NOT NULL)",
        ].map(sql => env.DB.prepare(sql))
      );
      const [users, daily] = await Promise.all([
        env.DB.prepare("PRAGMA table_info(users)").all(),
        env.DB.prepare("PRAGMA table_info(daily_wods)").all(),
      ]);
      if (!users.results.some(column => column.name === "common_wod_push"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN common_wod_push INTEGER NOT NULL DEFAULT 1").run();
      if (!daily.results.some(column => column.name === "common_wod_id"))
        await env.DB.prepare("ALTER TABLE daily_wods ADD COLUMN common_wod_id TEXT").run();
      await env.DB.prepare(
        "CREATE UNIQUE INDEX IF NOT EXISTS daily_wods_common ON daily_wods(common_wod_id,user_id) WHERE common_wod_id IS NOT NULL"
      ).run();
    });
    await runMigration("v41-ai-usage", async () => {
      // Suivi des tokens OpenAI (espace admin) : un enregistrement par appel, toutes fonctionnalités confondues (le
      // WOD aléatoire n'a pas d'utilisateur) ; gardé si le compte est supprimé, pour le total du mois.
      await env.DB.batch(
        [
          "CREATE TABLE IF NOT EXISTS ai_usage (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, feature TEXT NOT NULL, model TEXT NOT NULL, usage_date TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
          "CREATE INDEX IF NOT EXISTS ai_usage_date ON ai_usage(usage_date)",
        ].map(sql => env.DB.prepare(sql))
      );
    });
    await runMigration("v42-common-wod-optin", async () => {
      // WOD aléatoire du jour : option à activer dans Mon compte (désactivée par défaut, y compris pour les comptes
      // existants) ; elle commande la rubrique de la page Séances et la notification. common_wod_push n'est plus lu.
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all();
      if (!columns.results.some(column => column.name === "common_wod_enabled"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN common_wod_enabled INTEGER NOT NULL DEFAULT 0").run();
    });
    await runMigration("v43-coach-programs", async () => {
      // Programmes de coach : rôle coach (demandé par l'utilisateur, validé par un administrateur), programme de coach
      // (nombre de semaines, avec ou sans dates, date de publication), invitations des utilisateurs tagués, et contenu
      // remplacé après publication (les semaines déjà passées d'un utilisateur gardent le contenu de l'époque).
      const [users, programs] = await Promise.all([
        env.DB.prepare("PRAGMA table_info(users)").all(),
        env.DB.prepare("PRAGMA table_info(programs)").all(),
      ]);
      if (!users.results.some(column => column.name === "coach_status"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN coach_status TEXT").run();
      for (const [name, type] of [
        ["coach_mode", "TEXT"],
        ["coach_weeks", "INTEGER"],
        ["published_at", "TEXT"],
      ])
        if (!programs.results.some(column => column.name === name))
          await env.DB.prepare(`ALTER TABLE programs ADD COLUMN ${name} ${type}`).run();
      await env.DB.batch(
        [
          "CREATE TABLE IF NOT EXISTS coach_invites (id TEXT PRIMARY KEY, program_id TEXT NOT NULL REFERENCES programs(id) ON DELETE CASCADE, coach_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, responded_at TEXT, notified_at TEXT, UNIQUE(program_id,user_id))",
          "CREATE INDEX IF NOT EXISTS coach_invites_user ON coach_invites(user_id,status)",
          "CREATE TABLE IF NOT EXISTS coach_wod_history (id INTEGER PRIMARY KEY AUTOINCREMENT, wod_id TEXT NOT NULL REFERENCES program_wods(id) ON DELETE CASCADE, week_start TEXT NOT NULL, content TEXT NOT NULL, blocks TEXT, replaced_on TEXT NOT NULL)",
          "CREATE INDEX IF NOT EXISTS coach_wod_history_wod ON coach_wod_history(wod_id,week_start)",
          "CREATE INDEX IF NOT EXISTS users_coach_status ON users(coach_status)",
        ].map(sql => env.DB.prepare(sql))
      );
    });
    await runMigration("v44-global-wod-types", async () => {
      // Types de WOD : une seule liste pour toute l'application, gérée par l'administrateur (avant : une liste par
      // box). Reprise des noms déjà utilisés par les box (dans leur ordre), puis des types par défaut ; les WOD de box
      // gardent leur type (par son nom). Les WOD de programme et les séances reçoivent aussi un type (facultatif).
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS wod_types (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)"
      ).run();
      const used = (
          await env.DB.prepare(
            "SELECT name,MIN(sort_order) AS o FROM box_wod_types GROUP BY lower(name) ORDER BY o,name"
          ).all()
        ).results.map(x => x.name),
        names = [...used];
      for (const name of DEFAULT_WOD_TYPES)
        if (!names.some(n => n.toLowerCase() === name.toLowerCase())) names.push(name);
      await env.DB.batch(
        names.map((name, i) =>
          env.DB.prepare("INSERT OR IGNORE INTO wod_types(id,name,sort_order) VALUES(?,?,?)").bind(
            crypto.randomUUID(),
            name,
            i
          )
        )
      );
      for (const [table, column] of [
        ["box_wods", "wod_type_id"],
        ["program_wods", "type_id"],
        ["training_sessions", "type_id"],
      ]) {
        const columns = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.results.some(c => c.name === column))
          await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`).run();
      }
      await env.DB.prepare(
        "UPDATE box_wods SET wod_type_id=(SELECT wt.id FROM wod_types wt JOIN box_wod_types bt ON lower(bt.name)=lower(wt.name) WHERE bt.id=box_wods.type_id) WHERE wod_type_id IS NULL"
      ).run();
    });
    await runMigration("v45-default-wod-type", async () => {
      // Type non précisé = type par défaut (le premier de la liste) : WOD de box, WOD de programme et séances
      // enregistrés sans type le reçoivent.
      const first = await env.DB.prepare("SELECT id FROM wod_types ORDER BY sort_order,name LIMIT 1").first();
      if (!first) return;
      await env.DB.batch(
        [
          "UPDATE box_wods SET wod_type_id=? WHERE wod_type_id IS NULL",
          "UPDATE program_wods SET type_id=? WHERE type_id IS NULL AND name<>'__AUTRES__'",
          "UPDATE training_sessions SET type_id=? WHERE type_id IS NULL",
        ].map(sql => env.DB.prepare(sql).bind(first.id))
      );
    });
    await runMigration("v46-movement-categories", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(movement_catalog)").all();
      if (!columns.results.some(c => c.name === "category"))
        await env.DB.prepare("ALTER TABLE movement_catalog ADD COLUMN category TEXT").run();
    });
    await runMigration("v47-personal-api-keys", async () => {
      await env.DB.batch([
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS api_keys (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          prefix TEXT NOT NULL UNIQUE,
          key_hash TEXT NOT NULL,
          permissions TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          last_used_at INTEGER,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER,
          rate_window INTEGER NOT NULL DEFAULT -1,
          rate_count INTEGER NOT NULL DEFAULT 0
        )`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS api_keys_user_created ON api_keys(user_id,created_at DESC,id)"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS api_user_rates (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          rate_window INTEGER NOT NULL,
          rate_count INTEGER NOT NULL
        )`),
        env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS api_keys_count_user_rate
          AFTER UPDATE OF rate_count ON api_keys
          BEGIN
            INSERT INTO api_user_rates(user_id,rate_window,rate_count)
            VALUES(NEW.user_id,NEW.rate_window,1)
            ON CONFLICT(user_id) DO UPDATE SET
              rate_count=CASE WHEN rate_window=NEW.rate_window THEN rate_count+1 ELSE 1 END,
              rate_window=NEW.rate_window;
          END`),
      ]);
    });
    await runMigration("v48-session-edit-version", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(training_sessions)").all();
      if (!columns.results.some(column => column.name === "edit_version")) {
        try {
          await env.DB.prepare("ALTER TABLE training_sessions ADD COLUMN edit_version TEXT NOT NULL DEFAULT ''").run();
        } catch (error) {
          if (!String(error.message).includes("duplicate column name: edit_version")) throw error;
        }
      }
      await env.DB.batch([
        env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS training_sessions_initial_edit_version
          AFTER INSERT ON training_sessions WHEN NEW.edit_version=''
          BEGIN
            UPDATE training_sessions SET edit_version=lower(hex(randomblob(16))) WHERE id=NEW.id;
          END`),
        env.DB.prepare("UPDATE training_sessions SET edit_version=lower(hex(randomblob(16))) WHERE edit_version=''"),
      ]);
    });
    await runMigration("v49-weekly-plan-versions", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(weekly_plans)").all();
      if (!columns.results.some(column => column.name === "plan_version")) {
        try {
          await env.DB.prepare("ALTER TABLE weekly_plans ADD COLUMN plan_version TEXT NOT NULL DEFAULT ''").run();
        } catch (error) {
          if (!String(error.message).includes("duplicate column name: plan_version")) throw error;
        }
      }
      await env.DB.batch([
        env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS weekly_plans_initial_version
          AFTER INSERT ON weekly_plans WHEN NEW.plan_version=''
          BEGIN
            UPDATE weekly_plans SET plan_version=lower(hex(randomblob(16)))
            WHERE user_id=NEW.user_id AND week_start=NEW.week_start AND wod_id=NEW.wod_id;
          END`),
        env.DB.prepare("UPDATE weekly_plans SET plan_version=lower(hex(randomblob(16))) WHERE plan_version=''"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS weekly_plan_requests (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          request_id TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          attempt_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          outcome TEXT NOT NULL,
          PRIMARY KEY(user_id,request_id)
        )`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS weekly_plan_requests_expiry ON weekly_plan_requests(expires_at)"),
      ]);
    });
    await runMigration("v50-pr-edit-versions", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(personal_records)").all();
      if (!columns.results.some(column => column.name === "edit_version")) {
        try {
          await env.DB.prepare("ALTER TABLE personal_records ADD COLUMN edit_version TEXT NOT NULL DEFAULT ''").run();
        } catch (error) {
          if (!String(error.message).includes("duplicate column name: edit_version")) throw error;
        }
      }
      await env.DB.batch([
        env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS personal_records_initial_edit_version
          AFTER INSERT ON personal_records WHEN NEW.edit_version=''
          BEGIN
            UPDATE personal_records SET edit_version=lower(hex(randomblob(16))) WHERE id=NEW.id AND user_id=NEW.user_id;
          END`),
        env.DB.prepare("UPDATE personal_records SET edit_version=lower(hex(randomblob(16))) WHERE edit_version=''"),
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS pr_api_requests (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          request_id TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          attempt_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          outcome TEXT NOT NULL,
          detail TEXT,
          pr_id TEXT NOT NULL,
          PRIMARY KEY(user_id,request_id)
        )`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS pr_api_requests_expiry ON pr_api_requests(expires_at)"),
      ]);
    });
    await runMigration("v51-cardio-intensity", async () => {
      const tables = [
        [
          "training_sessions",
          [
            [
              "cardio_intensity",
              "cardio_intensity IS NULL OR (typeof(cardio_intensity)='integer' AND cardio_intensity BETWEEN 0 AND 4)",
            ],
          ],
        ],
        [
          "programs",
          [
            [
              "weekly_cardio_target_min",
              "weekly_cardio_target_min IS NULL OR (typeof(weekly_cardio_target_min)='integer' AND weekly_cardio_target_min>=0)",
            ],
            [
              "weekly_cardio_target_max",
              "weekly_cardio_target_max IS NULL OR (typeof(weekly_cardio_target_max)='integer' AND weekly_cardio_target_max>=0 AND (weekly_cardio_target_min IS NULL OR weekly_cardio_target_min<=weekly_cardio_target_max))",
            ],
          ],
        ],
      ];
      for (const [table, fields] of tables) {
        const {results} = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
        for (const [field, check] of fields) {
          if (results.some(column => column.name === field)) continue;
          try {
            await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${field} INTEGER CHECK (${check})`).run();
          } catch (error) {
            if (!String(error.message).includes("duplicate column name: " + field)) throw error;
          }
        }
      }
    });
    await runMigration("v52-external-wod-programming", async () => {
      for (const [table, field, type] of [
        ["programs", "coaching_instructions", "TEXT"],
        ["weekly_wod_programming", "edit_version", "TEXT NOT NULL DEFAULT '" + LEGACY_WOD_VERSION + "'"],
        ["daily_wods", "edit_version", "TEXT NOT NULL DEFAULT '" + LEGACY_WOD_VERSION + "'"],
      ]) {
        const {results} = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
        if (results.some(column => column.name === field)) continue;
        try {
          await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${field} ${type}`).run();
        } catch (error) {
          if (!String(error.message).includes("duplicate column name: " + field)) throw error;
        }
      }
      const triggers = [
        ["weekly_wod_programming", "wod_id=NEW.wod_id AND week_start=NEW.week_start", "content,blocks,week_start"],
        ["daily_wods", "id=NEW.id", "wod_date,title,content,blocks,chrono,movement_ids,options,score_type"],
      ].flatMap(([table, where, fields]) => [
        env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS ${table}_initial_wod_version AFTER INSERT ON ${table}
          WHEN NEW.edit_version='${LEGACY_WOD_VERSION}'
          BEGIN UPDATE ${table} SET edit_version=lower(hex(randomblob(16))) WHERE ${where}; END`),
        env.DB.prepare(`CREATE TRIGGER IF NOT EXISTS ${table}_changed_wod_version AFTER UPDATE OF ${fields} ON ${table}
          WHEN NEW.edit_version=OLD.edit_version
          BEGIN UPDATE ${table} SET edit_version=lower(hex(randomblob(16))) WHERE ${where}; END`),
      ]);
      await env.DB.batch([
        ...triggers,
        env.DB.prepare(`CREATE TABLE IF NOT EXISTS wod_api_requests (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          request_id TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          version TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          PRIMARY KEY(user_id,request_id)
        )`),
        env.DB.prepare("CREATE INDEX IF NOT EXISTS wod_api_requests_expiry ON wod_api_requests(expires_at)"),
        env.DB.prepare("INSERT OR IGNORE INTO app_settings(key,value) VALUES('wod_preview_signing',?)").bind(
          b64(crypto.getRandomValues(new Uint8Array(32)))
        ),
      ]);
    });
    await runMigration("v53-program-edit-archives", async () => {
      for (const table of ["program_wods", "program_movements"]) {
        const {results} = await env.DB.prepare("PRAGMA table_info(" + table + ")").all();
        if (!results.some(column => column.name === "archived"))
          await env.DB.prepare("ALTER TABLE " + table + " ADD COLUMN archived INTEGER NOT NULL DEFAULT 0").run();
      }
    });
    await runMigration("v59-detailed-session-results", async () => {
      const {results} = await env.DB.prepare("PRAGMA table_info(training_sessions)").all();
      if (!results.some(column => column.name === "detailed_result")) {
        try {
          await env.DB.prepare(
            "ALTER TABLE training_sessions ADD COLUMN detailed_result TEXT CHECK(detailed_result IS NULL OR json_valid(detailed_result))"
          ).run();
        } catch (error) {
          if (!String(error.message).includes("duplicate column name: detailed_result")) throw error;
        }
      }
    });
    await runMigration("v60-nutrition-reminders", async () => {
      await env.DB.batch([
        env.DB.prepare(
          "CREATE TABLE IF NOT EXISTS nutrition_reminder_settings (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, days INTEGER NOT NULL DEFAULT 0, hour INTEGER NOT NULL DEFAULT 21, enabled INTEGER NOT NULL DEFAULT 0, last_sent_on TEXT)"
        ),
        env.DB.prepare(
          "CREATE INDEX IF NOT EXISTS nutrition_reminders_hour ON nutrition_reminder_settings(hour,last_sent_on) WHERE enabled=1"
        ),
      ]);
    });
    await runMigration("v61-profile-height", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all();
      if (!columns.results.some(c => c.name === "height_cm"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN height_cm INTEGER").run();
    });
    await runMigration("v62-member-access", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(users)").all();
      if (!columns.results.some(c => c.name === "is_ai"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN is_ai INTEGER NOT NULL DEFAULT 0").run();
      if (!columns.results.some(c => c.name === "is_premium"))
        await env.DB.prepare("ALTER TABLE users ADD COLUMN is_premium INTEGER NOT NULL DEFAULT 0").run();
    });
    await runMigration("v63-default-wod-type", async () => {
      const columns = await env.DB.prepare("PRAGMA table_info(wod_types)").all();
      if (!columns.results.some(c => c.name === "is_default"))
        await env.DB.prepare("ALTER TABLE wod_types ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0").run();
      await env.DB.prepare(
        "UPDATE wod_types SET is_default=1 WHERE id=(SELECT id FROM wod_types ORDER BY sort_order,name LIMIT 1) AND NOT EXISTS(SELECT 1 FROM wod_types WHERE is_default=1)"
      ).run();
    });
  })().catch(err => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}

const defaultWodTypeStatements = (e, boxId) =>
  DEFAULT_WOD_TYPES.map((name, i) =>
    e.DB.prepare("INSERT OR IGNORE INTO box_wod_types(id,box_id,name,sort_order) VALUES(?,?,?,?)").bind(
      crypto.randomUUID(),
      boxId,
      name,
      i
    )
  );
