// FitFactory — suivi de l’alimentation : bilan du jour (calories, macronutriments, fibres…, part des produits
// ultra-transformés), repas détaillés, 7 derniers jours, saisie d’un repas : produits scannés (valeurs de l’étiquette,
// Open Food Facts, voir scan.js), identification des aliments puis estimation des indicateurs par l’IA.
// Scripts classiques chargés dans l’ordre par index.html (portée globale partagée) ; boot.js démarre l’application en dernier.
// L’analyse demande le réseau (jamais en file d’attente) ; la photo, réduite sur le téléphone, n’est pas conservée.
// L’enregistrement d’un repas déjà analysé fonctionne hors ligne (client_id).

const MEAL_TIMEOUT = 100000,
  NUTRIENT_KEYS = ["kcal", "protein_g", "carbs_g", "sugars_g", "fat_g", "sat_fat_g", "fiber_g", "salt_g"],
  MEAL_CONFIDENCE = {faible: "Estimation approximative", moyenne: "Estimation moyenne", bonne: "Estimation fiable"};
let nutritionDay = null,
  meals = [],
  nutritionEnergy = null,
  nutritionRequest = 0,
  mealExpanded = new Set(),
  mealDraft;

const kcalText = v => Math.round(Number(v) || 0).toLocaleString("fr-FR");
const gramText = v => (Math.round((Number(v) || 0) * 10) / 10).toLocaleString("fr-FR") + " g";
const sumNutrients = list =>
  Object.fromEntries(NUTRIENT_KEYS.map(k => [k, list.reduce((s, x) => s + (Number(x[k]) || 0), 0)]));
const dayLabel = d =>
  new Intl.DateTimeFormat("fr-FR", {weekday: "short", day: "2-digit", month: "2-digit"}).format(
    new Date(d + "T12:00:00")
  );
const nowTime = () => {
  const d = new Date();
  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
};

