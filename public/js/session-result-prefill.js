import {RESULT_LIMITS, resultRoundFields, resultSetFields} from "./session-result-data.js";

const normalize = text =>
  String(text ?? "")
    .trim()
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase();
const blockTypes = {
  echauffement: "warmup",
  warmup: "warmup",
  technique: "technique",
  "travail technique": "technique",
  "travail technique - haltero/gym": "technique",
  halterophilie: "technique",
  haltero: "technique",
  weightlifting: "technique",
  gymnastique: "technique",
  gymnastics: "technique",
  skill: "technique",
  force: "strength",
  "force - renfo - muscu": "strength",
  strength: "strength",
  metcon: "metcon",
  finisher: "finisher",
  retour_au_calme: "finisher",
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
    type = Object.hasOwn(blockTypes, key) ? blockTypes[key] : null;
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

// Le split jerk est rangé sous « Jerk » lorsque le catalogue n’a pas d’entrée plus précise.
const movementFallbackNames = {"split jerk": "jerk"};

function movementAliases(entries, qualified = false) {
  const aliases = new Map();
  for (const entry of entries) {
    const [family, variant, ...rest] = normalize(entry.name).split(/\s*\/\s*/);
    if (!family || !variant || (qualified && rest.length)) continue;
    for (const alias of qualified ? [`${variant} ${family}`, `${family} ${variant}`] : [family]) {
      if (!aliases.has(alias)) aliases.set(alias, []);
      aliases.get(alias).push(entry);
    }
  }
  return aliases;
}

function movementForAlias(variants) {
  const [first] = variants;
  if (variants.length === 1) return first;
  return {
    name: first.name.split("/")[0].trim(),
    variantIds: variants.map(entry => entry.id),
    measurement_method: variants.every(entry => entry.measurement_method === first.measurement_method)
      ? first.measurement_method
      : null,
    category: variants.every(entry => entry.category === first.category) ? first.category : null,
  };
}

function textMovements(text, names, allowMentions) {
  const keys = [...names.keys()].filter(name => name && names.get(name)).sort((a, b) => b.length - a.length);
  const lines = String(text || "").split("\n");
  const bullets = lines.map(line => fromBullet(line, keys));
  const exactKeys = keys.filter(name => names.get(name).id);
  if (!allowMentions || !exactKeys.length) return bullets.filter(Boolean);
  // En texte libre, reconnaître les noms entiers sans déduire de mesures d'une ligne ambiguë.
  const terms = exactKeys.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const movement = new RegExp(`(?<![\\p{L}\\p{N}])(${terms.join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const seen = new Set(
    bullets.filter(Boolean).flatMap(({name}) => [names.get(name).id, names.get(movementFallbackNames[name])?.id])
  );
  return lines.flatMap((line, index) => {
    if (bullets[index]) return [bullets[index]];
    if (/^\s*↳/.test(line)) return [];
    const mentions = [];
    for (const [, name] of normalize(line).matchAll(movement)) {
      const {id} = names.get(name);
      if (seen.has(id)) continue;
      seen.add(id);
      mentions.push({name, reps: ""});
    }
    return mentions;
  });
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
    ...(entry.variantIds ? {variantIds: entry.variantIds} : {}),
    sets: [],
  };
  if (block.format === "amrap") {
    if (simple)
      draft.per_round = Object.fromEntries(
        Object.entries(values).filter(([key]) => resultRoundFields(block.type, entry).includes(key))
      );
  } else if (Object.keys(values).length) {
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
  // Les variantes écrites en toutes lettres restent reconnaissables sans présélection du WOD.
  const qualifiedAliases = movementAliases(catalog, true);
  for (const [alias, fallback] of Object.entries(movementFallbackNames)) {
    const entry = byName.get(fallback);
    if (entry && !qualifiedAliases.has(alias)) qualifiedAliases.set(alias, [entry]);
  }
  for (const [alias, variants] of qualifiedAliases)
    if (!byName.has(alias)) byName.set(alias, movementForAlias(variants));
  const selected = [...new Set(source.movementIds || [])].map(id => byId.get(id)).filter(Boolean);
  const generalAliases = movementAliases(catalog);
  for (const [alias, variants] of movementAliases(selected)) generalAliases.set(alias, variants);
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
      blocks.push({type: options.type, format: options.format, movements: [], score: {}});
      continue;
    }
    const referenced = [...new Set(Array.isArray(part.movement_ids) ? part.movement_ids : [])]
      .map(id => byId.get(id))
      .filter(Boolean);
    const names = new Map(byName);
    for (const entry of referenced) names.set(normalize(entry.name), entry);
    const aliases = referenced.length ? movementAliases(referenced) : generalAliases;
    for (const [alias, variants] of aliases)
      if (referenced.length || !names.has(alias)) names.set(alias, movementForAlias(variants));
    const candidates = Array.isArray(part.mouvements)
      ? part.mouvements.map(m => ({
          id: m.movement_id,
          name: normalize(m.nom),
          reps: normalize(m.reps),
          charge: m.charge,
        }))
      : textMovements(part.text, names, !referenced.length);
    const known = candidates
      .map(c => ({candidate: c, entry: byId.get(c.id) || names.get(c.name)}))
      .filter(c => c.entry);
    const recognized = new Set(known.flatMap(({entry}) => entry.variantIds || [entry.id]));
    for (const entry of referenced) {
      if (!recognized.has(entry.id)) known.push({candidate: {reps: ""}, entry});
    }
    const movements = [];
    const scheme = normalize(part.format || String(part.text || "").split("\n")[0])
      .split("·")[0]
      .trim();
    for (const {candidate, entry} of known.slice(0, remaining)) {
      const reps = candidate.reps || (known.length === 1 && /^\d+\s*[x×]\s*\d+$/.test(scheme) ? scheme : "");
      const move = makeMove(entry, reps, candidate.charge, options);
      move.sets = move.sets.slice(0, setsRemaining);
      setsRemaining -= move.sets.length;
      remaining--;
      movements.push(move);
    }
    if (!movements.length) continue;
    const previous = blocks.find(block => block.type === options.type && block.format === options.format);
    if (previous) previous.movements.push(...movements);
    else blocks.push({...options, movements, score: {}});
  }
  return blocks;
}
