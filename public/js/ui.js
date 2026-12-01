// FitFactory — interface : blocage du défilement, actualisation tactile, service worker.
// Scripts classiques chargés dans l’ordre par index.html (portée globale partagée) ; boot.js démarre l’application en dernier.

// Bloque le défilement de la page derrière une fenêtre ouverte (y compris sur iOS Safari).
let lockedScrollY = 0;
function syncScrollLock() {
  const open = !!document.querySelector("dialog[open]"),
    body = document.body;
  if (open && !body.classList.contains("modal-open")) {
    lockedScrollY = window.scrollY;
    body.style.top = -lockedScrollY + "px";
    body.classList.add("modal-open");
  } else if (!open && body.classList.contains("modal-open")) {
    body.classList.remove("modal-open");
    body.style.top = "";
    window.scrollTo(0, lockedScrollY);
  }
}
new MutationObserver(syncScrollLock).observe(document.body, {
  subtree: true,
  attributes: true,
  attributeFilter: ["open"],
});

// Le geste commence en haut de la page, en dehors des champs et des zones de défilement imbriquées.
const pullRefresh = $("#pullrefresh"),
  pullThreshold = 72;
let pullGesture = null,
  pullRefreshing = false;
function showPullRefresh(state, text, distance = pullThreshold) {
  pullRefresh.style.setProperty("--pull-offset", Math.min(20, distance / 4) + "px");
  if (pullRefresh.dataset.state !== state) {
    pullRefresh.dataset.state = state;
    pullRefresh.lastElementChild.textContent = text;
  }
  pullRefresh.hidden = false;
}
function cancelPullRefresh() {
  pullGesture = null;
  if (!pullRefreshing) pullRefresh.hidden = true;
}
function refreshBlocked() {
  return (
    document.querySelector("dialog[open]") ||
    document.activeElement?.matches(
      "textarea, input:not([type=checkbox]):not([type=radio]), select, [contenteditable=true]"
    ) ||
    [...document.querySelectorAll(".wod-week-row textarea[data-wod-block]")].some(
      field => field.value !== field.defaultValue
    )
  );
}
async function refreshFromPull() {
  if (refreshBlocked()) {
    toast("Termine ta saisie avant d’actualiser.");
    return;
  }
  const owner = user.id;
  pullRefreshing = true;
  showPullRefresh("loading", "Actualisation…");
  try {
    if (!navigator.onLine) {
      toast(OFFLINE_MESSAGE);
      return;
    }
    const updated = await load({canApply: () => !refreshBlocked()});
    if (updated && user?.id === owner) toast(FFOffline.state().offline ? OFFLINE_MESSAGE : "Données actualisées.");
  } finally {
    pullRefreshing = false;
    pullRefresh.hidden = true;
  }
}
$("#app").addEventListener(
  "touchstart",
  event => {
    cancelPullRefresh();
    if (!user || pullRefreshing || window.scrollY > 0 || event.touches.length !== 1) return;
    const target = event.target;
    if (target.closest("dialog, input, textarea, select, [contenteditable], .navtabs")) return;
    for (let node = target; node && node !== event.currentTarget; node = node.parentElement)
      if (node.scrollHeight > node.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) return;
    const {identifier, clientX, clientY} = event.touches[0];
    pullGesture = {identifier, clientX, clientY, distance: 0};
  },
  {passive: true}
);
$("#app").addEventListener(
  "touchmove",
  event => {
    if (!pullGesture) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== pullGesture.identifier || window.scrollY > 0) {
      cancelPullRefresh();
      return;
    }
    const distance = touch.clientY - pullGesture.clientY,
      horizontal = Math.abs(touch.clientX - pullGesture.clientX);
    if (!pullGesture.distance && Math.max(Math.abs(distance), horizontal) < 8) return;
    if (!pullGesture.distance && (distance <= horizontal || !event.cancelable)) {
      cancelPullRefresh();
      return;
    }
    if (event.cancelable) event.preventDefault();
    pullGesture.distance = Math.max(0, distance);
    if (distance >= pullThreshold) showPullRefresh("ready", "Relâche pour actualiser", distance);
    else showPullRefresh("pulling", "Tire pour actualiser", distance);
  },
  {passive: false}
);
$("#app").addEventListener("touchend", () => {
  const ready = pullGesture?.distance >= pullThreshold;
  cancelPullRefresh();
  if (ready && user) refreshFromPull();
});
$("#app").addEventListener("touchcancel", cancelPullRefresh);

// Application installable (PWA) : enregistre le service worker.
if ("serviceWorker" in navigator)
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
