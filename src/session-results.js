import {
  RESULT_TYPES,
  RESULT_FORMATS,
  RESULT_EFFORTS,
  RESULT_PAIN,
  RESULT_TECHNIQUE,
  TEAM_UNITS,
  RESULT_LIMITS,
  SET_FIELDS,
  SCORE_FIELDS,
  resultSetFields,
  resultRoundFields,
  resultScoreFields,
  roundScoreUnits,
  sessionResultOneRms,
  summarizeSessionResult,
} from "../public/js/session-result-data.js";

const RESULT_ID = /^[\w-]{1,64}$/;
const MAX_TEXT = 65536;
class ResultInputError extends Error {}
const fail = message => {
  throw new ResultInputError(message);
};
function fields(value, allowed, label) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !allowed.includes(key))
  )
    fail(`${label} invalide.`);
  return value;
}
function list(value, max, label) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) fail(`${label} invalide ou trop longue.`);
  return value;
}
const compact = value => Object.fromEntries(Object.entries(value).filter(([, val]) => val != null && val !== ""));
function text(value, max, label) {
  if (value == null) return null;
  if (typeof value !== "string" || value.length > max) fail(`${label} invalide.`);
  return value.trim();
}
function choice(value, choices, label) {
  if (value == null) return null;
  if (typeof value !== "string" || !Object.hasOwn(choices, value)) fail(`${label} invalide.`);
  return value;
}
function number(value, {max, step, label}, min = 0) {
  if (value == null) return null;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    Math.abs(value / step - Math.round(value / step)) > 1e-7
  )
    fail(`${label} invalide.`);
  return value;
}
function quantities(raw, allowed, config, label) {
  const value = fields(raw, allowed, label);
  return compact(Object.fromEntries(allowed.map(key => [key, number(value[key], config[key])])));
}
const timing = label => ({max: 86400, step: 1, label});
const blockFields = ["type", "label", "format", "duration_seconds", "time_cap_seconds", "score", "movements"];
const movementFields = [
  "movement_id",
  "movement_name",
  "measurement_method",
  "category",
  "replaces_movement_id",
  "replaced_movement_name",
  "sets",
  "per_round",
  "rpe",
  "technique",
];

export const storedSessionResult = value => (value ? JSON.parse(value) : null);
export const resultMovementIds = result => [
  ...new Set((result?.blocks || []).flatMap(block => block.movements.map(movement => movement.movement_id))),
];

export async function detailedFocus(db, result, programId, wodId, anyMovement) {
  const actual = new Map(
      (result?.blocks || []).flatMap(block => block.movements.map(m => [m.movement_id, m.movement_name]))
    ),
    focus = {movement_ids: [], catalog_movement_ids: []};
  if (!actual.size) return focus;
  if (anyMovement === undefined) {
    const wod = await db
      .prepare("SELECT name FROM program_wods WHERE id=? AND program_id=?")
      .bind(wodId, programId)
      .first();
    anyMovement = wod?.name === "__AUTRES__";
  }
  const program = anyMovement
    ? []
    : (
        await db
          .prepare("SELECT id,name,catalog_movement_id,archived FROM program_movements WHERE program_id=?")
          .bind(programId)
          .all()
      ).results;
  const extra = program.length
    ? new Set(
        (
          await db.prepare("SELECT catalog_movement_id FROM program_wod_movements WHERE wod_id=?").bind(wodId).all()
        ).results.map(row => row.catalog_movement_id)
      )
    : null;
  for (const [id, name] of actual) {
    if (!extra) focus.catalog_movement_ids.push(id);
    else {
      const match = program.find(
        m => !m.archived && (m.catalog_movement_id === id || m.name.trim().toLowerCase() === name.trim().toLowerCase())
      );
      if (match) focus.movement_ids.push(match.id);
      else if (extra.has(id)) focus.catalog_movement_ids.push(id);
    }
  }
  return focus;
}

// Conserve les cases ajoutées ou décochées manuellement quand les résultats changent.
export function mergeDetailedFocus(key, stored, before, after, overrides = {}) {
  const prior = new Set(before[key]),
    saved = new Set(stored),
    next = new Set(after[key]);
  for (const id of new Set([...saved, ...prior])) {
    const manual = Object.hasOwn(overrides, id) || saved.has(id) !== prior.has(id);
    if (manual) {
      if (saved.has(id)) next.add(id);
      else next.delete(id);
    }
  }
  return [...next];
}

