import {googleWeight, ensureWeight} from "./google-health.js";
import {personalEnergy} from "./auth.js";
import {json} from "./http.js";
import {importHealth, midnight, shift, localDay} from "./health-import.js";
import {replay, model, workout} from "../public/js/energy-model.js";
import {sessionResultView, storedSessionResult} from "./session-results.js";
const valid = d =>
  typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && shift(d, 0) === d;
export async function health(r, e, id, prSelect, coach = false, ctx = null) {
  if (!personalEnergy(e, id) || !e.HEALTH_DB || e.HEALTH_DB === e.DB)
    return coach ? {} : json({error: "Introuvable."}, 404);
  const sql = (q, ...args) => e.HEALTH_DB.prepare(q).bind(id, ...args);
  const today = localDay(Date.now()),
    url = new URL(r.url),
    invalid = () => json({error: "Vérifie les dates et les valeurs."}, 400);
  if (!coach && r.method === "GET" && url.searchParams.get("weight") === "1")
    return json({weight: await googleWeight(e, id)});
  const job = await sql("SELECT cursor,until_day,error,automatic,coach FROM energy_import WHERE user_id=?").first();
  if (!coach && r.method === "GET" && url.searchParams.get("settings") === "1") {
    const {synced} = await sql("SELECT max(synced) synced FROM energy_days WHERE user_id=?").first();
    return json({today, job, synced});
  }
  if (coach && !job?.coach) return {};
  if (!coach && r.method === "POST") {
    const b = await r.json().catch(() => null);
    if (!b) return invalid();
    if (b.action === "erase") {
      await ensureWeight(e.HEALTH_DB);
      await e.HEALTH_DB.batch([
        sql("DELETE FROM health_weight WHERE user_id=?"),
        sql("DELETE FROM energy_import WHERE user_id=?"),
        sql("DELETE FROM energy_days WHERE user_id=?"),
        sql("DELETE FROM energy_feedback WHERE user_id=?"),
      ]);
    } else if (b.action === "sync" || b.action === "refresh") {
      const quick = b.action === "refresh";
      if (quick) {
        b.from = shift(today, -1);
        b.to = today;
      }
      if (
        !valid(b.from) ||
        !valid(b.to) ||
        b.from > b.to ||
        b.to > today ||
        b.from < shift(b.to, -89) ||
        b.from < "2000-01-01"
      )
        return invalid();
      if (!(await sql("SELECT 1 FROM google_health WHERE user_id=? AND secret IS NOT NULL").first()))
        return json({error: "Connecte Google Health dans Mon compte."}, 409);
      const saved = await sql(
        "INSERT INTO energy_import(user_id,cursor,until_day) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET cursor=excluded.cursor,until_day=excluded.until_day,error=NULL,locked=0 WHERE energy_import.locked<? AND (energy_import.cursor>=energy_import.until_day OR energy_import.error IS NOT NULL)",
        b.from,
        shift(b.to, 1),
        Date.now()
      ).run();
      if (!saved.meta.changes) return json({error: "Synchronisation déjà en cours."}, 409);
      if (quick) {
        if (ctx) ctx.waitUntil(importHealth(e));
        return json({queued: true}, 202);
      }
    } else if (b.action === "options" && typeof b.automatic === "boolean" && typeof b.coach === "boolean") {
      await sql(
        "INSERT INTO energy_import(user_id,cursor,until_day,automatic,coach) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET automatic=excluded.automatic,coach=excluded.coach",
        today,
        today,
        +b.automatic,
        +b.coach
      ).run();
    } else if (
      b.action === "feedback" &&
      valid(b.day) &&
      b.day <= today &&
      b.day >= "2000-01-01" &&
      [b.fatigue, b.stress, b.soreness].every(v => Number.isInteger(v) && v >= 1 && v <= 5)
    ) {
      await sql(
        "INSERT OR REPLACE INTO energy_feedback(user_id,day,fatigue,stress,soreness) VALUES(?,?,?,?,?)",
        b.day,
        b.fatigue,
        b.stress,
        b.soreness
      ).run();
    } else return invalid();
    return json({ok: true});
  }
  if (r.method !== "GET") return invalid();
  const day = coach ? today : url.searchParams.get("day") || today;
  if (!valid(day) || day > today || day < "2000-01-01") return invalid();
  const from = shift(day, -179),
    to = shift(day, 1);
  const [raw, feel, sessions, prs, meta] = await Promise.all([
    sql("SELECT day,payload FROM energy_days WHERE user_id=? AND day BETWEEN ? AND ?", from, to).all(),
    sql(
      "SELECT day,fatigue,stress,soreness FROM energy_feedback WHERE user_id=? AND day BETWEEN ? AND ?",
      from,
      day
    ).all(),
    e.DB.prepare(
      "SELECT session_date,started_at,duration_minutes,cardio_intensity,detailed_result FROM training_sessions WHERE user_id=? AND session_date BETWEEN ? AND ?"
    )
      .bind(id, from, day)
      .all(),
    e.DB.prepare(prSelect + " AND pr.record_date<=? ORDER BY pr.record_date DESC,pr.created_at DESC,pr.id")
      .bind(id, day)
      .all(),
    sql(
      "SELECT max(synced) synced,max(CASE WHEN json_extract(payload,'$.hr')!='{}' OR json_array_length(payload,'$.sleep')>0 THEN day END) latest FROM energy_days WHERE user_id=?"
    ).first(),
  ]);
  const map = {};
  for (let k = from; k <= to; k = shift(k, 1)) map[k] = {day: k, workouts: []};
  const local = !coach && url.searchParams.get("local") === "1";
  if (!local) for (const x of raw.results) Object.assign(map[x.day], JSON.parse(x.payload));
  for (const x of feel.results) map[x.day].feedback = x;
  for (const x of sessions.results) {
    const summary = sessionResultView(
      storedSessionResult(x.detailed_result),
      prs.results,
      x.session_date
    ).detailed_result_summary;
    const w = workout(x, summary);
    if (!Number.isFinite(w.start) || localDay(w.start) !== x.session_date) w.start = null;
    map[x.session_date].workouts.push(w);
  }
  if (local)
    return json({
      series: raw.results,
      days: Object.values(map),
      day,
      today,
      job,
      meta,
      version: model.version,
      until: Math.min(Date.now(), midnight(to)),
    });
  const history = replay(Object.values(map), day, Math.min(Date.now(), midnight(to))).slice(-91, -1);
  const current = history.at(-1);
  if (coach)
    return {
      energy_reserve: {
        version: model.version,
        score: current.score,
        wake: current.wake,
        readiness: current.readiness,
        confidence: current.confidence,
        load7: current.load7,
        factors: current.factors,
        trend: history.slice(-7).map(x => [x.day, x.score]),
        guidance:
          "Estimation de bien-être. Croiser avec le ressenti et la charge. Ne jamais modifier automatiquement le programme.",
      },
    };
  return json({history, today, job, meta, version: model.version});
}
