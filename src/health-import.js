import {healthAccess, points} from "./google-health.js";
const paris = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const localDay = t => paris.format(t);
export const shift = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
export function midnight(day) {
  const t = Date.parse(day);
  return localDay(t - 7200000) === day ? t - 7200000 : t - 3600000;
}
const iso = t => new Date(t).toISOString();
export async function collect(access, start, end) {
  const days = {};
  for (let d = start; d < end; d = shift(d, 1)) days[d] = {hr: {}, steps: {}, sleep: []};
  const a = midnight(start),
    b = midnight(end);
  await Promise.all(
    ["heart-rate", "steps", "sleep", "daily-resting-heart-rate", "daily-heart-rate-variability"].map(async type => {
      const daily = type.startsWith("daily");
      let rows;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          rows = await points(access, type, daily ? start : iso(a), daily ? end : iso(b));
          break;
        } catch (err) {
          if (attempt || / 4\d\d$/.test(err.message))
            throw new Error(/^[-a-z]+ (\d{3}|pagination)$/.test(err.message) ? err.message : type + " réseau");
        }
      }
      for (const p of rows) {
        if (daily) {
          const x = p.dailyRestingHeartRate || p.dailyHeartRateVariability;
          if (!x?.date) throw new Error(type + " format");
          const {year, month, day} = x.date;
          const entry = days[typeof x.date === "string" ? x.date : iso(Date.UTC(year, month - 1, day)).slice(0, 10)];
          const v = Number(x.beatsPerMinute ?? x.averageHeartRateVariabilityMilliseconds);
          if (entry && v > 0) entry[p.dailyRestingHeartRate ? "rest" : "hrv"] = v;
        } else if (type === "sleep") {
          if (!p.sleep?.interval?.endTime) throw new Error(type + " format");
          const s = p.sleep,
            from = Date.parse(s.interval.startTime),
            to = Date.parse(s.interval.endTime);
          const entry = days[localDay(to)];
          if (entry && from < to && to - from <= 86400000) {
            const minutes = Number(s.summary?.minutesAsleep);
            entry.sleep.push([from, to, Number.isFinite(minutes) ? Math.min(minutes, (to - from) / 60000) : null]);
          }
        } else {
          if (!Number.isFinite(Date.parse(p.startTime))) throw new Error(type + " format");
          const t = Date.parse(p.startTime),
            entry = days[localDay(t)];
          const v = Number(p.heartRate?.beatsPerMinuteAvg ?? p.steps?.countSum);
          if (entry && Number.isFinite(v) && (type === "steps" ? v >= 0 : v > 0))
            entry[type === "steps" ? "steps" : "hr"][t] = Math.round(v);
        }
      }
    })
  );
  return days;
}
export async function importHealth(e) {
  const id = e.ENERGY_OWNER_USER_ID?.trim(),
    db = e.HEALTH_DB;
  if (!id || !db || db === e.DB) return;
  const sql = (q, ...args) => db.prepare(q).bind(id, ...args);
  const job = await sql(
    "SELECT * FROM energy_import WHERE user_id=? AND error IS NULL AND locked<?",
    Date.now()
  ).first();
  if (!job) return;
  if (job.cursor >= job.until_day) {
    if (job.automatic && new Date().getUTCMinutes() === 0) {
      const today = localDay(Date.now());
      await db
        .prepare("UPDATE energy_import SET cursor=?,until_day=? WHERE user_id=? AND cursor>=until_day")
        .bind(shift(today, -1), shift(today, 1), id)
        .run();
    }
    return;
  }
  const lock = Date.now() + 180000;
  const claimed = await db
    .prepare("UPDATE energy_import SET locked=? WHERE user_id=? AND cursor=? AND locked=?")
    .bind(lock, id, job.cursor, job.locked)
    .run();
  if (!claimed.meta.changes) return;
  const finish = (cursor, error) =>
    db
      .prepare("UPDATE energy_import SET cursor=?,locked=0,error=? WHERE user_id=? AND locked=?")
      .bind(cursor, error, id, lock);
  let stage = "Connexion";
  try {
    const auth = await healthAccess(e, id);
    if (!auth) throw new Error("OAuth");
    const end = [job.until_day, shift(job.cursor, 5)].sort()[0];
    stage = "Lecture";
    const days = await collect(auth.access, job.cursor, end);
    stage = "Enregistrement";
    await db.batch([
      ...Object.entries(days).map(([day, data]) =>
        db
          .prepare(
            "INSERT OR REPLACE INTO energy_days(user_id,day,payload,synced) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM google_health g JOIN energy_import i ON g.user_id=i.user_id WHERE g.user_id=? AND g.connected_at=? AND i.locked=?)"
          )
          .bind(id, day, JSON.stringify(data), Date.now(), id, auth.connected, lock)
      ),
      finish(end, null),
    ]);
  } catch (err) {
    await finish(
      job.cursor,
      /^(OAuth|[a-z-]+ (\d{3}|pagination|réseau|format))$/.test(err.message) ? err.message : stage
    ).run();
  }
}
