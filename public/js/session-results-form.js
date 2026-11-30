// Saisie locale des résultats, intégrée au formulaire existant. Un bloc prérempli attend sa confirmation.
const sessionResultFold = $("#sessionresultdetails"),
  sessionResultEditor = $("#sessionresulteditor");
let sessionResultState = null,
  resultData = null,
  resultPrefill = null;
const sessionResultModules = Promise.all([
  import("/js/session-result-data.js"),
  import("/js/session-result-prefill.js"),
])
  .then(([data, prefill]) => {
    resultData = data;
    resultPrefill = prefill.prefillSessionResult;
  })
  .catch(() => {});

function initializeSessionResults(session) {
  const saved = session?.detailed_result;
  sessionResultState = {
    session,
    sourceKey: null,
    touched: !!saved,
    source: null,
    blocks: saved
      ? structuredClone(saved.blocks).map(block => ({...block, confirmed: true, score: block.score || {}}))
      : [],
    feeling: saved?.feeling ? {...saved.feeling} : {},
    overrides: new Map(
      Object.entries(saved?.focus_overrides || {}).flatMap(([field, choices]) =>
        Object.entries(choices).map(([id, checked]) => [field + ":" + id, checked])
      )
    ),
    baseline: null,
    hydrated: false,
  };
  sessionResultFold.open = false;
  sessionResultEditor.replaceChildren();
  updateSessionResultCount();
}

function sessionResultSource() {
  const form = $("#sessionform").elements,
    daily = selectedDailyWod(),
    box = selectedBoxWod(),
    wod = selectedProgramWod(),
    weekly =
      wod &&
      weeklyWodPrograms.find(
        row => row.wod_id === wod.id && row.week_start === mondayOf(form.session_date.value || today())
      ),
    source = daily || box || weekly || wod;
  let blocks = source?.blocks;
  if (typeof blocks === "string") {
    try {
      blocks = JSON.parse(blocks);
    } catch {
      blocks = null;
    }
  }
  if (blocks && !Array.isArray(blocks)) {
    const labels = {
      warmup: "Échauffement",
      technique: "Technique",
      strength: "Force",
      metcon: "Metcon",
      finisher: "Finisher",
    };
    blocks = Object.entries(labels)
      .filter(([key]) => typeof blocks[key] === "string" && blocks[key].trim())
      .map(([type, label]) => ({type, label, text: blocks[type]}));
  }
  return {
    key: `${form.wod_id.value}:${form.session_date.value}:${source?.edit_version || source?.updated_at || ""}`,
    blocks,
    content: source?.content || wod?.planned_comment || "",
    movementIds: (daily || box || wod)?.movement_ids || [],
  };
}

function refreshSessionResultPrefill() {
  const state = sessionResultState;
  if (!state || !sessionResultFold.open || !resultData) return;
  const source = sessionResultSource();
  if (state.sourceKey === source.key) return;
  state.sourceKey = source.key;
  state.source = source;
  if (!state.touched) state.blocks = resultPrefill(source, movementCatalog);
  renderSessionResultEditor();
}

sessionResultFold.ontoggle = async () => {
  if (!sessionResultFold.open) return;
  const state = sessionResultState;
  await sessionResultModules;
  if (state !== sessionResultState || !sessionResultFold.open) return;
  if (resultData) refreshSessionResultPrefill();
  else
    sessionResultEditor.textContent =
      "La saisie détaillée est temporairement indisponible. Tes sélections restent dans le formulaire.";
};

