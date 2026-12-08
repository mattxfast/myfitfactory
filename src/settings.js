// Rappels : notification si aucune séance depuis N jours, envoyée à l'heure choisie (heure de Paris).
export const REMINDER_DAYS = [2, 3, 4, 5, 7],
  REMINDER_HOURS = [7, 12, 18, 20],
  NUTRITION_REMINDER_DAYS = [0, 1, 2, 3, 4, 5, 7],
  NUTRITION_REMINDER_HOURS = [18, 19, 20, 21, 22, 23];
// Réglages par défaut définis par un administrateur (table app_settings) : thème et rappels des comptes qui n'ont
// rien choisi. Le thème et les rappels sont propres à chaque compte, quel que soit l'appareil.
export const THEMES = ["light", "dark", "massilia", "massilia2"];
// Interface du compte : complète (« advanced ») ou simplifiée (« simple »).
export const INTERFACES = ["advanced", "simple"];
export async function appDefaults(e) {
  const rows = (
      await e.DB.prepare(
        "SELECT key,value FROM app_settings WHERE key IN ('default_theme','default_reminder_days','default_reminder_hour','default_reminders_enabled')"
      ).all()
    ).results,
    v = Object.fromEntries(rows.map(x => [x.key, x.value]));
  return {
    theme: THEMES.includes(v.default_theme) ? v.default_theme : "dark",
    reminder_days: REMINDER_DAYS.includes(Number(v.default_reminder_days)) ? Number(v.default_reminder_days) : 3,
    reminder_hour: REMINDER_HOURS.includes(Number(v.default_reminder_hour)) ? Number(v.default_reminder_hour) : 18,
    reminders_enabled: v.default_reminders_enabled === "0" ? 0 : 1,
  };
}