async function loadNutrition() {
  if (!nutritionDay) nutritionDay = today();
  const day = nutritionDay,
    request = ++nutritionRequest,
    userId = user?.id;
  let data;
  try {
    data = await api("/meals?from=" + addDays(day, -6) + "&to=" + day);
  } catch (e) {
    if (request === nutritionRequest && userId === user?.id) toast(e.message);
  }
  if (request !== nutritionRequest || userId !== user?.id) return;
  meals = data?.meals || [];
  nutritionEnergy = data?.energy || null;
  renderNutrition();
}
function changeNutritionDay(day) {
  if (!day) return;
  nutritionEnergy = null;
  nutritionDay = day > today() ? today() : day;
  loadNutrition();
}
// Répartition de l’énergie : protéines et glucides 4 kcal/g, lipides 9 kcal/g.
function macroShares(t) {
  const p = t.protein_g * 4,
    c = t.carbs_g * 4,
    f = t.fat_g * 9,
    sum = p + c + f;
  return sum ? {protein: (p / sum) * 100, carbs: (c / sum) * 100, fat: (f / sum) * 100} : null;
}
// Part des calories du jour venant de produits ultra-transformés (NOVA 4), connue seulement pour les produits scannés.
function novaLine(dayMeals, t) {
  const items = dayMeals.flatMap(m => m.items || []).filter(x => x.nova);
  if (!items.length || !t.kcal) return "";
  const share = (items.filter(x => x.nova === 4).reduce((s, x) => s + (Number(x.kcal) || 0), 0) / t.kcal) * 100;
  return `<p class="nutrition-nova"><span class="nova nova-4">NOVA 4</span><span>Ultra-transformés : <b>${Math.round(share)} %</b> des calories du jour<small>calculé sur les produits scannés</small></span></p>`;
}
function nutritionEnergySummary(intake, hasMeals, energy) {
  const stat = (label, value) => `<div><span>${label}</span><strong>${value}</strong></div>`;
  const kcal = value => kcalText(value) + " kcal";
  const consumed = stat("Apports saisis", hasMeals ? kcal(intake) : "—");
  if (energy?.status !== "estimated") {
    const hint =
      energy?.status === "profile_incomplete"
        ? 'Renseigne ton poids, ta taille, ta date de naissance et ton sexe pour estimer ta dépense. <button type="button" class="smallbtn" id="nutritionprofile">Mon profil</button>'
        : energy?.status === "under_18"
          ? "L’estimation de la dépense est disponible à partir de 18 ans."
          : "Dépense estimée indisponible.";
    return `<div class="nutrition-energy">${consumed}</div><p class="hint">${hint}</p>`;
  }

  const delta = Math.round(intake) - energy.total_kcal,
    balance =
      hasMeals && !energy.missing_duration ? (delta > 0 ? "+" : delta < 0 ? "−" : "") + kcal(Math.abs(delta)) : "—";
  const details = [
    `Métabolisme de repos ${kcal(energy.resting_kcal)}`,
    `activité hors entraînement ${kcal(energy.baseline_kcal - energy.resting_kcal)}`,
    `séances enregistrées ${kcal(energy.training_kcal)}`,
  ];
  const notes = [];
  if (!energy.sessions) notes.push("Aucune séance enregistrée.");
  if (energy.assumed_intensity) notes.push("Intensité modérée supposée pour les séances sans intensité renseignée.");
  if (energy.missing_duration) notes.push("Les séances sans durée sont exclues de l’estimation.");
  if (FFOffline.state().offline) notes.push("Dépense issue de la dernière synchronisation.");
  return `<div class="nutrition-energy">${consumed}${stat("Dépense estimée", kcal(energy.total_kcal))}${stat("Écart estimé", balance)}</div>
    <p class="hint">${details.join(" · ")}. ${notes.join(" ")}</p>`;
}
function nutritionSummary(t, dayMeals) {
  const shares = macroShares(t),
    macro = (key, label, cls) =>
      `<div class="nutrition-macro ${cls}"><strong>${gramText(t[key])}</strong><span>${label}${shares ? " · " + Math.round(shares[cls]) + " %" : ""}</span></div>`;
  return `<div class="nutrition-summary card">${nutritionEnergySummary(t.kcal, dayMeals.length > 0, nutritionEnergy)}<div class="nutrition-bar" aria-hidden="true">${shares ? `<span class="protein" style="width:${shares.protein}%"></span><span class="carbs" style="width:${shares.carbs}%"></span><span class="fat" style="width:${shares.fat}%"></span>` : ""}</div><div class="nutrition-macros">${macro("protein_g", "Protéines", "protein")}${macro("carbs_g", "Glucides", "carbs")}${macro("fat_g", "Lipides", "fat")}</div><dl class="nutrition-extra"><div><dt>Fibres</dt><dd>${gramText(t.fiber_g)}</dd></div><div><dt>dont sucres</dt><dd>${gramText(t.sugars_g)}</dd></div><div><dt>dont AG saturés</dt><dd>${gramText(t.sat_fat_g)}</dd></div><div><dt>Sel</dt><dd>${gramText(t.salt_g)}</dd></div></dl>${novaLine(dayMeals, t)}</div>`;
}
// Détail d’un repas : valeurs par aliment, puis fibres, sucres, AG saturés et sel du repas.
function mealDetail(m) {
  const rows = (m.items || [])
    .map(
      x =>
        `<tr><th scope="row">${esc(x.name)}${foodBadges(x)}${x.quantity || x.grams ? `<small>${esc(x.quantity || "")}${x.grams && x.source !== "off" && x.quantity !== x.grams + " g" ? (x.quantity ? " · " : "") + "≈ " + gramText(x.grams) : ""}</small>` : ""}</th><td>${kcalText(x.kcal)}</td><td>${gramText(x.protein_g)}</td><td>${gramText(x.carbs_g)}</td><td>${gramText(x.fat_g)}</td></tr>`
    )
    .join("");
  return `<div class="meal-detail"><table class="meal-table"><thead><tr><th scope="col">Aliment</th><th scope="col">kcal</th><th scope="col">Prot.</th><th scope="col">Gluc.</th><th scope="col">Lip.</th></tr></thead><tbody>${rows}</tbody></table><p class="meal-extra">Fibres ${gramText(m.fiber_g)} · sucres ${gramText(m.sugars_g)} · AG saturés ${gramText(m.sat_fat_g)} · sel ${gramText(m.salt_g)}</p>${m.remarks ? `<p class="meal-remarks">${esc(m.remarks)}</p>` : ""}${m.note ? `<p class="meal-extra"><b>Précision :</b> ${esc(m.note)}</p>` : ""}${MEAL_CONFIDENCE[m.confidence] ? `<p class="hint">${MEAL_CONFIDENCE[m.confidence]} (calculée par l’IA).</p>` : ""}${(m.items || []).some(x => x.source === "off") ? `<p class="hint">${OFF_CREDIT}</p>` : ""}</div>`;
}
function renderNutrition() {
  const now = today(),
    day = nutritionDay,
    dayMeals = meals.filter(m => m.meal_date === day),
    nav = `<div class="weekbar card"><div class="weeknav"><button class="smallbtn" id="prevday" aria-label="Jour précédent" title="Jour précédent">‹</button><div class="weekdate-label"><button type="button" class="week-current" id="nutritiontoday" title="Revenir à aujourd’hui">${day === now ? "Aujourd’hui" : "Journée du"}</button><input id="nutritiondate" type="date" value="${day}" max="${now}" aria-label="Journée du"></div><button class="smallbtn" id="nextday" aria-label="Jour suivant" title="Jour suivant" ${day >= now ? "disabled" : ""}>›</button></div></div>`;
  const list = dayMeals.length
    ? dayMeals
        .map(m => {
          const open = mealExpanded.has(m.id);
          return `<article class="entry meal-entry ${open ? "open" : ""}"><div class="meal-head"><button type="button" class="smallbtn section-collapse" data-toggle-meal="${m.id}" aria-expanded="${open}" aria-label="${open ? "Masquer le détail" : "Voir le détail"}">${open ? "−" : "＋"}</button><div class="meal-title" data-toggle-meal="${m.id}"><span class="sessiondate">${esc(m.meal_time)}</span><h3>${esc(m.title)}</h3>${m.pending ? `<span class="tracked-tag">En attente</span>` : ""}<small>${kcalText(m.kcal)} kcal · P ${gramText(m.protein_g)} · G ${gramText(m.carbs_g)} · L ${gramText(m.fat_g)}</small></div><div class="entryactions"><button class="smallbtn" data-edit-meal="${m.id}" aria-label="Modifier" title="Modifier"><svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9a2.83 2.83 0 0 0-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg></button><button class="smallbtn delete" data-del-meal="${m.id}" aria-label="Supprimer" title="Supprimer"><svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6 6 18"/></svg></button></div></div>${open ? mealDetail(m) : ""}</article>`;
        })
        .join("")
    : sectionEmpty("Pas de repas enregistré ce jour");
  // 7 derniers jours (jusqu’au jour affiché) : seuls les jours avec des repas ; un toucher affiche la journée.
  const days = Array.from({length: 7}, (_, i) => addDays(day, -i)).filter(d => meals.some(m => m.meal_date === d)),
    history = days
      .map(d => {
        const t = sumNutrients(meals.filter(m => m.meal_date === d)),
          n = meals.filter(m => m.meal_date === d).length;
        return `<button type="button" class="nutrition-day-row ${d === day ? "active" : ""}" data-nutrition-day="${d}"><span>${esc(dayLabel(d))}</span>${n ? `<strong>${kcalText(t.kcal)} kcal</strong><small>P ${gramText(t.protein_g)} · G ${gramText(t.carbs_g)} · L ${gramText(t.fat_g)} · F ${gramText(t.fiber_g)}</small>` : `<small class="muted">Aucun repas</small>`}</button>`;
      })
      .join("");
  $("#nutritionboard").innerHTML =
    `${nav}${nutritionSummary(sumNutrients(dayMeals), dayMeals)}<div class="weekheading"><h2>Repas</h2><button type="button" class="smallbtn weekheading-action" id="addmeal" aria-label="Ajouter un repas" title="Ajouter un repas">${ADD_ICON}</button><span>${dayMeals.length}</span></div><div class="entries">${list}</div><div class="weekheading"><h2>7 derniers jours</h2></div>${history ? `<div class="nutrition-history card">${history}</div>` : sectionEmpty("Aucun repas ces 7 derniers jours")}`;
  $("#prevday").onclick = () => changeNutritionDay(addDays(day, -1));
  $("#nextday").onclick = () => changeNutritionDay(addDays(day, 1));
  $("#nutritiontoday").onclick = () => changeNutritionDay(now);
  $("#nutritiondate").onchange = e => changeNutritionDay(e.target.value);
  $("#addmeal").onclick = () => openMeal(null);
  const profile = $("#nutritionprofile");
  if (profile) profile.onclick = () => switchView("account");
  const board = $("#nutritionboard");
  board.querySelectorAll("[data-toggle-meal]").forEach(
    b =>
      (b.onclick = () => {
        const id = b.dataset.toggleMeal;
        if (mealExpanded.has(id)) mealExpanded.delete(id);
        else mealExpanded.add(id);
        renderNutrition();
      })
  );
  board
    .querySelectorAll("[data-nutrition-day]")
    .forEach(b => (b.onclick = () => changeNutritionDay(b.dataset.nutritionDay)));
  board
    .querySelectorAll("[data-edit-meal]")
    .forEach(b => (b.onclick = () => openMeal(meals.find(m => m.id === b.dataset.editMeal))));
  board.querySelectorAll("[data-del-meal]").forEach(
    b =>
      (b.onclick = async () => {
        if (!confirm("Supprimer ce repas ?")) return;
        try {
          await api("/meals/" + b.dataset.delMeal, {method: "DELETE"});
        } catch (e) {
          toast(e.message);
        }
        loadNutrition();
      })
  );
}

