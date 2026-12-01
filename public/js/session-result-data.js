// Formats de saisie et calculs partagés par l’éditeur et le Worker.
export const WOD_RESULT_TYPES = {
  warmup: "Échauffement",
  technique: "Travail technique - haltéro/gym",
  strength: "Force - renfo - muscu",
  metcon: "Metcon",
  finisher: "Finisher",
};
export const RESULT_TYPES = {
  ...WOD_RESULT_TYPES,
  weightlifting: "Haltérophilie",
  gymnastics: "Gymnastique",
  engine: "Engine / Cardio",
  team: "Team",
  other: "Autre bloc",
};
export const RESULT_FORMATS = {amrap: "AMRAP", for_time: "For Time", emom: "EMOM", other: "Autre format"};
export const RESULT_EFFORTS = {easy: "Facile", moderate: "Modéré", hard: "Difficile", very_hard: "Très dur"};
export const RESULT_PAIN = {none: "Aucune", mild: "Légère", significant: "Importante"};
export const RESULT_TECHNIQUE = {review: "À revoir", correct: "Correcte", fluid: "Fluide"};
export const TEAM_UNITS = {reps: "Répétitions", rounds: "Tours", seconds: "Secondes", kg: "Kg", points: "Points"};
export const RESULT_LIMITS = {blocks: 16, movements: 60, sets: 400, setsPerMovement: 50};
export const SET_FIELDS = {
  reps: {label: "Répétitions", max: 10000, step: 1},
  load_kg: {label: "Charge (kg)", max: 2000, step: 0.01},
  duration_seconds: {label: "Durée (s)", max: 86400, step: 1},
  distance_m: {label: "Distance (m)", max: 1000000, step: 0.1},
  calories: {label: "Calories", max: 10000, step: 1},
  unbroken_reps: {label: "Unbroken", max: 10000, step: 1},
};
export const SCORE_FIELDS = {
  rounds: {label: "Tours complets", max: 1000, step: 1},
  extra_reps: {label: "Répétitions supplémentaires", max: 10000, step: 1},
  time_seconds: {label: "Temps réalisé (s)", max: 86400, step: 1},
  reps: {label: "Répétitions", max: 100000, step: 1},
  progress_reps: {label: "Répétitions au time cap", max: 100000, step: 1},
  validated_minutes: {label: "Minutes validées", max: 1440, step: 1},
  team_value: {label: "Score collectif", max: 1000000, step: 0.01},
};

export function resultSetFields(type, movement) {
  const method = movement?.measurement_method,
    name = movement?.name || "",
    machine = /\b(?:ski\s*erg|bike|vélo|rameur|rowing|rower|airdyne)\b/i.test(name);
  if (method === "distance" || machine)
    return machine ? ["duration_seconds", "distance_m", "calories"] : ["duration_seconds", "distance_m"];
  if (movement?.category === "gym" || type === "gymnastics") return ["reps", "load_kg", "unbroken_reps"];
  if (method === "load" || method === "force") return ["reps", "load_kg"];
  return method === "reps_time" || type === "engine" ? ["reps", "duration_seconds"] : ["reps"];
}
export function resultRoundFields(type, movement) {
  return resultSetFields(type, movement).filter(field => field !== "unbroken_reps" && field !== "duration_seconds");
}
export function resultScoreFields(block) {
  const fields =
    {amrap: ["rounds", "extra_reps"], for_time: ["time_seconds", "progress_reps"], emom: ["validated_minutes"]}[
      block.format
    ] || [];
  if (block.type === "metcon") return [...new Set([...fields, "time_seconds", "reps"])];
  return block.type === "team" ? [...fields, "team_value"] : fields;
}

const rounded = n => Math.round(n * 100) / 100;
const total = numbers => {
  const known = numbers.filter(n => n != null);
  return known.length ? rounded(known.reduce((sum, n) => sum + n, 0)) : null;
};
const max = numbers => {
  const known = numbers.filter(n => n != null);
  return known.length ? Math.max(...known) : null;
};

// Chaque répétition ou calorie compte comme une unité de score. Un tour comprenant une distance ou une
// quantité inconnue permet de calculer ses volumes connus, mais pas d’attribuer le reliquat du score.
export function roundScoreUnits(block) {
  if (!block.movements.length) return null;
  const units = block.movements.map(m => {
    const target = m.per_round;
    if (!target || target.distance_m != null || (target.reps != null && target.calories != null)) return null;
    return target.reps ?? target.calories ?? null;
  });
  return units.every(x => x != null && x > 0) ? units : null;
}