const focusKeys = ["movement_ids", "catalog_movement_ids"];
function normalizeFocusOverrides(input) {
  const source = fields(input, focusKeys, "Choix de Focus mouvements"),
    result = {};
  for (const key of focusKeys) {
    if (source[key] == null) continue;
    const choices = Object.entries(fields(source[key], Object.keys(source[key]), "Choix de Focus mouvements"));
    if (choices.length > 200 || choices.some(([id, checked]) => !RESULT_ID.test(id) || typeof checked !== "boolean"))
      fail("Choix de Focus mouvements invalide.");
    if (choices.length) result[key] = Object.fromEntries(choices);
  }
  return Object.keys(result).length ? result : null;
}

export async function validateSessionResult(db, input, previous = null) {
  if (input == null) return {value: input};
  try {
    if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_TEXT)
      fail("Le résultat détaillé est trop volumineux.");
    fields(input, ["version", "blocks", "feeling", "focus_overrides"], "Résultat détaillé");
    if (input.version != null && input.version !== 1) fail("Version de résultat détaillé non prise en charge.");
    const blocks = list(input.blocks, RESULT_LIMITS.blocks, "Liste des blocs"),
      ids = new Set();
    let movementCount = 0,
      setCount = 0;
    for (const block of blocks) {
      fields(block, blockFields, "Bloc");
      for (const move of list(block.movements, RESULT_LIMITS.movements, "Liste des mouvements")) {
        fields(move, movementFields, "Mouvement");
        movementCount++;
        setCount += list(move.sets, RESULT_LIMITS.setsPerMovement, "Liste des séries").length;
        for (const id of [move.movement_id, move.replaces_movement_id].filter(id => id != null)) {
          if (typeof id !== "string" || !RESULT_ID.test(id)) fail("Identifiant de mouvement invalide.");
          ids.add(id);
        }
        if (!move.movement_id) fail("Choisis un mouvement du catalogue.");
      }
    }
    if (movementCount > RESULT_LIMITS.movements || setCount > RESULT_LIMITS.sets)
      fail("Trop de mouvements ou de séries.");
    const references = ids.size
      ? (
          await db
            .prepare(
              "SELECT id,name,measurement_method,category FROM movement_catalog WHERE id IN (SELECT value FROM json_each(?))"
            )
            .bind(JSON.stringify([...ids]))
            .all()
        ).results
      : [];
    const catalog = new Map(references.map(m => [m.id, m]));
    // Un mouvement retiré du catalogue reste affichable et éditable dans la séance qui en contient déjà l’empreinte.
    for (const block of previous?.blocks || []) {
      for (const move of block.movements) {
        if (!catalog.has(move.movement_id))
          catalog.set(move.movement_id, {
            name: move.movement_name,
            category: move.category,
            measurement_method: move.measurement_method,
          });
        if (move.replaces_movement_id && !catalog.has(move.replaces_movement_id))
          catalog.set(move.replaces_movement_id, {name: move.replaced_movement_name});
      }
    }
    if ([...ids].some(id => !catalog.has(id))) fail("Mouvement introuvable dans le catalogue.");
    const result = {version: 1, blocks: blocks.map(block => normalizeBlock(block, catalog))};
    if (input.feeling != null) {
      const f = fields(input.feeling, ["effort", "pain", "pain_location", "comment"], "Ressenti");
      const feeling = compact({
        effort: choice(f.effort, RESULT_EFFORTS, "Ressenti"),
        pain: choice(f.pain, RESULT_PAIN, "Douleur"),
        pain_location: text(f.pain_location, 240, "Localisation"),
        comment: text(f.comment, 1500, "Commentaire complémentaire"),
      });
      if (Object.keys(feeling).length) result.feeling = feeling;
    }
    const overrides =
      input.focus_overrides === undefined
        ? previous?.focus_overrides
        : input.focus_overrides === null
          ? null
          : normalizeFocusOverrides(input.focus_overrides);
    if (overrides) result.focus_overrides = overrides;
    return {value: result.blocks.length || result.feeling ? result : null};
  } catch (error) {
    if (error instanceof ResultInputError) return {error: error.message};
    throw error;
  }
}