const resultFocusKey = input => input.name + ":" + input.value;
function resultCatalogId(input) {
  if (input.name === "catalog_movement_ids") return input.value;
  const pid = $("#sessionform").elements.program_id.value,
    pm = (movementsByProgram[pid] || []).find(m => m.id === input.value);
  return pm?.catalog_movement_id || (pm && movementCatalog.find(cm => sameMovement(pm, cm))?.id);
}
function noteSessionFocusChoice(input) {
  if (input instanceof HTMLInputElement && input.type === "checkbox")
    sessionResultState?.overrides.set(resultFocusKey(input), input.checked);
}
function applySessionResultFocus() {
  const state = sessionResultState;
  if (!state) return;
  const inputs = [...$("#sessionmovementchecks").querySelectorAll('input[type="checkbox"]')],
    actual = new Set(
      state.blocks.filter(b => b.confirmed).flatMap(b => b.movements.map(m => m.movement_id).filter(Boolean))
    );
  if (!actual.size) {
    if (state.baseline) {
      for (const input of inputs) {
        const key = resultFocusKey(input);
        input.checked = state.overrides.get(key) ?? state.baseline.get(key) ?? input.checked;
      }
      state.baseline = null;
    }
    return;
  }
  if (!state.baseline) state.baseline = new Map(inputs.map(input => [resultFocusKey(input), input.checked]));
  if (!state.hydrated && state.session) {
    const saved = state.session.detailed_result,
      planned = new Set([
        ...sessionResultSource().movementIds,
        ...state.blocks.flatMap(block => block.movements.map(m => m.planned_movement_id).filter(Boolean)),
      ]);
    for (const input of inputs) {
      const key = resultFocusKey(input),
        id = resultCatalogId(input);
      if (state.overrides.has(key)) {
        // Les cases enregistrées priment si un autre client les a modifiées entre deux éditions.
        state.overrides.set(key, input.checked);
        continue;
      }
      if (saved ? input.checked !== actual.has(id) : input.checked && !planned.has(id))
        state.overrides.set(key, input.checked);
    }
  }
  state.hydrated = true;
  for (const input of inputs)
    input.checked = state.overrides.get(resultFocusKey(input)) ?? actual.has(resultCatalogId(input));
}

const measuredResultFields = object =>
  Object.fromEntries(Object.entries(object || {}).filter(([, value]) => value != null && value !== ""));

function serializeResultBlock(block) {
  if (!block.confirmed) return null;
  const {movements, score, confirmed, ...settings} = block,
    written = {
      ...measuredResultFields(settings),
      movements: movements
        .filter(move => move.movement_id)
        .map(move => {
          const {planned_movement_id, sets, per_round, ...identity} = move,
            target = measuredResultFields(per_round);
          return {
            ...measuredResultFields(identity),
            sets: sets.map(measuredResultFields).filter(set => Object.keys(set).length),
            ...(Object.keys(target).length ? {per_round: target} : {}),
          };
        }),
    },
    observedScore = measuredResultFields(score);
  if (Object.keys(observedScore).length) written.score = observedScore;
  return Object.keys(written).length > 2 || written.movements.length ? written : null;
}

function readSessionResults() {
  const state = sessionResultState;
  if (!state) return undefined;
  const blocks = state.blocks.map(serializeResultBlock).filter(Boolean),
    feeling = measuredResultFields(state.feeling);
  if (!blocks.length && !Object.keys(feeling).length) return state.session?.detailed_result ? null : undefined;
  const manual = {};
  for (const input of $("#sessionmovementchecks").querySelectorAll('input[type="checkbox"]')) {
    const key = resultFocusKey(input);
    if (state.overrides.has(key)) (manual[input.name] ||= {})[input.value] = state.overrides.get(key);
  }
  return {version: 1, blocks, ...(Object.keys(feeling).length ? {feeling} : {}), focus_overrides: manual};
}

function validateSessionResultForm(form) {
  const draftInputs = [...sessionResultEditor.querySelectorAll("[data-result-block] input[type=number]")].filter(
    input => !sessionResultAt(input).block.confirmed && !input.disabled
  );
  for (const input of draftInputs) input.disabled = true;
  try {
    if (sessionResultEditor.querySelector(":invalid")) sessionResultFold.open = true;
    return form.reportValidity();
  } finally {
    for (const input of draftInputs) input.disabled = false;
  }
}

function updateSessionResultCount() {
  const blocks = (sessionResultState?.blocks || []).filter(b => b.confirmed).length;
  $("#sessionresultcount").textContent = blocks ? blocks + (blocks === 1 ? " bloc" : " blocs") : "Facultatif";
}

