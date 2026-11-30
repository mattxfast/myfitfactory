import {RESULT_LIMITS, resultRoundFields, resultSetFields} from "./session-result-data.js";

const normalize = text =>
  String(text ?? "")
    .trim()
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase();
const blockTypes = {
  force: "strength",
  strength: "strength",
  halterophilie: "weightlifting",
  weightlifting: "weightlifting",
  gymnastique: "gymnastics",
  gymnastics: "gymnastics",
  metcon: "metcon",
  engine: "engine",
  cardio: "engine",
  team: "team",
  echauffement: "other",
  warmup: "other",
  technique: "other",
  skill: "other",
  finisher: "other",
  retour_au_calme: "other",
};
const number = value => Number(value.replace(",", "."));
function blockOptions(part) {
  const formatLine = normalize(part.format || String(part.text || "").split("\n")[0]),
    type = Object.hasOwn(blockTypes, normalize(part.type)) ? blockTypes[normalize(part.type)] : null;
  if (!type) return null;
  const amrap = /^amrap\b(?:\s+(\d+)\s*min\b)?/.exec(formatLine),
    emom = /^emom\b(?:\s+(\d+)\s*min\b)?/.exec(formatLine),
    forTime = /^for time\b/.test(formatLine),
    cap = /\b(?:time cap|cap)\s*[:=]?\s*(\d+)\s*min\b/.exec(formatLine),
    mins = /(?:^|·)\s*(\d+)\s*min\s*(?:·|$)/.exec(formatLine),
    duration = part.duree_min ?? Number(amrap?.[1] || emom?.[1] || mins?.[1]),
    timeCap = part.time_cap_min ?? Number(cap?.[1]);
  return {
    type,
    label: String(part.label || "").slice(0, 100),
    format: amrap ? "amrap" : emom ? "emom" : forTime ? "for_time" : "",
    duration_seconds: Number.isInteger(duration) && duration > 0 && duration <= 1440 ? duration * 60 : null,
    time_cap_seconds: Number.isInteger(timeCap) && timeCap > 0 && timeCap <= 1440 ? timeCap * 60 : null,
  };
}

function fromBullet(line, names) {
  const text = line.trim();
  const [item, charge, ...rest] = text.replace(/^[•\-–]\s+/, "").split(/\s+@\s+/);
  if (rest.length) return null;
  const key = normalize(item);
  for (const name of names) {
    if (key === name) return {name, reps: "", charge};
    if (!key.endsWith(" " + name)) continue;
    const reps = key.slice(0, -name.length).trim();
    // Une puce du format généré associe une quantité simple à un nom exact du catalogue.
    if (/^(?:\d+\s*[x×]\s*\d+|\d+\s*(?:reps?\.?|cal|m)?)$/.test(reps)) return {name, reps, charge};
  }
  return null;
}

function makeMove(entry, reps, charge, block) {
  const allowed = resultSetFields(block.type, entry),
    sequence = /^(\d+)\s*[x×]\s*(\d+)$/.exec(reps),
    simple = /^(\d+)\s*(reps?\.?|cal|m)?$/.exec(reps),
    qtyField = simple?.[2] === "cal" ? "calories" : simple?.[2] === "m" ? "distance_m" : "reps",
    qty = Number(simple?.[1] || sequence?.[2]),
    load = /^(\d+(?:[.,]\d{1,2})?)\s*kg$/i.exec(String(charge || "").trim()),
    values = {};
  if (Number.isInteger(qty) && qty > 0 && qty <= 10000 && allowed.includes(qtyField)) values[qtyField] = qty;
  if (load && number(load[1]) <= 2000 && allowed.includes("load_kg")) values.load_kg = number(load[1]);
  const draft = {
    movement_id: entry.id,
    movement_name: entry.name,
    measurement_method: entry.measurement_method,
    category: entry.category,
    planned_movement_id: entry.id,
    sets: [],
  };
  if (block.format === "amrap") {
    if (simple)
      draft.per_round = Object.fromEntries(
        Object.entries(values).filter(([key]) => resultRoundFields(block.type, entry).includes(key))
      );
  } else if (allowed.includes("load_kg") && ["strength", "weightlifting", "gymnastics"].includes(block.type)) {
    // Seul un schéma explicite N × répétitions crée plusieurs séries. Une charge ambiguë reste vide.
    const n = sequence ? Number(sequence[1]) : 1;
    if (n > 0 && n <= RESULT_LIMITS.setsPerMovement) draft.sets = Array.from({length: n}, () => ({...values}));
  }
  return draft;
}

export function prefillSessionResult(source, catalog) {
  const byId = new Map(catalog.map(m => [m.id, m])),
    byName = new Map();
  for (const movement of catalog) {
    const key = normalize(movement.name);
    byName.set(key, byName.has(key) ? null : movement);
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  let remaining = RESULT_LIMITS.movements,
    setsRemaining = RESULT_LIMITS.sets;
  const blocks = [];
  for (const part of (Array.isArray(source.blocks) ? source.blocks : []).slice(0, RESULT_LIMITS.blocks)) {
    if (!part) continue;
    const options = blockOptions(part);
    if (!options) continue;
    const candidates = Array.isArray(part.mouvements)
      ? part.mouvements.map(m => ({
          id: m.movement_id,
          name: normalize(m.nom),
          reps: normalize(m.reps),
          charge: m.charge,
        }))
      : String(part.text || "")
          .split("\n")
          .map(line => fromBullet(line, names))
          .filter(Boolean);
    const known = candidates
      .map(c => ({candidate: c, entry: byId.get(c.id) || byName.get(c.name)}))
      .filter(c => c.entry);
    if (["strength", "other"].includes(options.type) && known.length && known.every(c => c.entry.category === "lift"))
      options.type = "weightlifting";
    const movements = known.slice(0, remaining).map(({candidate, entry}) => {
      const move = makeMove(entry, candidate.reps, candidate.charge, options);
      move.sets = move.sets.slice(0, setsRemaining);
      setsRemaining -= move.sets.length;
      return move;
    });
    remaining -= movements.length;
    // Pour un mouvement unique, une prescription globale N × reps permet aussi de préparer les séries.
    if (
      (options.type === "strength" || options.type === "weightlifting") &&
      movements.length === 1 &&
      known[0] &&
      !known[0].candidate.reps
    ) {
      const scheme = normalize(part.format || String(part.text || "").split("\n")[0])
        .split("·")[0]
        .trim();
      if (/^\d+\s*[x×]\s*\d+$/.test(scheme)) {
        const previous = movements[0];
        setsRemaining += previous.sets.length;
        movements[0] = makeMove(known[0].entry, scheme, known[0].candidate.charge, options);
        movements[0].sets = movements[0].sets.slice(0, setsRemaining);
        setsRemaining -= movements[0].sets.length;
      }
    }
    blocks.push({...options, confirmed: false, movements, score: {}});
  }
  if (!blocks.length && source.movementIds?.length) {
    const movements = [...new Set(source.movementIds)]
      .map(id => byId.get(id))
      .filter(Boolean)
      .slice(0, RESULT_LIMITS.movements)
      .map(entry => makeMove(entry, "", null, {type: "other"}));
    if (movements.length) blocks.push({type: "other", confirmed: false, score: {}, movements});
  }
  return blocks;
}
