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
  haltero: "weightlifting",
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
  "travail technique": "other",
  skill: "other",
  finisher: "other",
  retour_au_calme: "other",
};
const number = value => Number(value.replace(",", "."));
function textBlocks(content) {
  const blocks = [];
  for (const line of String(content || "").split(/\r?\n/)) {
    const heading = line
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[\p{Emoji}\uFE0F\s]+(?=\p{L})/u, "");
    const [title, details] = heading.split(/\s+[—–]\s+|:\s+/, 2);
    const type = normalize(title)
      .replace(/^bloc\s+/, "")
      .replace(/\s*:\s*$/, "");
    if (Object.hasOwn(blockTypes, type)) {
      blocks.push({type, lines: details ? [details] : []});
    } else if (blocks.length) {
      blocks.at(-1).lines.push(line);
    }
  }
  return blocks.map(({type, lines}) => ({type, text: lines.join("\n").trim()}));
}
function blockOptions(part) {
  const formatLine = normalize(part.format || String(part.text || "").split("\n")[0]),
    key = normalize(part.type),
    title = normalize(part.label),
    type =
      blockTypes[title] === "weightlifting" ? "weightlifting" : Object.hasOwn(blockTypes, key) ? blockTypes[key] : null;
  if (!type) return null;
  const amrap = /^amrap\b/.test(formatLine),
    emom = /^emom\b/.test(formatLine),
    forTime = /^for time\b/.test(formatLine),
    cap = /\b(?:time cap|cap)\s*[:=]?\s*(\d+)\s*min\b/.exec(formatLine),
    timeCap = part.time_cap_min ?? Number(cap?.[1]);
  return {
    type,
    format: amrap ? "amrap" : emom ? "emom" : forTime ? "for_time" : "",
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
  let remaining = RESULT_LIMITS.movements,
    setsRemaining = RESULT_LIMITS.sets;
  const blocks = [];
  const planned = Array.isArray(source.blocks) && source.blocks.length ? source.blocks : textBlocks(source.content);
  for (const part of planned) {
    if (blocks.length >= RESULT_LIMITS.blocks) break;
    if (!part || !(part.text?.trim() || part.description?.trim() || part.format?.trim() || part.mouvements?.length))
      continue;
    const options = blockOptions(part);
    if (!options) continue;
    if (options.type === "metcon") {
      blocks.push({type: options.type, format: options.format, confirmed: false, movements: [], score: {}});
      continue;
    }
    const referenced = [...new Set(Array.isArray(part.movement_ids) ? part.movement_ids : [])]
      .map(id => byId.get(id))
      .filter(Boolean);
    const names = new Map(byName);
    const aliases = new Map();
    for (const entry of referenced) {
      const full = normalize(entry.name);
      names.set(full, entry);
      const alias = full.split(/\s*\/\s*/)[0];
      if (alias !== full) aliases.set(alias, aliases.has(alias) ? null : entry);
    }
    for (const [alias, entry] of aliases) if (entry) names.set(alias, entry);
    const keys = [...names.keys()].sort((a, b) => b.length - a.length);
    const candidates = Array.isArray(part.mouvements)
      ? part.mouvements.map(m => ({
          id: m.movement_id,
          name: normalize(m.nom),
          reps: normalize(m.reps),
          charge: m.charge,
        }))
      : String(part.text || "")
          .split("\n")
          .map(line => fromBullet(line, keys))
          .filter(Boolean);
    const known = candidates
      .map(c => ({candidate: c, entry: byId.get(c.id) || names.get(c.name)}))
      .filter(c => c.entry);
    const recognized = new Set(known.map(({entry}) => entry.id));
    for (const entry of referenced) {
      if (!recognized.has(entry.id)) known.push({candidate: {reps: ""}, entry});
    }
    const classifyLifts =
      options.type === "strength" || ["technique", "travail technique", "skill"].includes(normalize(part.type));
    const groups = new Map();
    const scheme = normalize(part.format || String(part.text || "").split("\n")[0])
      .split("·")[0]
      .trim();
    for (const {candidate, entry} of known.slice(0, remaining)) {
      const type = classifyLifts && entry.category === "lift" ? "weightlifting" : options.type;
      const reps = candidate.reps || (known.length === 1 && /^\d+\s*[x×]\s*\d+$/.test(scheme) ? scheme : "");
      const move = makeMove(entry, reps, candidate.charge, {...options, type});
      move.sets = move.sets.slice(0, setsRemaining);
      setsRemaining -= move.sets.length;
      remaining--;
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(move);
    }
    for (const [type, movements] of groups) {
      if (blocks.length >= RESULT_LIMITS.blocks) break;
      blocks.push({...options, type, confirmed: false, movements, score: {}});
    }
  }
  return blocks;
}