const resultOptions = (choices, value, placeholder = "Non renseigné") =>
  `<option value="">${esc(placeholder)}</option>` +
  Object.entries(choices)
    .map(([id, label]) => `<option value="${esc(id)}"${id === value ? " selected" : ""}>${esc(label)}</option>`)
    .join("");
function resultNumber(group, key, config, value, label = config.label) {
  return `<input type="number" data-result-group="${group}" data-result-field="${key}" min="${config.min ?? 0}" max="${config.max}" step="${config.step}" inputmode="${config.step === 1 ? "numeric" : "decimal"}" aria-label="${esc(label)}" value="${esc(value ?? "")}" />`;
}
const resultAction = (action, title, text, extra = "") =>
  `<button type="button" class="smallbtn" data-result-action="${action}" aria-label="${esc(title)}"${extra}>${esc(text)}</button>`;
function resultMinutes(key, label, seconds) {
  return `<label>${esc(label)}${resultNumber("minutes", key, {label, max: 1440, min: 0.01, step: "any"}, seconds == null ? null : Number((seconds / 60).toFixed(4)))}</label>`;
}
const resultSelect = (group, key, label, options, current, placeholder) =>
  `<label>${esc(label)}<select data-result-group="${group}" data-result-field="${key}">${resultOptions(options, current, placeholder)}</select></label>`;
const resultText = (group, key, label, value, max) =>
  `<label>${esc(label)}<input data-result-group="${group}" data-result-field="${key}" maxlength="${max}" value="${esc(value || "")}"></label>`;

function renderSessionResultEditor() {
  const state = sessionResultState,
    {
      RESULT_TYPES,
      RESULT_FORMATS,
      RESULT_EFFORTS,
      RESULT_PAIN,
      RESULT_LIMITS,
      TEAM_UNITS,
      SCORE_FIELDS,
      resultScoreFields,
    } = resultData,
    {blocks, feeling} = state,
    pending = blocks.some(b => !b.confirmed),
    source = state.source,
    plan = source?.content
      ? `<details class="session-result-plan"><summary>Voir le prévisionnel</summary><p>${esc(source.content)}</p></details>`
      : "",
    options = movementCatalog.map(m => `<option value="${esc(m.name)}"></option>`).join("");
  sessionResultEditor.innerHTML =
    (pending
      ? '<p class="hint">Vérifie les valeurs proposées et coche les blocs que tu as réalisés.</p>'
      : source?.content && !blocks.length
        ? '<p class="hint">Ajoute les blocs à partir de la programmation.</p>'
        : "") +
    plan +
    `<datalist id="session-result-catalog">${options}</datalist>` +
    blocks
      .map((block, index) => {
        const scoreFields = resultScoreFields(block),
          formatted = ["metcon", "engine", "team", "other"].includes(block.type) || block.format;
        return `<section class="session-result-card" data-result-block="${index}">
        <div class="session-result-head"><b>${esc(block.label || RESULT_TYPES[block.type])}</b>${resultAction("remove-block", "Supprimer le bloc " + (index + 1), "×")}</div>
        <label class="movement-check"><input type="checkbox" data-result-group="block" data-result-field="confirmed" ${block.confirmed ? "checked" : ""}> Bloc réalisé</label>
        <div class="session-result-grid">${resultSelect("block", "type", "Type de bloc", RESULT_TYPES, block.type, "Choisir un type")}${resultText("block", "label", "Nom du bloc", block.label, 100)}
          ${formatted ? resultSelect("block", "format", "Format", RESULT_FORMATS, block.format) : ""}</div>
        ${formatted || block.duration_seconds != null ? `<div class="session-result-grid">${resultMinutes("duration_seconds", "Durée (min)", block.duration_seconds)}${block.format === "for_time" ? resultMinutes("time_cap_seconds", "Time cap (min)", block.time_cap_seconds) : ""}</div>` : ""}
        <div class="session-result-grid">${scoreFields.map(key => `<label>${SCORE_FIELDS[key].label}${resultNumber("score", key, SCORE_FIELDS[key], block.score[key])}</label>`).join("")}${block.type === "team" ? resultSelect("score", "team_unit", "Unité du score collectif", TEAM_UNITS, block.score.team_unit) + resultText("score", "individual_contribution", "Contribution individuelle", block.score.individual_contribution, 500) : ""}</div>
        ${block.movements.map((move, m) => renderSessionResultMovement(block, move, m)).join("")}
        ${resultAction("add-movement", "Ajouter un mouvement au bloc " + (index + 1), "＋ Mouvement")}
      </section>`;
      })
      .join("") +
    `<div class="session-result-actions">${resultAction("add-block", "Ajouter un bloc", "＋ Bloc", blocks.length >= RESULT_LIMITS.blocks ? " disabled" : "")}${pending && blocks.filter(b => !b.confirmed).length > 1 ? resultAction("confirm-all", "Confirmer tous les blocs affichés", "Confirmer les blocs") : ""}</div>
    <div class="session-result-feeling"><h4>Ressenti global</h4><div class="session-result-grid">${resultSelect("feeling", "effort", "Ressenti", RESULT_EFFORTS, feeling.effort)}${resultSelect("feeling", "pain", "Douleur inhabituelle", RESULT_PAIN, feeling.pain)}${resultText("feeling", "pain_location", "Localisation de la douleur", feeling.pain_location, 240)}</div><label>Commentaire complémentaire<textarea maxlength="1500" rows="2" data-result-group="feeling" data-result-field="comment">${esc(feeling.comment || "")}</textarea></label></div>`;
  updateSessionResultMeasures();
}