function normalizeBlock(block, catalog) {
  const type = choice(block.type, RESULT_TYPES, "Type de bloc");
  if (!type) fail("Choisis un type de bloc.");
  const format = choice(block.format, RESULT_FORMATS, "Format du bloc"),
    settings = compact({
      type,
      label: text(block.label, 100, "Nom du bloc"),
      format,
      duration_seconds: number(block.duration_seconds, timing("Durée du bloc"), 1),
      time_cap_seconds: number(block.time_cap_seconds, timing("Time cap"), 1),
    }),
    movements = (block.movements || []).map(move => normalizeMovement(move, settings, catalog)),
    result = {...settings, movements};
  if (block.score == null) return result;
  const scoreFields = resultScoreFields(result),
    teamFields = type === "team" ? ["team_unit", "individual_contribution"] : [],
    rawScore = fields(block.score, [...scoreFields, ...teamFields], "Score du bloc"),
    score = compact({
      ...Object.fromEntries(scoreFields.map(key => [key, number(rawScore[key], SCORE_FIELDS[key])])),
      team_unit: choice(rawScore.team_unit, TEAM_UNITS, "Unité du score collectif"),
      individual_contribution: text(rawScore.individual_contribution, 500, "Contribution individuelle"),
    });
  const units = format === "amrap" ? roundScoreUnits(result) : null;
  if (units && score.extra_reps >= units.reduce((sum, n) => sum + n, 0))
    fail("Les répétitions supplémentaires doivent tenir dans un tour incomplet.");
  if (score.time_seconds != null && score.progress_reps != null)
    fail("Indique soit le temps réalisé, soit les répétitions au time cap.");
  if (score.reps != null && (score.time_seconds != null || score.progress_reps != null))
    fail("Indique un seul score de Metcon en temps ou en répétitions.");
  if (settings.time_cap_seconds != null && score.time_seconds > settings.time_cap_seconds)
    fail("Le temps réalisé dépasse le time cap.");
  if (settings.duration_seconds != null && score.validated_minutes * 60 > settings.duration_seconds)
    fail("Le nombre de minutes validées dépasse la durée du bloc.");
  if (Object.keys(score).length) result.score = score;
  return result;
}

function normalizeMovement(move, block, catalog) {
  const entry = catalog.get(move.movement_id),
    allowed = resultSetFields(block.type, entry),
    sets = (move.sets || [])
      .map(set => quantities(set, allowed, SET_FIELDS, "Série"))
      .filter(set => Object.keys(set).length);
  if (sets.some(set => set.reps != null && set.unbroken_reps > set.reps))
    fail("Les répétitions unbroken dépassent les répétitions de la série.");
  if (move.per_round != null && block.format !== "amrap") fail("Les quantités par tour sont réservées à l’AMRAP.");
  if (move.rpe != null && !["strength", "weightlifting"].includes(block.type) && entry.category !== "lift")
    fail("RPE de la dernière série incompatible avec le bloc.");
  if (move.technique != null && block.type !== "weightlifting" && entry.category !== "lift")
    fail("La qualité technique est réservée à l’haltérophilie.");
  const replaces = move.replaces_movement_id !== move.movement_id ? move.replaces_movement_id : null,
    perRound =
      move.per_round == null
        ? null
        : quantities(move.per_round, resultRoundFields(block.type, entry), SET_FIELDS, "Quantité par tour");
  return compact({
    movement_id: move.movement_id,
    movement_name: entry.name,
    measurement_method: entry.measurement_method,
    category: entry.category,
    replaces_movement_id: replaces,
    replaced_movement_name: catalog.get(replaces)?.name,
    sets,
    per_round: perRound && Object.keys(perRound).length ? perRound : null,
    rpe: number(move.rpe, {max: 10, step: 0.5, label: "RPE"}, 1),
    technique: choice(move.technique, RESULT_TECHNIQUE, "Qualité technique"),
  });
}

export function sessionResultView(result, records, date) {
  return {
    detailed_result: result,
    detailed_result_summary: result ? summarizeSessionResult(result, sessionResultOneRms(records, date)) : null,
  };
}

export async function sessionsWithResults(db, userId, rows) {
  const results = rows.map(row => storedSessionResult(row.detailed_result)),
    ids = [...new Set(results.flatMap(resultMovementIds))],
    records = ids.length
      ? (
          await db
            .prepare(
              `SELECT pr.movement_id,pr.rep_count,pr.record_date,pr.value,mc.measurement_method
        FROM personal_records pr JOIN movement_catalog mc ON mc.id=pr.movement_id
        WHERE pr.user_id=? AND pr.rep_count=1 AND pr.movement_id IN (SELECT value FROM json_each(?))`
            )
            .bind(userId, JSON.stringify(ids))
            .all()
        ).results
      : [];
  return rows.map((row, i) => ({...row, ...sessionResultView(results[i], records, row.session_date)}));
}