// ----- Saisie d’un repas -----
function mealItemRow(item = {}) {
  return `<div class="meal-item-row"><input name="item_name" maxlength="100" placeholder="Aliment" aria-label="Aliment" value="${esc(item.name || "")}"><input name="item_quantity" maxlength="40" placeholder="Quantité (ex. 150 g)" aria-label="Quantité" value="${esc(item.quantity || "")}"><button type="button" class="smallbtn delete" data-remove-item aria-label="Retirer cet aliment" title="Retirer">×</button></div>`;
}
function renderMealItems(items) {
  $("#mealitems").innerHTML = items.map(mealItemRow).join("");
}
function mealItemsInput() {
  return [...$("#mealitems").querySelectorAll(".meal-item-row")]
    .map(r => ({name: r.children[0].value.trim(), quantity: r.children[1].value.trim()}))
    .filter(x => x.name);
}
// Produits scannés du repas : valeurs de l’étiquette, sans analyse.
function renderMealScanned() {
  $("#mealscanned").innerHTML = mealDraft.scanned
    .map(
      (x, i) =>
        `<div class="meal-scanned-row"><div><b>${esc(x.name)}</b>${foodBadges(x)}<small>${esc(x.quantity)} · ${kcalText(x.kcal)} kcal</small></div><button type="button" class="smallbtn delete" data-remove-scanned="${i}" aria-label="Retirer ce produit" title="Retirer">×</button></div>`
    )
    .join("");
}
function renderMealPhoto() {
  $("#mealphoto").hidden = !mealDraft.photo;
  $("#mealphotohint").hidden = !mealDraft.photo;
  $("#mealphoto img").src = mealDraft.photo || "";
}
const mealDescription = () => $("#mealform").elements.description.value.trim();
const mealNeedsComposition = () =>
  !!(mealDescription() || (mealDraft.photo !== mealDraft.recognizedPhoto && mealDraft.photo));