function renderSessionResultMovement(block, move, index) {
  const {SET_FIELDS, RESULT_TECHNIQUE, resultRoundFields, resultSetFields} = resultData,
    entry = movementCatalog.find(m => m.id === move.movement_id) || move,
    title = move.movement_name || "",
    fields = resultSetFields(block.type, entry),
    target = resultRoundFields(block.type, entry),
    sets = move.sets;
  return `<section class="session-result-movement" data-result-move="${index}">
    <div class="session-result-head"><label>Mouvement<input type="search" data-result-movement-search list="session-result-catalog" autocomplete="off" value="${esc(title)}" placeholder="Chercher dans le catalogue"></label>${resultAction("remove-movement", "Supprimer le mouvement " + (title || index + 1), "×")}</div>
    ${move.replaced_movement_name ? `<p class="hint">Remplace ${esc(move.replaced_movement_name)}</p>` : ""}
    ${
      move.movement_id
        ? `
      ${block.format === "amrap" && target.length ? `<fieldset class="session-result-round"><legend>Quantité par tour</legend><div class="session-result-grid">${target.map(key => `<label>${SET_FIELDS[key].label}${resultNumber("per_round", key, SET_FIELDS[key], move.per_round?.[key])}</label>`).join("")}</div></fieldset>` : ""}
      ${
        sets.length
          ? `<div class="session-result-table"><table><thead><tr><th scope="col">${block.type === "engine" ? "Effort" : "Série"}</th>${fields.map(key => `<th scope="col">${SET_FIELDS[key].label}</th>`).join("")}<th scope="col" aria-label="Actions"></th></tr></thead><tbody>${sets
              .map(
                (set, i) =>
                  `<tr data-result-set="${i}"><th scope="row">${i + 1}</th>${fields.map(key => `<td>${resultNumber("set", key, SET_FIELDS[key], set[key], `${SET_FIELDS[key].label}, série ${i + 1}`)}</td>`).join("")}<td class="session-result-set-actions">${resultAction("duplicate-set", "Dupliquer la série " + (i + 1), "＋")}${resultAction("remove-set", "Supprimer la série " + (i + 1), "×")}</td></tr>`
              )
              .join("")}</tbody></table></div>`
          : ""
      }
      ${resultAction("add-set", block.type === "engine" ? "Ajouter un effort" : "Ajouter une série", block.type === "engine" ? "＋ Effort" : "＋ Série")}
      <div class="session-result-grid">${["strength", "weightlifting"].includes(block.type) || entry.category === "lift" ? `<label>RPE de la dernière série${resultNumber("move", "rpe", {label: "RPE de la dernière série", min: 1, max: 10, step: 0.5}, move.rpe)}</label>` : ""}${block.type === "weightlifting" || entry.category === "lift" ? resultSelect("move", "technique", "Qualité technique", RESULT_TECHNIQUE, move.technique) : ""}</div>
      <p class="hint session-result-measure" data-result-measure></p>`
        : ""
    }
  </section>`;
}

