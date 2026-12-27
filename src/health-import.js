import {memberAccess} from "./auth.js";
import {googleWeight, healthAccess, points, sleepPoints} from "./google-health.js";
import {midnight, shift, localDay} from "../public/js/energy-model.js";
export {midnight, shift, localDay};
const iso = t => new Date(t).toISOString();
// En cas d’échec de rollUp, ne conserver que la moyenne du quart d’heure.
async function cardiacSamples(access, from, until) {
  const rows = await points(access, "heart-rate", iso(from), iso(until), true);
  const bins = new Map(),
    seen = new Set();
  for (const {heartRate} of rows) {
    const t = Date.parse(heartRate?.sampleTime?.physicalTime),
      hr = Number(heartRate?.beatsPerMinute);
    if (!(t >= from && t < until && hr > 0) || seen.has(t)) continue;
    seen.add(t);
    const key = Math.floor(t / 900000) * 900000;
    const bin = bins.get(key) || {sum: 0, count: 0};
    bin.sum += hr;
    bin.count++;
    bins.set(key, bin);
  }
  if (rows.length && !bins.size) throw new Error("heart-rate format");
  return Array.from(bins, ([key, v]) => ({startTime: iso(key), heartRate: {beatsPerMinuteAvg: v.sum / v.count}}));
}
export async function collect(access, start, end) {
  const days = {};
  for (let d = start; d < end; d = shift(d, 1)) days[d] = {hr: {}, steps: {}, sleep: []};
  const a = midnight(start),
    b = midnight(end);
  const types = ["heart-rate", "steps", "sleep", "daily-resting-heart-rate", "daily-heart-rate-variability"];
  const keys = ["hr", "steps", "sleep", "rest", "hrv"];
  const status = await Promise.allSettled(
    types.map(async type => {
      const daily = type.startsWith("daily");
      let rows;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          if (type === "heart-rate") {
            rows = [];
            for (const d of Object.keys(days)) {
              const from = midnight(d),
                until = midnight(shift(d, 1));
              rows.push(
                ...(attempt
                  ? await cardiacSamples(access, from, until)
                  : await points(access, type, iso(from), iso(until)))
              );
            }
          } else if (type === "sleep") rows = await sleepPoints(access, iso(a), iso(b));
          else rows = await points(access, type, daily ? start : iso(a), daily ? end : iso(b));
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
            const minutes = s.summary?.minutesAsleep == null ? NaN : Number(s.summary.minutesAsleep);
            entry.sleep.push([
              from,
              to,
              Number.isFinite(minutes) ? Math.min(minutes, (to - from) / 60000) : null,
              ...(s.metadata?.mainSleep === true ? [true] : []),
            ]);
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
  if (status.every(v => v.status === "rejected")) throw status[0].reason;
  status.forEach((v, i) => {
    if (v.status === "fulfilled") return;
    for (const entry of Object.values(days)) {
      (entry.missing ??= []).push(keys[i]);
      delete entry[keys[i]];
    }
  });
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
  const member = await e.DB.prepare("SELECT email,is_premium FROM users WHERE id=? AND is_active=1").bind(id).first();
  if (!member || !memberAccess(e, member).is_premium) return;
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
    const [days] = await Promise.all([
      collect(auth.access, job.cursor, end),
      end > localDay(Date.now()) ? googleWeight(e, id, auth) : null,
    ]);
    stage = "Enregistrement";
    if (days[job.cursor].missing) {
      const previous = await sql(
        "SELECT day,payload FROM energy_days WHERE user_id=? AND day>=? AND day<?",
        job.cursor,
        end
      ).all();
      for (const row of previous.results) {
        const old = JSON.parse(row.payload);
        for (const key of days[row.day].missing) if (old[key] != null) days[row.day][key] = old[key];
      }
    }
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