function movementSummary(movement, round, oneRm) {
  const sets = movement.sets || [],
    actual = field => total(sets.map(s => s[field])),
    repeated = field => {
      const amount = movement.per_round?.[field];
      if (!round || amount == null) return null;
      const extra = field === "reps" || field === "calories" ? (round.extra ?? 0) : 0;
      return rounded(amount * round.rounds + extra);
    },
    reps = actual("reps") ?? repeated("reps"),
    repSets = sets.filter(s => s.reps != null),
    tonnage = total(repSets.filter(s => s.load_kg != null).map(s => s.reps * s.load_kg)),
    roundLoad = round && !repSets.length ? movement.per_round?.load_kg : null,
    maxLoad = max([...sets.map(s => s.load_kg), reps > 0 ? roundLoad : null]);
  return {
    movement_id: movement.movement_id,
    movement_name: movement.movement_name,
    sets: sets.length || null,
    reps,
    tonnage_kg: tonnage ?? (reps != null && roundLoad != null ? rounded(reps * roundLoad) : null),
    max_load_kg: maxLoad,
    relative_1rm_pct: oneRm > 0 && maxLoad != null ? rounded((maxLoad / oneRm) * 100) : null,
    duration_seconds: actual("duration_seconds"),
    distance_m: actual("distance_m") ?? repeated("distance_m"),
    calories: actual("calories") ?? repeated("calories"),
    unbroken_reps: max(sets.map(s => s.unbroken_reps)),
  };
}

export function summarizeSessionResult(result, oneRms = new Map()) {
  const byMovement = new Map(),
    blocks = result.blocks.map(block => {
      const score = block.score || {},
        rounds = block.type !== "team" && block.format === "amrap" ? score.rounds : null,
        units = rounds != null ? roundScoreUnits(block) : null;
      let remaining = units ? (score.extra_reps ?? 0) : 0;
      const movements = block.movements.map((movement, i) => {
        const extra = units ? Math.min(units[i], remaining) : null;
        remaining -= extra ?? 0;
        const metrics = movementSummary(
          movement,
          rounds == null ? null : {rounds, extra},
          oneRms.get(movement.movement_id)
        );
        if (!byMovement.has(movement.movement_id)) byMovement.set(movement.movement_id, []);
        byMovement.get(movement.movement_id).push(metrics);
        return metrics;
      });
      return {
        movements,
        score: block.score ?? null,
        scored_units: units && score.extra_reps != null ? rounds * total(units) + score.extra_reps : null,
      };
    }),
    movements = [...byMovement].map(([movementId, rows]) => ({
      movement_id: movementId,
      movement_name: rows[0].movement_name,
      ...Object.fromEntries(
        ["sets", "reps", "tonnage_kg", "duration_seconds", "distance_m", "calories"].map(key => [
          key,
          total(rows.map(row => row[key])),
        ])
      ),
      ...Object.fromEntries(
        ["max_load_kg", "relative_1rm_pct", "unbroken_reps"].map(key => [key, max(rows.map(row => row[key]))])
      ),
    }));
  return {blocks, movements, total_tonnage_kg: total(movements.map(m => m.tonnage_kg))};
}

export function sessionResultOneRms(records, date) {
  const oneRms = new Map();
  for (const record of records) {
    if (record.rep_count !== 1 || record.record_date > date || !["load", "force"].includes(record.measurement_method))
      continue;
    oneRms.set(record.movement_id, Math.max(record.value, oneRms.get(record.movement_id) ?? 0));
  }
  return oneRms;
}

// Une série réellement saisie se compare uniquement au même mouvement et au même RM.
export function sessionRecordCandidates(result, catalog, records) {
  const movements = new Map(catalog.map(movement => [movement.id, movement]));
  const key = (id, reps) => id + ":" + reps;
  const previous = new Map();
  for (const record of records) {
    const id = key(record.movement_id, record.rep_count);
    previous.set(id, Math.max(previous.get(id) || 0, Number(record.value) || 0));
  }
  const candidates = new Map();
  for (const block of result?.blocks || []) {
    for (const movement of block.movements || []) {
      const known = movements.get(movement.movement_id);
      if (!known || !["load", "force"].includes(known.measurement_method)) continue;
      for (const {reps, load_kg} of movement.sets || []) {
        if (!Number.isInteger(reps) || reps < 1 || reps > 20 || !Number.isFinite(load_kg) || load_kg <= 0) continue;
        const id = key(known.id, reps);
        const best = previous.get(id) || 0;
        if (load_kg <= best || load_kg <= (candidates.get(id)?.value || 0)) continue;
        candidates.set(id, {movement_id: known.id, name: known.name, rep_count: reps, value: load_kg, previous: best});
      }
    }
  }
  return [...candidates.values()];
}