function sessionResultAt(target) {
  const blockIndex = target.closest("[data-result-block]")?.dataset.resultBlock,
    moveIndex = target.closest("[data-result-move]")?.dataset.resultMove,
    setIndex = target.closest("[data-result-set]")?.dataset.resultSet,
    block = sessionResultState.blocks[blockIndex],
    move = block?.movements[moveIndex];
  return {block, move, blockIndex, moveIndex, setIndex};
}

function limitResultSets(move) {
  const {RESULT_LIMITS} = resultData;
  return (
    move.sets.length >= RESULT_LIMITS.setsPerMovement ||
    sessionResultState.blocks.reduce((sum, block) => sum + block.movements.reduce((n, m) => n + m.sets.length, 0), 0) >=
      RESULT_LIMITS.sets
  );
}

sessionResultEditor.onclick = event => {
  const button = event.target.closest("[data-result-action]");
  if (!button || !resultData) return;
  const state = sessionResultState,
    {block, move, blockIndex, moveIndex, setIndex} = sessionResultAt(button);
  switch (button.dataset.resultAction) {
    case "add-block":
      if (state.blocks.length >= resultData.RESULT_LIMITS.blocks) return;
      state.blocks.push({type: "strength", score: {}, movements: [], confirmed: true});
      break;
    case "remove-block":
      state.blocks.splice(blockIndex, 1);
      break;
    case "confirm-all":
      state.blocks.forEach(block => {
        block.confirmed = true;
      });
      break;
    case "add-movement":
      if (state.blocks.reduce((sum, b) => sum + b.movements.length, 0) >= resultData.RESULT_LIMITS.movements)
        return toast("Nombre maximal de mouvements atteint.");
      block.movements.push({sets: []});
      break;
    case "remove-movement":
      block.movements.splice(moveIndex, 1);
      break;
    case "add-set":
      if (limitResultSets(move)) return toast("Nombre maximal de séries atteint.");
      move.sets.push({});
      break;
    case "duplicate-set":
      if (limitResultSets(move)) return toast("Nombre maximal de séries atteint.");
      move.sets.splice(Number(setIndex) + 1, 0, {...move.sets[setIndex]});
      break;
    case "remove-set":
      move.sets.splice(setIndex, 1);
      break;
  }
  state.touched = true;
  renderSessionResultEditor();
  if (button.dataset.resultAction === "add-movement")
    sessionResultEditor
      .querySelector(`[data-result-block="${blockIndex}"] [data-result-move="${block.movements.length - 1}"] input`)
      ?.focus();
  if (button.dataset.resultAction === "add-set")
    sessionResultEditor
      .querySelector(
        `[data-result-block="${blockIndex}"] [data-result-move="${moveIndex}"] [data-result-set="${move.sets.length - 1}"] input`
      )
      ?.focus();
  applySessionResultFocus();
  syncSessionMovementCount();
};

function updateSessionResultField(input) {
  const {resultGroup: group, resultField: field} = input.dataset;
  if (!field) return;
  const {block, move, setIndex} = sessionResultAt(input),
    state = sessionResultState,
    target = {
      block,
      minutes: block,
      score: block?.score,
      move,
      per_round: move && (move.per_round ||= {}),
      set: move?.sets[setIndex],
      feeling: state.feeling,
    }[group];
  if (!target) return;
  target[field] =
    input.type === "checkbox"
      ? input.checked
      : input.type === "number"
        ? input.value === ""
          ? null
          : group === "minutes"
            ? Math.round(input.valueAsNumber * 60)
            : input.valueAsNumber
        : input.value;
  state.touched = true;
}

