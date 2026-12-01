// Structure commune des WOD, quels que soient le format historique et le parcours de saisie.
const WOD_BLOCK_LABELS = {
  warmup: "Échauffement",
  technique: "Travail technique - haltéro/gym",
  strength: "Force - renfo - muscu",
  metcon: "Metcon",
  finisher: "Finisher",
};
const WOD_BLOCKS = Object.entries(WOD_BLOCK_LABELS);
const wodSectionKey = value =>
  String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .replace(/\s*[-–—]\s*/g, " - ")
    .trim();
const WOD_SECTION_TYPES = new Map([
  ...WOD_BLOCKS.flatMap(([type, label]) => [
    [type, type],
    [wodSectionKey(label), type],
  ]),
  ["echauffement", "warmup"],
  ["travail technique", "technique"],
  ["halterophilie", "technique"],
  ["skill", "technique"],
  ["force", "strength"],
  ["retour_au_calme", "finisher"],
  ["retour au calme", "finisher"],
  ["objectif", "objectif"],
  ["note du coach", "notes"],
  ["notes", "notes"],
  ["consignes", "consignes"],
]);

function wodTextParts(content) {
  const sections = [{label: "Consignes", type: "consignes", lines: []}];
  for (const line of String(content || "").split(/\r?\n/)) {
    const heading = line
      .trim()
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, "");
    const match = /^(.*?)(?:\s+[—–]\s+|:\s*|$)(.*)$/.exec(heading);
    const title = match?.[1].replace(/\*\*/g, "").trim();
    const type = WOD_SECTION_TYPES.get(wodSectionKey(title));
    if (type) sections.push({type, label: title, lines: [match[2].replace(/^\*\*/, "")]});
    else sections.at(-1).lines.push(line);
  }
  if (sections.length === 1) sections[0].type = "metcon";
  return sections.map(({type, label, lines}) => ({type, label, text: lines.join("\n").trim()}));
}

function wodParts(stored, content = "") {
  let parts = stored;
  if (typeof parts === "string") {
    try {
      parts = JSON.parse(parts);
    } catch {
      parts = null;
    }
  }
  if (parts && !Array.isArray(parts)) {
    const storedBlocks = parts;
    parts = WOD_BLOCKS.map(([type, label]) => ({type, label, text: storedBlocks[type]}));
    if (Array.isArray(storedBlocks.notes)) parts.push(...storedBlocks.notes);
  }
  if (!parts?.some(part => String(part?.text || "").trim())) parts = wodTextParts(content);
  const blocks = new Map(WOD_BLOCKS.map(([type]) => [type, []])),
    notes = [];
  for (const part of parts) {
    const text = String(part?.text || "").trim();
    if (!text) continue;
    const type = WOD_SECTION_TYPES.get(wodSectionKey(part.type)) || WOD_SECTION_TYPES.get(wodSectionKey(part.label));
    if (blocks.has(type)) blocks.get(type).push(text);
    else {
      const label = part.label || "Consignes";
      notes.push(
        WOD_SECTION_TYPES.has(wodSectionKey(label)) ? {label, text} : {label: "Consignes", text: `${label}\n${text}`}
      );
    }
  }
  return [...WOD_BLOCKS.map(([type, label]) => ({type, label, text: blocks.get(type).join("\n\n")})), ...notes];
}

function wodText(parts) {
  return parts
    .filter(({text}) => text.trim())
    .map(({label, text}) => `${label}\n${text}`)
    .join("\n\n");
}
