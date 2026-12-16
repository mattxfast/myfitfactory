let energyRequest = 0;
function clearEnergy() {
  energyRequest++;
  $("#view-health").replaceChildren();
}
async function loadEnergy(day = "", period = 1) {
  const box = $("#view-health"),
    owner = user?.id,
    seq = ++energyRequest;
  const active = () => user?.id === owner && user?.private_energy && !box.hidden && seq === energyRequest;
  if (!active()) return;
  box.textContent = "Calcul de ta réserve…";
  try {
    const {
      series,
      days,
      day: requested,
      until,
      meta,
      job,
      today: now,
      version,
    } = await sendApi("/health?local=1" + (day ? "&day=" + encodeURIComponent(day) : ""), "GET", null, 30000);
    if (!active()) return;
    const {replay} = await import("/js/energy-model.js");
    if (!active()) return;
    const map = new Map(days.map(d => [d.day, d]));
    for (const x of series) Object.assign(map.get(x.day), JSON.parse(x.payload));
    const rows = replay(days, requested, until).slice(-91, -1);
    const missing = map.get(requested).missing || [];
    const names = {
      hr: "fréquence cardiaque",
      steps: "pas",
      sleep: "sommeil",
      rest: "pouls au repos",
      hrv: "variabilité",
    };
    const d = rows.at(-1),
      pts = d.points;
    const fmt = date =>
      new Date(date + "T12:00Z").toLocaleDateString("fr-FR", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Europe/Paris",
      });
    const time = t =>
      new Date(t).toLocaleTimeString("fr-FR", {hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris"});
    const signed = n => (n == null ? "—" : (n > 0 ? "+" : "") + n);
    const sleep = m => (m == null ? "—" : Math.floor(m / 60) + " h " + String(Math.round(m % 60)).padStart(2, "0"));
    const item = (k, v) => "<div><span>" + esc(k) + "</span><strong>" + esc(String(v ?? "—")) + "</strong></div>";
    const dateInput = (id, value) =>
      '<input type="date" id="' + id + '" min="2000-01-01" max="' + esc(now) + '" value="' + esc(value) + '" required>';
    const select = [1, 7, 30, 90]
      .map(
        n =>
          '<button class="' +
          (period === n ? "primary" : "smallbtn") +
          '" data-days="' +
          n +
          '" aria-pressed="' +
          (period === n) +
          '">' +
          (n === 1 ? "Jour" : n + " j") +
          "</button>"
      )
      .join("");
    const progress = job && !job.error && job.cursor < job.until_day;
    const latest =
      meta.latest && meta.latest !== d.day
        ? '<button class="primary" id="er-latest">Dernières mesures · ' + esc(fmt(meta.latest)) + "</button>"
        : "";
    const labels = ["Sommeil", "Repos probable", "Séance", "Activité", "Stress possible", "Éveil", "Inconnu"];
    const colors = ["--macro-protein", "--green", "--danger", "--macro-carbs", "--danger", "--muted", "--line"];
    const axis =
      new Date(d.day + "T12:00Z").getUTCDay() === 0 && d.day.slice(8) >= "25"
        ? {"03": 92, 10: 100}[d.day.slice(5, 7)] || 96
        : 96;
    const chart = pts
      .map((x, i) => {
        const color = colors[labels.indexOf(x.kind)],
          pos = (i * 600) / axis;
        const before = pts[i - 1]?.value;
        return (
          '<rect x="' +
          pos +
          '" width="' +
          (600 / axis + 0.15) +
          '" y="106" height="6" fill="var(' +
          color +
          ')" />' +
          (x.value == null
            ? ""
            : '<line x1="' +
              pos +
              '" y1="' +
              (100 - (before ?? x.value)) +
              '" x2="' +
              (pos + 600 / axis) +
              '" y2="' +
              (100 - x.value) +
              '" stroke="var(--ink)" stroke-width="2.5" vector-effect="non-scaling-stroke" ' +
              (x.estimated ? 'stroke-dasharray="3 2"' : "") +
              "/>")
        );
      })
      .join("");
    const chartBody =
      '<svg id="er-chart" viewBox="0 -3 600 118" preserveAspectRatio="none" aria-label="Courbe de réserve de zéro à cent"><path d="M0 0H600 M0 50H600 M0 100H600" stroke="var(--line)" />' +
      chart +
      '<line id="er-pointer" y1="0" y2="112" stroke="var(--wod-block-accent)" stroke-width="2"/></svg><div class="er-row"><small>0 h</small><small>6 h</small><small>12 h</small><small>18 h</small><small>24 h</small></div><input id="er-slider" type="range" min="0" max="' +
      Math.max(0, pts.length - 1) +
      '" aria-label="Explorer les quarts d’heure"><output id="er-detail"></output><div class="er-key">' +
      labels
        .map((l, i) =>
          pts.some(x => x.kind === l) ? '<span><b style="color:var(' + colors[i] + ')">●</b> ' + esc(l) + "</span>" : ""
        )
        .join("") +
      "</div>";
    const list = rows.slice(-period).reverse(),
      known = list.filter(x => x.wake != null);
    const table =
      "<p>" +
      known.length +
      " réveils estimés · " +
      known.filter(x => x.wake < 50).length +
      ' sous 50/100</p><div class="er-table"><small>Jour</small><small>Nuit</small><small>Réveil</small><small>Séances</small><small>Fin</small>' +
      list
        .map(
          x =>
            '<button class="smallbtn" data-date="' +
            esc(x.day) +
            '">' +
            esc(x.day.slice(5).split("-").reverse().join("/")) +
            "</button><span>" +
            esc(sleep(x.minutes)) +
            "</span><span>" +
            esc(String(x.wake ?? "—")) +
            "</span><span>" +
            x.sessions +
            "</span><span>" +
            esc(String(x.score ?? "—")) +
            "</span>"
        )
        .join("") +
      "</div>";
    const fields = [
      ["fatigue", "Fatigue"],
      ["stress", "Stress ressenti"],
      ["soreness", "Courbatures"],
    ]
      .map(
        ([key, title]) =>
          "<label>" +
          esc(title) +
          '<select name="' +
          key +
          '" required><option value="">—</option>' +
          [1, 2, 3, 4, 5]
            .map(v => "<option " + (d.feedback[key] === v ? "selected" : "") + ">" + v + "</option>")
            .join("") +
          "</select></label>"
      )
      .join("");
    box.innerHTML =
      `<div class="weekbar card"><div class="weeknav">
<button class="smallbtn" id="er-prev" aria-label="Jour précédent" ${d.day === "2000-01-01" ? "disabled" : ""}>‹</button>
<div class="weekdate-label"><button type="button" class="week-current" id="er-today" title="Revenir à aujourd’hui" aria-label="Revenir à aujourd’hui">${d.day === now ? "Aujourd’hui" : "Journée du"}</button>
<input id="er-day" type="date" aria-label="Journée du" value="${esc(d.day)}" min="2000-01-01" max="${esc(now)}"></div>
<button class="smallbtn" id="er-next" aria-label="Jour suivant" ${d.day >= now ? "disabled" : ""}>›</button>
</div></div><div class="er-period" role="group" aria-label="Période">` +
      select +
      "</div>" +
      '<div class="weekheading"><h2>Energy Reserve</h2><span>Privé · ' +
      esc(version) +
      '</span></div><section class="er-panel card"><small>' +
      esc(fmt(d.day)) +
      '</small><div class="er-score">' +
      (d.score == null ? "—" : d.score) +
      "<small> / 100</small></div>" +
      (d.score == null
        ? "<p>Mesures insuffisantes pour estimer la réserve " +
          (d.day === now ? "actuelle" : "en fin de journée") +
          ".</p>"
        : "<p>À " +
          esc(time(d.at) === "00:00" ? "24:00" : time(d.at)) +
          " · " +
          (d.trend > 0 ? "En hausse" : d.trend < 0 ? "En baisse" : "Stable") +
          "</p>") +
      (missing.length
        ? "<p>Import partiel · données non actualisées pour " + esc(missing.map(k => names[k]).join(", ")) + "</p>"
        : "") +
      "<p>Confiance · " +
      esc(d.confidence) +
      " · " +
      d.coverage +
      " % des intervalles renseignés</p>" +
      (d.calibrating ? "<p>Calibration · départ estimé à 40/100 après interruption ou au premier relevé.</p>" : "") +
      '<div class="nutrition-energy">' +
      item("Au réveil", d.wake) +
      item("Depuis le réveil", d.wake != null && d.score != null ? signed(d.score - d.wake) : "—") +
      item("Recharge", d.coverage ? "+" + d.gain : "—") +
      item("Dépense", d.coverage ? "−" + d.spent : "—") +
      "</div>" +
      latest +
      "</section>" +
      '<div class="weekheading"><h2>' +
      (period === 1 ? "Au fil de la journée" : "Historique · " + period + " jours") +
      '</h2></div><section class="er-panel card">' +
      (period === 1 ? chartBody : table) +
      "</section>" +
      '<div class="weekheading"><h2>Récupération</h2></div><section class="er-panel card"><div class="nutrition-energy">' +
      item("Sommeil", sleep(d.minutes)) +
      item("VFC", d.hrv ? Math.round(d.hrv) + " ms" : null) +
      item("FC au repos", d.rest ? d.rest + " bpm" : null) +
      item("Disponibilité", d.readiness == null ? null : d.readiness + "/100") +
      item("Séances", d.sessions) +
      item("Charge pondérée · 7 j", d.load7 + " min") +
      "</div>" +
      d.factors.map(s => "<p>" + esc(s) + "</p>").join("") +
      (Object.keys(d.muscles).length
        ? '<h4>Récupération musculaire estimée</h4><div class="nutrition-energy">' +
          Object.entries(d.muscles)
            .map(([k, v]) => item(k, v + "/100"))
            .join("") +
          "</div><small>Estimation indirecte selon les mouvements reconnus et le ressenti.</small>"
        : "") +
      "<small>Modèle expérimental de bien-être. Croise ces estimations avec ton ressenti avant de choisir ton entraînement.</small></section>" +
      '<div class="weekheading"><h2>Mon ressenti</h2></div><form class="er-panel card" id="er-feel"><small>1 · très faible à 5 · très élevé</small><div class="er-grid">' +
      fields +
      '</div><button class="primary">Enregistrer mon ressenti</button></form>' +
      '<div class="weekheading"><h2>Google Health</h2></div><section class="er-panel card"><p>Dernière synchronisation · ' +
      esc(meta.synced ? new Date(meta.synced).toLocaleString("fr-FR", {timeZone: "Europe/Paris"}) : "aucune") +
      "</p><p>" +
      esc(
        job?.error
          ? "Import interrompu · " + job.error + " · Vérifie la connexion dans Mon compte puis relance l’import."
          : progress
            ? "Import en cours à partir du " + fmt(job.cursor)
            : "Heure de Paris · 90 jours maximum par import."
      ) +
      '</p><button class="smallbtn" id="er-refresh">Actualiser</button><form id="er-sync"><div class="er-row"><label>Du ' +
      dateInput("er-from", new Date(Date.parse(d.day) - 29 * 86400000).toISOString().slice(0, 10)) +
      "</label><label>Au " +
      dateInput("er-to", d.day) +
      '</label></div><button class="primary">Importer cette période</button></form>' +
      (job
        ? '<form id="er-options"><label><input type="checkbox" name="automatic" ' +
          (job.automatic ? "checked" : "") +
          '> Synchroniser hier et aujourd’hui chaque heure</label><label><input type="checkbox" name="coach" ' +
          (job.coach ? "checked" : "") +
          "> Partager mon bilan énergétique avec les clients autorisés de l’API de coaching (dont MCP)</label><button class='primary'>Enregistrer mes préférences</button></form>"
        : "") +
      '<button class="smallbtn" id="er-account">Gérer la connexion</button><button class="primary delete" id="er-erase">Effacer les données Santé</button></section>';
    const open = (date, n = 1) => loadEnergy(date, n);
    $("#er-day").onchange = e => {
      if (e.target.value) open(e.target.value, period);
    };
    $("#er-prev").onclick = () => open(addDays(d.day, -1), period);
    $("#er-next").onclick = () => open(addDays(d.day, 1), period);
    $("#er-today").onclick = () => open(now, period);
    if (latest) $("#er-latest").onclick = () => open(meta.latest);
    $("#er-refresh").onclick = () => open(d.day, period);
    $("#er-account").onclick = () => switchView("account");
    box.querySelectorAll("[data-days]").forEach(b => (b.onclick = () => open(d.day, +b.dataset.days)));
    box.querySelectorAll("[data-date]").forEach(b => (b.onclick = () => open(b.dataset.date)));
    if (period === 1 && pts.length) {
      const slider = $("#er-slider"),
        graph = $("#er-chart");
      const inspect = i => {
        const x = pts[i],
          px = ((i + 0.5) * 600) / axis;
        for (const k of ["x1", "x2"]) $("#er-pointer").setAttribute(k, px);
        slider.value = i;
        $("#er-detail").textContent = [
          time(x.t),
          x.kind + (x.estimated && x.kind !== "Inconnu" ? " (estimé)" : ""),
          x.value == null ? "" : x.value + "/100 (" + signed(x.delta) + ")",
          x.hr ? x.hr + " bpm" : "",
          x.steps != null ? x.steps + " pas" : "",
        ]
          .filter(Boolean)
          .join(" · ");
      };
      graph.onclick = e => inspect(Math.min(pts.length - 1, Math.floor((e.offsetX / graph.clientWidth) * axis)));
      slider.oninput = () => inspect(+slider.value);
      inspect(
        Math.max(
          0,
          pts.findLastIndex(x => x.value != null)
        )
      );
    }
    const save = async body => {
      if (!active()) return;
      try {
        await sendApi("/health", "POST", body);
        if (active()) open(d.day, period);
      } catch (err) {
        if (active()) alert(err.message);
      }
    };
    $("#er-feel").onsubmit = e => {
      e.preventDefault();
      const f = e.target.elements;
      save({
        action: "feedback",
        day: d.day,
        stress: +f.stress.value,
        fatigue: +f.fatigue.value,
        soreness: +f.soreness.value,
      });
    };
    $("#er-sync").onsubmit = e => {
      e.preventDefault();
      save({action: "sync", from: $("#er-from").value, to: $("#er-to").value});
    };
    if (job)
      $("#er-options").onsubmit = e => {
        e.preventDefault();
        const f = e.target.elements;
        save({action: "options", automatic: f.automatic.checked, coach: f.coach.checked});
      };
    $("#er-erase").onclick = () => {
      if (
        confirm(
          "Effacer définitivement les mesures importées, le ressenti et les préférences Santé ? La connexion Google et les séances sont conservées."
        )
      )
        save({action: "erase"});
    };
  } catch (err) {
    if (active()) box.textContent = "Santé indisponible · " + err.message;
  }
}