sessionResultEditor.oninput = event => {
  if (event.target.tagName === "SELECT" || event.target.type === "checkbox") return;
  updateSessionResultField(event.target);
  updateSessionResultMeasures();
};

sessionResultEditor.onchange = event => {
  const input = event.target,
    {block, move} = sessionResultAt(input);
  if (input.hasAttribute("data-result-movement-search")) {
    const entry = movementCatalog.find(m => m.name.toLowerCase() === input.value.trim().toLowerCase());
    if (!entry) {
      input.value = move.movement_name || "";
      toast("Choisis un mouvement dans les suggestions du catalogue.");
      return;
    }
    if (entry.id === move.movement_id) return;
    const prior = move.planned_movement_id || move.replaces_movement_id || move.movement_id,
      priorName = movementCatalog.find(m => m.id === prior)?.name || move.replaced_movement_name || move.movement_name;
    Object.assign(move, {
      movement_id: entry.id,
      movement_name: entry.name,
      measurement_method: entry.measurement_method,
      category: entry.category,
      replaces_movement_id: prior && prior !== entry.id ? prior : null,
      replaced_movement_name: prior && prior !== entry.id ? priorName : null,
      sets: move.sets.length ? move.sets.map(() => ({})) : [{}],
      rpe: null,
      technique: null,
    });
    if (move.per_round)
      move.per_round = keepResultFields(move.per_round, resultData.resultRoundFields(block.type, entry));
    sessionResultState.touched = true;
    renderSessionResultEditor();
  } else if (input.tagName === "SELECT" || input.type === "checkbox") {
    updateSessionResultField(input);
    if (input.dataset.resultGroup === "block" && ["format", "type"].includes(input.dataset.resultField)) {
      if (["strength", "weightlifting", "gymnastics"].includes(block.type)) block.format = null;
      if (block.format !== "for_time") block.time_cap_seconds = null;
      block.score = keepResultFields(block.score, [
        ...resultData.resultScoreFields(block),
        ...(block.type === "team" ? ["team_unit", "individual_contribution"] : []),
      ]);
      for (const m of block.movements) {
        m.sets = m.sets.map(s =>
          keepResultFields(s, resultData.resultSetFields(block.type, {...m, name: m.movement_name}))
        );
        m.per_round =
          block.format === "amrap"
            ? keepResultFields(m.per_round, resultData.resultRoundFields(block.type, {...m, name: m.movement_name}))
            : null;
        if (!["strength", "weightlifting"].includes(block.type) && m.category !== "lift") m.rpe = null;
        if (block.type !== "weightlifting" && m.category !== "lift") m.technique = null;
      }
      renderSessionResultEditor();
    }
  }
  applySessionResultFocus();
  syncSessionMovementCount();
  updateSessionResultMeasures();
};
const keepResultFields = (object, keys) =>
  Object.fromEntries(Object.entries(object || {}).filter(([key]) => keys.includes(key)));

function formatSessionResultMeasure(m) {
  if (!m) return "";
  return [
    ["sets", "séries"],
    ["reps", "rép."],
    ["tonnage_kg", "kg de tonnage"],
    ["max_load_kg", "kg max."],
    ["relative_1rm_pct", "% du 1RM"],
    ["distance_m", "m"],
    ["duration_seconds", "s"],
    ["calories", "cal"],
    ["unbroken_reps", "unbroken"],
  ]
    .filter(([key]) => m[key] != null)
    .map(([key, unit]) =>
      key === "duration_seconds" && m[key] ? formatFixedDuration(m[key]) : `${m[key].toLocaleString("fr-FR")} ${unit}`
    )
    .join(" · ");
}
function updateSessionResultMeasures() {
  updateSessionResultCount();
  if (!resultData || !sessionResultState) return;
  const oneRms = resultData.sessionResultOneRms(prRecords, $("#sessionform").elements.session_date.value || today());
  sessionResultEditor.querySelectorAll("[data-result-block]").forEach(node => {
    const block = serializeResultBlock(sessionResultState.blocks[node.dataset.resultBlock]),
      metrics = block ? resultData.summarizeSessionResult({blocks: [block]}, oneRms).blocks[0].movements : [];
    let movementIndex = 0;
    node.querySelectorAll("[data-result-move]").forEach(row => {
      const output = row.querySelector("[data-result-measure]");
      if (output) output.textContent = formatSessionResultMeasure(metrics[movementIndex++]);
    });
  });
}