const mealNeedsAnalysis = () => mealItemsInput().length > 0 && !mealDraft.analysis;
function renderMealResult() {
  const draft = mealDraft,
    rows = mealItemsInput(),
    a = draft.analysis,
    items = [...draft.scanned, ...(a?.items || [])],
    pendingSource = mealNeedsComposition(),
    pendingIndicators = rows.length > 0 && !a,
    busy = draft.action || draft.saving;
  $("#findmealfoods").disabled = !!(busy || !draft.aiEnabled || (!draft.photo && !mealDescription()));
  $("#mealanalyze").disabled = !!(
    busy ||
    pendingSource ||
    (!rows.length && !draft.scanned.length) ||
    (rows.length && !draft.aiEnabled)
  );
  $("#mealsave").disabled = !!(busy || pendingSource || pendingIndicators || !items.length);
  $("#mealempty").hidden = draft.scanned.length > 0 || $("#mealitems").childElementCount > 0;

  const hint = $("#mealnutritionhint");
  hint.hidden = !!draft.action || (!pendingSource && !pendingIndicators);
  hint.textContent = pendingSource
    ? "Trouve les aliments de la photo ou de la description avant d’analyser les indicateurs."
    : "Relis les aliments et les portions, puis analyse les indicateurs.";

  const result = $("#mealresult");
  result.hidden = !!draft.action || pendingSource || pendingIndicators || !items.length || !draft.showIndicators;
  if (result.hidden) return;
  const totals = sumNutrients(items);
  result.innerHTML =
    `<p class="meal-result-total"><strong>${kcalText(totals.kcal)} kcal</strong> · P ${gramText(totals.protein_g)} · G ${gramText(totals.carbs_g)} · L ${gramText(totals.fat_g)}</p>` +
    mealDetail({...totals, items, remarks: a?.remarks, confidence: a?.confidence});
}
function mealInputChanged() {
  mealDraft.revision++;
  renderMealResult();
}
function mealRowsChanged() {
  mealDraft.analysis = null;
  mealInputChanged();
}
function openMeal(meal) {
  const form = $("#mealform"),
    f = form.elements,
    scanned = (meal?.items || []).filter(x => x.source === "off"),
    others = (meal?.items || []).filter(x => x.source !== "off");
  form.reset();
  $("#mealmanual").hidden = true;
  $("#showmealmanual").setAttribute("aria-expanded", "false");
  const draft = (mealDraft = {
    id: meal?.id || null,
    photo: "",
    recognizedPhoto: "",
    scanned,
    analysis: others.length ? {items: others, confidence: meal.confidence, remarks: meal.remarks} : null,
    action: null,
    aiEnabled: !!user?.is_ai,
    showIndicators: !!meal,
    revision: 0,
    saving: false,
    clientId: null,
  });
  $("#mealdialogtitle").textContent = meal ? "Modifier le repas" : "Nouveau repas";
  f.meal_date.max = today();
  f.meal_date.value = meal?.meal_date || nutritionDay || today();
  f.meal_time.value = meal?.meal_time || (f.meal_date.value === today() ? nowTime() : "12:00");
  f.title.value = meal?.title || "";
  f.note.value = meal?.note || "";
  renderMealItems(others.map(x => ({name: x.name, quantity: x.quantity})));
  renderMealScanned();
  renderMealPhoto();
  renderMealResult();
  $("#mealerror").textContent = "";
  $("#mealcompositionprogress").hidden = true;
  $("#mealnutritionprogress").hidden = true;
  $("#mealphoto").classList.remove("scanning");
  $("#mealdialog").showModal();
  // Analyse indisponible sans clé OpenAI : on l’indique tout de suite (les produits scannés restent possibles).
  sendApi("/meal-analysis", "GET")
    .then(d => {
      if (d.enabled || draft !== mealDraft) return;
      draft.aiEnabled = false;
      $("#mealerror").textContent =
        "L’IA est indisponible. Les produits scannés utilisent les valeurs de leur étiquette.";
      renderMealResult();
    })
    .catch(() => {});
}
// Produit scanné ajouté depuis la fenêtre de scan (scan.js).
function addScannedItem(item) {
  mealDraft.scanned.push(item);
  renderMealScanned();
  mealInputChanged();
}
$("#pickmealphoto").onclick = () => $("#mealform").elements.photo.click();
$("#showmealmanual").onclick = () => {
  $("#mealmanual").hidden = false;
  $("#showmealmanual").setAttribute("aria-expanded", "true");
  $("#mealform").elements.description.focus();
};
$("#mealform").elements.photo.onchange = async e => {
  const file = e.target.files[0],
    draft = mealDraft;
  e.target.value = "";
  if (!file) return;
  $("#mealerror").textContent = "";
  try {
    draft.photo = await shrinkPhoto(file);
  } catch (x) {
    if (draft === mealDraft) $("#mealerror").textContent = x.message;
  }
  if (draft !== mealDraft) return;
  renderMealPhoto();
  mealInputChanged();
};
$("#mealphotoremove").onclick = () => {
  mealDraft.photo = "";
  mealDraft.recognizedPhoto = "";
  renderMealPhoto();
  mealInputChanged();
};
$("#addmealitem").onclick = () => {
  $("#mealitems").insertAdjacentHTML("beforeend", mealItemRow());
  $("#mealitems").lastElementChild.children[0].focus();
  renderMealResult();
};
$("#scanmealitem").onclick = () => openScan();
$("#mealitems").onclick = e => {
  const button = e.target.closest("[data-remove-item]");
  if (!button) return;
  button.parentElement.remove();
  mealRowsChanged();
};
$("#mealscanned").onclick = e => {
  const button = e.target.closest("[data-remove-scanned]");
  if (!button) return;
  mealDraft.scanned.splice(Number(button.dataset.removeScanned), 1);
  renderMealScanned();
  mealInputChanged();
};
$("#mealitems").oninput = mealRowsChanged;
$("#mealform").elements.note.oninput = mealRowsChanged;
$("#mealform").elements.description.oninput = mealInputChanged;

