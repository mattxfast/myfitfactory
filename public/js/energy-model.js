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
export const model = {
  version: "ER 0.1",
  initial: 40,
  sleep: 1.75,
  awake: 0.65,
  quiet: 0.2,
  stress: 0.45,
  work: 2.5,
  gapHours: 24,
};
const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const median = a => {
  const b = a.filter(Number.isFinite).sort((x, y) => x - y);
  return b.length ? (b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2 : null;
};
const sum = a => a.reduce((s, n) => s + n, 0);
const groups = [
  ["Jambes", /squat|lunge|step.up|box jump|thruster|bike|run|wall ball/i],
  ["Chaîne postérieure", /deadlift|clean|snatch|swing|soulevé|row/i],
  ["Poussée", /press|push|jerk|dip|pompe|thruster|handstand/i],
  ["Tirage", /pull|traction|row|muscle.up|rope/i],
  ["Tronc", /sit.up|toes|plank|gainage/i],
];
export function workout(row, summary) {
  const effort = Math.max(0, ...(summary?.movements || []).map(m => m.relative_1rm_pct || 0)) / 100;
  const volume = (summary?.total_tonnage_kg || 0) / 5000;
  const intensity = clamp(Math.max((row.cardio_intensity || 2) / 3, effort + volume * 0.35), 0.4, 1.8);
  const minutes = row.duration_minutes || 0;
  const muscles = groups
    .filter(([, re]) => summary?.movements.some(m => re.test(m.movement_name)))
    .map(([name]) => name);
  return {start: Date.parse(row.started_at), minutes, intensity, muscles};
}
// Rejouer les journées dans l’ordre. Le sommeil est rangé à sa date de fin chez Google.
export function replay(days, selected, now = Date.now(), p = model) {
  let level = null,
    last = null;
  const history = [],
    muscles = {};
  for (const [i, d] of days.entries()) {
    const start = midnight(d.day),
      end = Math.min(now, midnight(shift(d.day, 1)));
    const past = history.slice(-90),
      week = past.slice(-7),
      month = past.slice(-28);
    const baseline = key => median(month.map(x => x[key])) ?? median(past.map(x => x[key]));
    const hrv = baseline("hrv"),
      rest = baseline("rest") || d.rest;
    const need = clamp(baseline("minutes") || 480, 390, 540);
    const debt = sum(week.map(x => (x.minutes == null ? 0 : Math.max(0, need - x.minutes)))) / need;
    const load = sum(week.map(x => x.load));
    const strain = (d.hrv && hrv && d.hrv < 0.85 * hrv ? 1 : 0) + (rest && d.rest > rest + 4 ? 1 : 0);
    const nights = [...(d.sleep || []), ...(days[i + 1]?.sleep || [])].sort((a, b) => a[0] - b[0]);
    const main = nights
      .filter(x => x[1] >= start && x[1] < end && (x[3] === true || x[1] - x[0] >= 3 * 3600000))
      .sort((a, b) => Number(b[3] === true) - Number(a[3] === true) || b[1] - b[0] - (a[1] - a[0]))[0];
    const workouts = d.workouts || [],
      f = d.feedback || {};
    const result = {
      day: d.day,
      minutes: main?.[2] ?? null,
      rest: d.rest,
      hrv: d.hrv,
      load: Math.round(sum(workouts.map(w => w.minutes * w.intensity))),
      sessions: workouts.length,
      wake: null,
      gain: 0,
      spent: 0,
      score: null,
      coverage: 0,
      feedback: f,
    };
    for (const name in muscles) muscles[name] *= 0.55;
    for (const w of workouts)
      for (const name of w.muscles) muscles[name] = (muscles[name] || 0) + w.minutes * w.intensity * 0.55;
    const factors = [];
    if (strain && d.hrv && hrv && d.hrv < 0.85 * hrv) factors.push("Variabilité sous ta référence");
    if (rest && d.rest > rest + 4) factors.push("Pouls au repos supérieur à ta référence");
    if (debt > 0.5) factors.push("Sommeil court sur les sept derniers jours");
    if (load > 240) factors.push("Charge élevée sur sept jours");
    if (main && main[2] != null && main[2] < need - 45) factors.push("Nuit plus courte que le besoin estimé");
    const points = [];
    let measured = 0,
      n = 0,
      quiet = 0,
      previous = null;
    const nearby = [...(days[i - 1]?.workouts || []), ...workouts];
    const empty =
      d.day !== selected &&
      !nights.length &&
      !nearby.length &&
      !Object.keys(d.hr || {}).length &&
      !Object.keys(d.steps || {}).length;
    for (let t = empty ? end : start; t < end; t += 900000) {
      const dt = Math.min(900000, end - t),
        hr = d.hr?.[t],
        steps = d.steps?.[t];
      const sleep = nights.find(([a, b]) => a < t + dt && b > t);
      const session = nearby.find(w => w.start < t + dt && w.start + w.minutes * 60000 > t);
      const observed = !!(sleep || hr || steps > 0);
      const gap = last == null || t - last > p.gapHours * 3600000;
      if (observed) {
        if (gap) {
          level = p.initial;
          result.wake = null;
          result.calibrating = true;
        }
        last = t;
        measured++;
      }
      n++;
      let kind = "Inconnu",
        rate = 0;
      quiet = hr && rest && hr <= rest * 1.15 && steps === 0 && !sleep && !session ? quiet + 1 : 0;
      const motion = clamp((steps || 0) / 900, 0, 1.6);
      const cardio = hr && rest ? clamp((hr / rest - 1.25) * 1.6, 0, 2) : 0;
      if (session) {
        kind = "Séance";
        const fraction = (Math.min(t + dt, session.start + session.minutes * 60000) - Math.max(t, session.start)) / dt;
        rate = -Math.max(p.work * session.intensity * fraction, motion + cardio);
      } else if (sleep) {
        kind = "Sommeil";
        const [a, b, m] = sleep;
        const quality = m == null ? 0.8 : clamp((m * 60000) / (b - a), 0, 1);
        rate =
          (p.sleep *
            quality *
            clamp(1 - debt * 0.07 - load / 2400 - strain * 0.1, 0.45, 1) *
            (Math.min(t + dt, b) - Math.max(t, a))) /
          dt;
      } else if (hr || steps > 0) {
        if (steps > 80) {
          kind = "Activité";
          rate = -p.awake - motion - cardio;
        } else if (quiet >= 2) {
          kind = "Repos probable";
          rate = p.quiet;
        } else if (hr && rest && hr > rest * 1.35 && steps === 0 && f.stress >= 4 && strain) {
          kind = "Stress possible";
          rate = -p.awake - p.stress;
        } else {
          kind = "Éveil";
          rate = -p.awake;
        }
      }
      const before = level;
      if ((observed || session) && level != null && (!gap || observed)) {
        level = clamp(level + (rate * dt) / 900000);
        result.gain += Math.max(0, level - before);
        result.spent += Math.max(0, before - level);
      }
      const value = (observed || (session && !gap)) && level != null ? Math.round(level) : null;
      if (main && main[1] > t && main[1] <= t + dt) result.wake = value;
      if (value != null) {
        previous = result.score;
        result.score = value;
        result.at = t + dt;
      }
      if (d.day === selected)
        points.push({
          t,
          value,
          kind,
          hr,
          steps,
          delta: value == null ? null : Math.round((level - before) * 10) / 10,
          estimated: !observed || (!!sleep && sleep[2] == null),
        });
    }
    if (!measured || end - last > 7200000) result.score = null;
    result.coverage = Math.round((100 * measured) / (n || 1));
    result.confidence = !measured
      ? "Indisponible"
      : result.coverage < 50 || result.calibrating || month.filter(x => x.coverage > 50).length < 7
        ? "Faible"
        : result.coverage >= 85 && d.hrv && d.rest && main
          ? "Élevée"
          : "Modérée";
    result.spent = Math.round(result.spent);
    result.gain = Math.round(result.gain);
    result.readiness =
      result.score == null
        ? null
        : Math.round(clamp(result.score - load / 40 - strain * 4 - Math.max(0, (f.fatigue || 0) - 2) * 4));
    if (d.day === selected)
      Object.assign(result, {
        points,
        factors,
        need,
        load7: Math.round(load),
        muscles: Object.fromEntries(
          Object.entries(muscles)
            .filter(([, v]) => v >= 1)
            .map(([k, v]) => [k, Math.round(clamp(100 - v - (f.soreness || 0) * 3))])
        ),
        trend: previous == null || result.score == null ? null : result.score - previous,
      });
    history.push(result);
  }
  return history;
}