function renderSavedSessionResults(session) {
  const result = session.detailed_result;
  if (!result || !resultData) return "";
  const {
      RESULT_TYPES,
      RESULT_FORMATS,
      RESULT_TECHNIQUE,
      RESULT_EFFORTS,
      RESULT_PAIN,
      TEAM_UNITS,
      SCORE_FIELDS,
      SET_FIELDS,
    } = resultData,
    summary =
      (!session.pending && session.detailed_result_summary) ||
      resultData.summarizeSessionResult(result, resultData.sessionResultOneRms(prRecords, session.session_date)),
    feeling = result.feeling || {},
    format = (fields, values) =>
      Object.keys(values || {})
        .filter(key => fields[key])
        .map(key =>
          key === "time_seconds"
            ? `Temps réalisé ${formatDuration(values[key])}`
            : `${fields[key].label} ${values[key]}`
        )
        .join(" · ");
  return `<section class="session-result-saved"><h3>Résultats détaillés</h3>
  ${result.blocks
    .map(
      (
        block,
        i
      ) => `<section class="session-result-card"><h4>${esc(block.label || RESULT_TYPES[block.type])}${block.format ? " · " + esc(RESULT_FORMATS[block.format]) : ""}</h4>
  ${block.duration_seconds || block.time_cap_seconds ? `<p>${esc([block.duration_seconds ? formatFixedDuration(block.duration_seconds) : "", block.time_cap_seconds ? "Time cap " + formatFixedDuration(block.time_cap_seconds) : ""].filter(Boolean).join(" · "))}</p>` : ""}
  ${block.score ? `<p>${esc(format(SCORE_FIELDS, block.score))}${block.score.team_unit ? " · " + esc(TEAM_UNITS[block.score.team_unit]) : ""}${summary.blocks[i].scored_units != null ? " · " + esc(summary.blocks[i].scored_units) + " unités au total" : ""}</p>${block.score.individual_contribution ? `<p>Contribution individuelle · ${esc(block.score.individual_contribution)}</p>` : ""}` : ""}
  ${block.movements
    .map(
      (
        move,
        m
      ) => `<div class="session-result-saved-move"><b>${esc(move.movement_name || movementCatalog.find(entry => entry.id === move.movement_id)?.name || "Mouvement")}</b>${move.replaced_movement_name ? ` <small>remplace ${esc(move.replaced_movement_name)}</small>` : ""}
  ${move.sets?.length ? `<ol>${move.sets.map(s => `<li>${esc(format(SET_FIELDS, s))}</li>`).join("")}</ol>` : ""}
  ${move.per_round ? `<p>Par tour · ${esc(format(SET_FIELDS, move.per_round))}</p>` : ""}
  ${move.rpe != null || move.technique ? `<p>${esc([move.rpe != null ? `RPE ${move.rpe}` : "", RESULT_TECHNIQUE[move.technique]].filter(Boolean).join(" · "))}</p>` : ""}
  <p>${esc(formatSessionResultMeasure(summary.blocks[i].movements[m]))}</p></div>`
    )
    .join("")}</section>`
    )
    .join("")}
  ${summary.total_tonnage_kg != null ? `<p><b>Tonnage renseigné</b> ${esc(summary.total_tonnage_kg.toLocaleString("fr-FR"))} kg</p>` : ""}
  ${feeling.effort ? `<p><b>Ressenti</b> ${esc(RESULT_EFFORTS[feeling.effort])}</p>` : ""}
  ${feeling.pain || feeling.pain_location ? `<p><b>Douleur inhabituelle</b> ${esc([RESULT_PAIN[feeling.pain], feeling.pain_location].filter(Boolean).join(" · "))}</p>` : ""}
  ${feeling.comment ? `<p><b>Commentaire complémentaire</b> ${esc(feeling.comment)}</p>` : ""}</section>`;
}