async function requestMealAnalysis(stage, fields, progress, onResult) {
  const draft = mealDraft,
    revision = draft.revision,
    composition = stage === "composition";
  $("#mealerror").textContent = "";
  if (!navigator.onLine) {
    $("#mealerror").textContent = OFFLINE_MESSAGE;
    return;
  }
  draft.action = stage;
  renderMealResult();
  if (composition) $("#mealphoto").classList.add("scanning");
  aiWaitStart(progress, composition ? "Recherche des aliments…" : "Analyse des indicateurs…");
  try {
    const data = await sendApi("/meal-analysis", "POST", {stage, ...fields}, MEAL_TIMEOUT);
    if (draft !== mealDraft) return;
    if (revision !== draft.revision) {
      $("#mealerror").textContent =
        "La saisie a changé pendant l’analyse. Relance-la pour obtenir le nouveau résultat.";
      return;
    }
    const completed = onResult(data);
    $("#mealphoto").classList.remove("scanning");
    if (completed) await aiWaitDone(progress, composition ? "Aliments trouvés" : "Indicateurs calculés");
  } catch (x) {
    if (draft === mealDraft) $("#mealerror").textContent = x.offline ? OFFLINE_MESSAGE : x.message;
  } finally {
    if (draft === mealDraft) {
      draft.action = null;
      progress.hidden = true;
      $("#mealphoto").classList.remove("scanning");
      renderMealResult();
    }
  }
}

