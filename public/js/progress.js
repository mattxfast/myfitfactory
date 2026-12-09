// myFitFactory — courbes hebdomadaires de progression et graphiques réutilisés dans le bilan mensuel.
// Les séries de GET /api/progress restent disponibles hors ligne.
// Scripts classiques chargés dans l’ordre par index.html (portée globale partagée) ; boot.js démarre l’application en dernier.

const PROGRESS_PERIODS = [3, 6, 12];
let progressMonths = 6;
let progressData = null;
async function loadProgress() {
  try {
    progressData = await api("/progress");
  } catch {}
  if (!$("#view-prs").hidden) renderPrs();
}
// Origines regroupées comme sur la page Séances : « Mes WOD » = WOD de la programmation + WOD générés.
const PROGRESS_SOURCES = [
  [["prog", "daily"], "Mes WOD"],
  [["box"], "WOD de la box"],
  [["libre"], "Séances libres"],
];
const progressSourceCount = (bySource, keys) => keys.reduce((n, k) => n + (bySource?.[k] || 0), 0);
const progressPlural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
// Barres horizontales (une seule série : longueur = valeur, texte en clair) : répartition, mouvements.
function progressBars(rows) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return rows
    .map(
      r =>
        `<div class="progress-row"${r.level == null ? "" : ' data-cardio-level="' + r.level + '"'}><span>${esc(r.label)}</span><span class="progress-track"><span class="progress-fill" style="width:${Math.max(r.value ? 3 : 0, Math.round((r.value / max) * 100))}%"></span></span><strong>${r.value}</strong></div>`
    )
    .join("");
}
// Un toucher ou un survol affiche le détail de la semaine.
function progressWeekChart(weeks, label, curve) {
  const height = 132,
    left = 22,
    right = 4,
    width = curve ? 340 : Math.max(340, left + right + weeks.length * 24),
    top = 8,
    bottom = 20,
    max = weeks.reduce((max, w) => Math.max(max, w.count), 2),
    step = Math.ceil(max / 2),
    axisMax = step * 2,
    plotW = width - left - right,
    plotH = height - top - bottom,
    col = plotW / weeks.length,
    barW = Math.min(18, col - 6),
    center = i => left + (i + 0.5) * col,
    labelStep = curve ? Math.max(3, Math.ceil(weeks.length / 6)) : 3,
    y = v => top + plotH - (v / axisMax) * plotH;
  const grid = [0, step, axisMax]
    .map(
      v =>
        `<line class="progress-grid" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"/><text class="progress-axis" x="${left - 5}" y="${y(v) + 3}" text-anchor="end">${v}</text>`
    )
    .join("");
  const line = curve
    ? `<polyline fill="none" stroke="var(--chart-mark)" stroke-width="2" stroke-linejoin="round" points="${weeks
        .map((w, i) => `${center(i)},${y(w.count)}`)
        .join(" ")}"/>`
    : "";
  const marks = weeks
    .map((w, i) => {
      const x = left + i * col + (col - barW) / 2,
        h = (w.count / axisMax) * plotH,
        r = Math.min(4, h / 2, barW / 2),
        base = top + plotH,
        // Barre arrondie en haut seulement, posée sur la ligne de base.
        mark = curve
          ? `<circle class="progress-mark" cx="${center(i)}" cy="${y(w.count)}" r="2.5"/>`
          : h
            ? `<path class="progress-mark" d="M${x},${base}V${base - h + r}Q${x},${base - h} ${x + r},${base - h}H${x + barW - r}Q${x + barW},${base - h} ${x + barW},${base - h + r}V${base}Z"/>`
            : "",
        label =
          i === 0 || i === weeks.length - 1 || (i % labelStep === 0 && i < weeks.length - 2)
            ? `<text class="progress-axis" x="${Math.min(center(i), width - 15)}" y="${height - 6}" text-anchor="middle">${w.week_start.slice(8, 10)}/${w.week_start.slice(5, 7)}</text>`
            : "";
      return `<g data-progress-week="${i}">${mark}<rect class="progress-hit" x="${left + i * col}" y="${top}" width="${col}" height="${plotH}"/>${label}</g>`;
    })
    .join("");
  const scroll = width > 340;
  return `<div class="progress-chart-scroll"${scroll ? ' tabindex="0" role="region" aria-label="' + esc(label) + ', défilement horizontal"' : ""}><svg class="progress-chart" viewBox="0 0 ${width} ${height}"${scroll ? ` style="min-width:${width}px"` : ""} role="img" aria-label="${esc(label)}">${grid}${line}${marks}</svg></div>`;
}
const progressWeekCaption = (w, cardio, last) =>
  (last && !cardio ? "Cette semaine" : "Semaine du " + fmt(w.week_start)) +
  (cardio
    ? " · " + w.count + (w.count === 1 ? " exposition cardio intense" : " expositions cardio intenses")
    : " : " + progressPlural(w.count, "séance"));
