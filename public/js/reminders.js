// FitFactory — rappels par notification (réglages du compte, abonnement de l’appareil).
// Scripts classiques chargés dans l’ordre par index.html (portée globale partagée) ; boot.js démarre l’application en dernier.

// Les réglages des rappels WOD et repas appartiennent au compte : ils sont les mêmes sur tous les appareils
// et modifiables hors ligne. Chaque appareil où les notifications sont autorisées est abonné pour recevoir les rappels.
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const urlKey = k => {
  const s = k.replace(/-/g, "+").replace(/_/g, "/"),
    b = atob(s + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};
function reminderChips(id, values, current, label, onChange) {
  $(id).innerHTML = values
    .map(
      v =>
        `<label><input type="radio" name="${id.slice(1)}" value="${v}" ${v === current ? "checked" : ""}><span>${label(v)}</span></label>`
    )
    .join("");
  $(id)
    .querySelectorAll("input")
    .forEach(input => {
      input.onchange = () => onChange(Number(input.value));
    });
}
async function saveReminders(key, values) {
  $("#reminderstatus").textContent = "";
  try {
    await api("/preferences", {method: "PUT", body: JSON.stringify({[key]: values})});
    Object.assign(preferences[key], values);
    toast("Rappel enregistré pour ton compte.");
    return true;
  } catch (e) {
    $("#reminderstatus").textContent = e.message;
    return false;
  }
}
// État de cet appareil : notifications non prises en charge, bloquées, à autoriser, ou abonnement actif.
async function deviceSubscription() {
  if (!pushSupported()) return null;
  return (await navigator.serviceWorker.ready).pushManager.getSubscription();
}
async function subscribeDevice(askPermission) {
  if (!pushSupported()) return false;
  if (Notification.permission !== "granted") {
    if (!askPermission || (await Notification.requestPermission()) !== "granted") return false;
  }
  const reg = await navigator.serviceWorker.ready,
    config = await sendApi("/push/config", "GET");
  let sub = await reg.pushManager.getSubscription();
  if (!sub)
    sub = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: urlKey(config.publicKey)});
  await sendApi("/push/subscribe", "POST", sub.toJSON());
  return true;
}
async function renderReminderDevice() {
  const hint = $("#reminderhint"),
    allow = $("#reminderallow"),
    enabled = !!(preferences?.reminders.enabled || preferences?.nutrition_reminders?.enabled);
  allow.hidden = true;
  hint.hidden = !enabled;
  $("#remindertest").hidden = !enabled;
  if (!enabled) return;
  if (!pushSupported()) {
    hint.textContent = isIos()
      ? "Sur iPhone, ajoute d’abord myFitFactory à l’écran d’accueil (iOS 16.4 minimum), puis ouvre l’app depuis son icône pour recevoir les rappels sur cet appareil."
      : "Ce navigateur ne permet pas les notifications : les rappels arriveront sur tes autres appareils.";
    return;
  }
  if (Notification.permission === "denied") {
    hint.textContent =
      "Les notifications sont bloquées sur cet appareil : autorise-les dans ses réglages (Notifications → myFitFactory).";
    return;
  }
  if (Notification.permission !== "granted") {
    hint.textContent = "Cet appareil ne reçoit pas encore les rappels.";
    allow.hidden = false;
    return;
  }
  // Autorisation déjà donnée : l’appareil est abonné automatiquement (rappels activés depuis un autre appareil).
  try {
    if (!(await deviceSubscription())) await subscribeDevice(false);
    hint.textContent = "Cet appareil reçoit les rappels.";
  } catch {
    hint.textContent = "Cet appareil sera abonné aux rappels au retour du réseau.";
  }
}
function renderReminderSettings(key, prefix, days, hours, dayLabel) {
  const r = preferences[key],
    checkbox = $(prefix + "enabled"),
    options = $(prefix + "options");
  checkbox.checked = !!r.enabled;
  options.hidden = !r.enabled;
  reminderChips(prefix + "days", days, r.days, dayLabel, async days => {
    if (!(await saveReminders(key, {days}))) renderReminders();
  });
  reminderChips(
    prefix + "hours",
    hours,
    r.hour,
    h => h + " h",
    async hour => {
      if (!(await saveReminders(key, {hour}))) renderReminders();
    }
  );
  checkbox.onchange = async () => {
    const enabled = checkbox.checked;
    if (!(await saveReminders(key, {enabled: enabled ? 1 : 0}))) {
      checkbox.checked = !enabled;
      return;
    }
    options.hidden = !enabled;
    if (enabled)
      try {
        await subscribeDevice(true);
      } catch {}
    renderReminderDevice();
  };
}
function renderReminders() {
  if (!preferences) return;
  const c = preferences.choices;
  renderReminderSettings("reminders", "#reminder", c.days, c.hours, v => v + " jours");
  $("#nutritionremindergroup").hidden = !preferences.nutrition_reminders;
  if (preferences.nutrition_reminders)
    renderReminderSettings("nutrition_reminders", "#nutritionreminder", c.nutrition_days, c.nutrition_hours, v =>
      v === 0 ? "Aujourd’hui" : v === 1 ? "1 jour" : v + " jours"
    );
  renderReminderDevice();
}
$("#reminderallow").onclick = async () => {
  try {
    if (!(await subscribeDevice(true)))
      $("#reminderstatus").textContent = "Notifications refusées : autorise-les dans les réglages de l’appareil.";
  } catch (e) {
    $("#reminderstatus").textContent = e.offline ? "Il faut du réseau pour abonner cet appareil." : e.message;
  }
  renderReminderDevice();
};
$("#remindertest").onclick = async () => {
  try {
    const r = await sendApi("/push/test", "POST", {});
    $("#reminderstatus").textContent = r.sent
      ? "Notification envoyée."
      : "Aucun appareil n’a pu être joint : autorise les notifications sur cet appareil.";
  } catch (e) {
    $("#reminderstatus").textContent = e.message;
  }
};