$("#findmealfoods").onclick = () => {
  const f = $("#mealform").elements,
    draft = mealDraft,
    items = mealItemsInput();
  return requestMealAnalysis(
    "composition",
    {
      photo: draft.photo || null,
      description: mealDescription(),
      items,
      note: f.note.value.trim(),
      known: draft.scanned.map(x => ({name: x.name, quantity: x.quantity})),
    },
    $("#mealcompositionprogress"),
    ({composition}) => {
      if (composition.items.length || items.length || draft.scanned.length) {
        draft.recognizedPhoto = draft.photo;
        f.description.value = "";
      }
      if (!composition.items.length) {
        $("#mealerror").textContent = composition.remarks || "Aucun nouvel aliment reconnu.";
        return false;
      }
      if (!f.title.value.trim()) f.title.value = composition.title;
      renderMealItems(composition.items);
      mealRowsChanged();
      return true;
    }
  );
};

$("#mealanalyze").onclick = () => {
  const draft = mealDraft,
    f = $("#mealform").elements,
    items = mealItemsInput();
  if (!items.length) {
    // Pour les produits scannés, les valeurs nutritionnelles viennent de l’étiquette.
    draft.showIndicators = true;
    renderMealResult();
    return;
  }
  return requestMealAnalysis(
    "nutrition",
    {items, note: f.note.value.trim()},
    $("#mealnutritionprogress"),
    ({analysis}) => {
      draft.analysis = analysis;
      draft.showIndicators = true;
      if (!f.title.value.trim()) f.title.value = analysis.title;
      return true;
    }
  );
};
$("#mealform").onsubmit = async e => {
  e.preventDefault();
  const f = e.target.elements,
    draft = mealDraft,
    a = draft.analysis,
    aiItems = a?.items || [],
    items = [...draft.scanned, ...aiItems];
  if (draft.action || draft.saving || mealNeedsComposition() || mealNeedsAnalysis()) return;
  if (!items.length) {
    $("#mealerror").textContent = "Aucun aliment : scanne un produit ou complète la saisie et lance l’analyse.";
    return;
  }
  const body = {
    meal_date: f.meal_date.value,
    meal_time: f.meal_time.value,
    title: f.title.value.trim() || draft.scanned[0]?.name || aiItems[0]?.name || "Repas",
    note: f.note.value.trim(),
    items,
    confidence: aiItems.length ? a.confidence : "",
    remarks: aiItems.length ? a.remarks : "",
    // Totaux : recalculés par le serveur ; envoyés pour l’affichage immédiat hors ligne.
    ...sumNutrients(items),
  };
  draft.saving = true;
  $("#mealsave").disabled = true;
  try {
    if (draft.id) await api("/meals/" + draft.id, {method: "PUT", body: JSON.stringify(body)});
    else {
      draft.clientId ||= crypto.randomUUID();
      await api("/meals", {method: "POST", body: JSON.stringify({...body, client_id: draft.clientId})});
    }
  } catch (x) {
    if (draft === mealDraft) $("#mealerror").textContent = x.message;
    return;
  } finally {
    draft.saving = false;
    if (draft === mealDraft) renderMealResult();
  }
  if (draft === mealDraft) $("#mealdialog").close();
  toast("Repas enregistré.");
  nutritionDay = body.meal_date;
  loadNutrition();
};
$("#closemeal").onclick = () => $("#mealdialog").close();