function progressWeekSeries(weeks, cardio = false, curve = false) {
  const title = cardio ? "Expositions cardio intenses par semaine" : "Séances par semaine";
  return `<div data-progress-series="${cardio ? "cardio" : "sessions"}"><h4 class="progress-title">${title}</h4>
    <p class="progress-caption" aria-live="polite">${esc(progressWeekCaption(curve ? weeks.at(-1) : weeks[0], cardio, curve || weeks.length === 1))}</p>${progressWeekChart(weeks, title, curve)}</div>`;
}
function renderCardioStats(cardio) {
  if (!cardio?.weeks?.length) return "";
  const rows = CARDIO_INTENSITY_LABELS.map((label, level) => ({label, level, value: cardio.by_intensity[level]}));
  rows.push({label: "Non renseignée", level: "unreported", value: cardio.by_intensity.unreported});
  return (
    progressWeekSeries(cardio.weeks, true) +
    `<h4 class="progress-title">Séances par intensité cardiovasculaire</h4>${progressBars(rows)}`
  );
}
function progressVisibleWeeks(weeks) {
  if (!weeks?.length) return [];
  const [year, month] = progressData.to.split("-").map(Number),
    start = new Date(Date.UTC(year, month - progressMonths, 1)).toISOString().slice(0, 10),
    firstWeek = mondayOf(start);
  return weeks.filter(w => w.week_start >= firstWeek);
}
function renderProgressSection() {
  const key = "records:progress",
    collapsed = !!window.cfPrCategorySections[key],
    weeks = progressVisibleWeeks(progressData?.weeks),
    cardio = progressVisibleWeeks(progressData?.cardio?.weeks);
  let body = `<div class="admin-row section-empty"><span>${progressData ? "Aucune séance enregistrée" : "Progression indisponible pour l’instant"}</span></div>`;
  if (weeks.length) {
    const options = PROGRESS_PERIODS.map(
      months => `<option value="${months}"${months === progressMonths ? " selected" : ""}>${months} mois</option>`
    ).join("");
    body =
      `<label>Période <select data-progress-period>${options}</select></label>` +
      `<p class="progress-period">Du ${esc(fmt(weeks[0].week_start))} au ${esc(fmt(progressData.to))} · semaine en cours partielle</p>` +
      progressWeekSeries(weeks, false, true) +
      (cardio.length
        ? progressWeekSeries(cardio, true, true) +
          '<p class="hint">Les expositions cardio correspondent aux niveaux 3 et 4 renseignés.</p>'
        : "");
  }
  return `<section class="admin-group pr-category-group ${collapsed ? "collapsed" : ""}" data-pr-category="${key}"><div class="admin-group-title" role="button" tabindex="0" data-toggle-pr-category="${key}" aria-expanded="${!collapsed}"><span class="admin-collapse-indicator">${collapsed ? "＋" : "−"}</span><span>PROGRESSION</span></div><div class="admin-group-body"><div class="progress-body">${body}</div></div></section>`;
}
function bindProgressSection(root) {
  const period = root.querySelector("[data-progress-period]");
  if (!period) return;
  period.onchange = () => {
    progressMonths = Number(period.value);
    renderPrs();
    root.querySelector("[data-progress-period]")?.focus({preventScroll: true});
  };
  bindProgressChart(root.querySelector('[data-progress-series="sessions"]'), progressVisibleWeeks(progressData.weeks));
  bindProgressChart(
    root.querySelector('[data-progress-series="cardio"]'),
    progressVisibleWeeks(progressData.cardio?.weeks),
    true
  );
}
function bindProgressChart(series, weeks, cardio = false) {
  const chart = series?.querySelector(".progress-chart"),
    caption = series?.querySelector(".progress-caption");
  if (!chart || !caption) return;
  const show = g => {
    const i = Number(g.dataset.progressWeek);
    chart.querySelector(".active")?.classList.remove("active");
    g.classList.add("active");
    chart.classList.add("has-active");
    caption.textContent = progressWeekCaption(weeks[i], cardio, i === weeks.length - 1);
  };
  chart.querySelectorAll("[data-progress-week]").forEach(g => {
    g.onpointerenter = () => show(g);
    g.onclick = () => show(g);
  });
}
