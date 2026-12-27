import {personalEnergy, b64, unb64, enc, sha, cookie, SESSION_COOKIE, LEGACY_SESSION_COOKIE} from "./auth.js";
import {json} from "./http.js";

const scopes = ["health_metrics_and_measurements", "sleep", "activity_and_fitness"].map(
  s => "https://www.googleapis.com/auth/googlehealth." + s + ".readonly"
);
const callback = "/api/google-health/callback";
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const fields = {
  "heart-rate": "heart_rate.sample_time.physical_time",
  "heart-rate-variability": "heart_rate_variability.sample_time.physical_time",
  "daily-resting-heart-rate": "daily_resting_heart_rate.date",
  "daily-heart-rate-variability": "daily_heart_rate_variability.date",
  sleep: "sleep.interval.end_time",
  steps: "steps.interval.start_time",
};
// Seuls les codes publics autorisés traversent la redirection. Aucun corps OAuth ni jeton.
const tokenErrors = new Set([
  "invalid_request",
  "invalid_scope",
  "unauthorized_client",
  "unsupported_grant_type",
  "redirect_uri_mismatch",
  "invalid_dpop_proof",
  "use_dpop_nonce",
  "access_denied",
  "server_error",
  "temporarily_unavailable",
  "admin_policy_enforced",
  "org_internal",
  "deleted_client",
]);
async function tokenRequest(e, params) {
  const fail = reason => ({failure: reason});
  let res;
  try {
    const body = new URLSearchParams({
      client_id: e.GH_CLIENT_ID.trim(),
      client_secret: e.GH_CLIENT_SECRET.trim(),
      ...params,
    });
    res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "manual",
      headers: {"Content-Type": "application/x-www-form-urlencoded", Accept: "application/json"},
      signal: AbortSignal.timeout(8000),
      body: body.toString(),
    });
  } catch {
    return fail("network");
  }
  const data = await res.json().catch(() => null);
  if (res.ok && typeof data?.access_token === "string" && data.access_token) return data;
  if (data?.error === "invalid_client") return fail("client");
  if (data?.error === "invalid_grant") return fail("grant");
  const reason = tokenErrors.has(data?.error) ? data.error : !data ? "format" : res.ok ? "empty" : "unknown";
  return fail("http-" + res.status + "-" + reason);
}
// Vérification indépendante du volume de données disponibles. Aucun identifiant Google conservé.
async function identityCheck(access) {
  let res;
  try {
    res = await fetch("https://health.googleapis.com/v4/users/me/identity", {
      headers: {Authorization: "Bearer " + access, Accept: "application/json"},
      redirect: "manual",
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    return "identity-network";
  }
  const body = await res.json().catch(() => null);
  if (res.ok)
    return body?.healthUserId || body?.legacyUserId || body?.name === "users/me/identity" ? null : "identity-format";
  const error = body?.error;
  const reasons = Array.isArray(error?.details) ? error.details.map(d => d?.reason) : [];
  if (reasons.includes("ACCOUNT_NOT_LINKED")) return "unlinked";
  if (reasons.includes("SERVICE_DISABLED")) return "identity-disabled";
  if (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT")) return "identity-permissions";
  if (error?.status === "FAILED_PRECONDITION") return "identity-precondition";
  return "identity-" + res.status;
}
async function verifyHealth(e, result) {
  let issue = await identityCheck(result.access_token);
  if (issue === "identity-401") {
    const renewed = await tokenRequest(e, {grant_type: "refresh_token", refresh_token: result.refresh_token}).catch(
      () => null
    );
    if (!renewed?.access_token) return issue;
    if (renewed.refresh_token) result.refresh_token = renewed.refresh_token;
    return identityCheck(renewed.access_token);
  }
  if (issue === "identity-network" || /^identity-5[0-9]{2}$/.test(issue)) {
    await new Promise(resolve => setTimeout(resolve, 500));
    issue = await identityCheck(result.access_token);
  }
  return issue;
}
async function diagnostic(access) {
  const end = new Date().toISOString(),
    start = new Date(Date.parse(end) - 86400000).toISOString();
  const samples = {},
    errors = {};
  // Une panne isolée ne doit pas masquer les autres mesures.
  await Promise.all(
    Object.entries(fields).map(async ([type, field]) => {
      samples[type] = null;
      if (type === "sleep") {
        try {
          samples.sleep = (await sleepPoints(access, start, end)).length > 0;
        } catch (error) {
          errors.sleep = /^sleep [0-9]{3}$/.test(error.message)
            ? error.message.replace("sleep", "HTTP")
            : "Lecture impossible";
        }
        return;
      }
      const url = new URL("https://health.googleapis.com/v4/users/me/dataTypes/" + type + "/dataPoints");
      const daily = field.endsWith(".date");
      const from = daily ? start.slice(0, 10) : start,
        to = daily ? new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10) : end;
      url.searchParams.set("filter", field + ' >= "' + from + '" AND ' + field + ' < "' + to + '"');
      url.searchParams.set("pageSize", "1");
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(url.toString(), {
            headers: {Authorization: "Bearer " + access, Accept: "application/json"},
            redirect: "manual",
            signal: AbortSignal.timeout(7000),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) {
            if (!attempt && res.status >= 500) {
              await new Promise(resolve => setTimeout(resolve, 500));
              continue;
            }
            errors[type] = "HTTP " + res.status;
          } else if (
            !data ||
            typeof data !== "object" ||
            Array.isArray(data) ||
            data.error ||
            (data.dataPoints !== undefined && !Array.isArray(data.dataPoints))
          ) {
            errors[type] = "Réponse illisible";
          } else samples[type] = !!data.dataPoints?.length;
          return;
        } catch {
          if (attempt) errors[type] = "Service injoignable";
        }
      }
    })
  );
  return {end, samples, errors};
}
function refreshFailure(reason) {
  if (reason === "grant")
    return json(
      {
        error: "Google a refusé le renouvellement (invalid_grant). Reconnecte ton compte Google Health.",
        reconnect: true,
      },
      409
    );
  if (reason === "client")
    return json(
      {error: "Renouvellement refusé par Google (invalid_client). Vérifie les identifiants OAuth du Worker."},
      502
    );
  const msg = reason === "network" ? "service Google injoignable" : reason.replace("http-", "HTTP ");
  return json({error: "Renouvellement du jeton impossible — " + msg + ". La connexion est conservée."}, 502);
}
export async function googleHealth(r, e, userId) {
  if (!personalEnergy(e, userId)) return json({error: "Introuvable."}, 404);
  const url = new URL(r.url),
    action = url.pathname.slice("/api/google-health/".length);
  const fail = (status = 400) => json({error: "Connexion Google Health à vérifier."}, status);
  const configuration = message => json({error: message}, 503);
  if (!e.HEALTH_DB || e.HEALTH_DB === e.DB) return configuration("Base privée HEALTH_DB indisponible.");
  if (!e.GH_CLIENT_ID || !e.GH_CLIENT_SECRET) return configuration("Identifiants OAuth incomplets.");
  if (e.GH_ORIGIN?.trim().replace(/\/$/, "") !== url.origin || url.protocol !== "https:")
    return configuration("Adresse du site différente de GH_ORIGIN. Vérifie le domaine utilisé.");
  let key;
  try {
    const bytes = unb64(e.GH_KEY.trim());
    if (bytes.length !== 32) throw new Error();
    key = await crypto.subtle.importKey("raw", bytes, {name: "AES-GCM"}, false, ["encrypt", "decrypt"]);
  } catch {
    return configuration("GH_KEY doit contenir 32 octets encodés en base64.");
  }
  const sql = (q, ...args) => e.HEALTH_DB.prepare(q).bind(userId, ...args);
  const redirect_uri = url.origin + callback;
  let stage = "session";
  const back = (ok, reason = stage) =>
    new Response(null, {
      status: 303,
      headers: {
        Location: ok ? "/#health-ok" : "/#health-error-" + reason,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  try {
    const options = iv => ({name: "AES-GCM", iv, additionalData: enc.encode("google-health:" + userId)});
    if (action === "status" && r.method === "GET") {
      const row = await sql("SELECT connected_at FROM google_health WHERE user_id=?").first();
      return json({connected: !!row?.connected_at});
    }
    if (action === "callback" && r.method === "GET") {
      const state = url.searchParams.get("state");
      if (!state || state.length !== 43) return back(false);
      const row = await sql(
        "UPDATE google_health SET state_hash=NULL WHERE user_id=? AND state_hash=? AND expires>? RETURNING verifier",
        await sha(state + ":" + (cookie(r, SESSION_COOKIE) || cookie(r, LEGACY_SESSION_COOKIE))),
        Date.now()
      ).first();
      const code = url.searchParams.get("code");
      if (!row) return back(false);
      if (url.searchParams.has("error"))
        return back(false, url.searchParams.get("error") === "access_denied" ? "denied" : "authorization");
      if (!code || code.length > 4096) return back(false, "grant");
      if (!/^[A-Za-z0-9_-]{43}$/.test(row.verifier || "")) return back(false, "session");
      stage = "token";
      const result = await tokenRequest(e, {
        grant_type: "authorization_code",
        code,
        redirect_uri,
        code_verifier: row.verifier,
      });
      if (result.failure) return back(false, result.failure);
      const granted = new Set((result.scope || "").split(/\s+/));
      const missing = scopes.map((s, i) => (granted.has(s) ? "" : String(i + 1))).join("");
      if (missing) return back(false, result.scope ? "scopes" + missing : "scope");
      if (!result.refresh_token) return back(false, "refresh");
      stage = "identity";
      const problem = await verifyHealth(e, result);
      if (problem) return back(false, problem);
      stage = "storage";
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const secret =
        b64(iv) + "." + b64(await crypto.subtle.encrypt(options(iv), key, enc.encode(result.refresh_token)));
      const saved = await e.HEALTH_DB.prepare(
        "UPDATE google_health SET secret=?,connected_at=?,verifier=NULL,expires=NULL WHERE user_id=? AND verifier=?"
      )
        .bind(secret, Date.now(), userId, row.verifier)
        .run();
      return back(saved.meta.changes === 1);
    }
    if (r.method !== "POST" || r.headers.get("Origin") !== url.origin) return fail(403);
    if (action === "connect") {
      const state = random(),
        verifier = random();
      await sql(
        "INSERT INTO google_health(user_id,state_hash,verifier,expires) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET state_hash=excluded.state_hash,verifier=excluded.verifier,expires=excluded.expires",
        await sha(state + ":" + (cookie(r, SESSION_COOKIE) || cookie(r, LEGACY_SESSION_COOKIE))),
        verifier,
        Date.now() + 600000
      ).run();
      const params = new URLSearchParams({
        client_id: e.GH_CLIENT_ID.trim(),
        redirect_uri,
        response_type: "code",
        scope: scopes.join(" "),
        state,
        access_type: "offline",
        prompt: "consent",
        code_challenge: await sha(verifier),
        code_challenge_method: "S256",
      });
      return json({url: "https://accounts.google.com/o/oauth2/v2/auth?" + params});
    }
    if (!["disconnect", "diagnostic"].includes(action)) return fail(404);
    stage = "database";
    const row = await sql("SELECT secret FROM google_health WHERE user_id=?").first();
    if (action === "disconnect") await sql("DELETE FROM google_health WHERE user_id=?").run();
    if (!row?.secret) return action === "disconnect" ? json({revoked: false}) : fail(409);
    stage = "decrypt";
    const [iv, cipher] = row.secret.split(".");
    const token = new TextDecoder().decode(await crypto.subtle.decrypt(options(unb64(iv)), key, unb64(cipher)));
    if (action === "disconnect") {
      const res = await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        body: new URLSearchParams({token}),
        redirect: "manual",
      });
      return json({revoked: res.ok});
    }
    stage = "renew";
    const result = await tokenRequest(e, {grant_type: "refresh_token", refresh_token: token});
    if (result.failure) return refreshFailure(result.failure);
    if (result.refresh_token && result.refresh_token !== token) {
      stage = "rotation";
      const nonce = crypto.getRandomValues(new Uint8Array(12));
      const encrypted =
        b64(nonce) + "." + b64(await crypto.subtle.encrypt(options(nonce), key, enc.encode(result.refresh_token)));
      const saved = await e.HEALTH_DB.prepare("UPDATE google_health SET secret=? WHERE user_id=? AND secret=?")
        .bind(encrypted, userId, row.secret)
        .run();
      if (saved.meta.changes !== 1) return fail(409);
    }
    stage = "read";
    return json(await diagnostic(result.access_token));
  } catch {
    if (action === "diagnostic")
      return json(
        {
          error:
            {
              database: "Impossible de lire la connexion dans la base privée.",
              decrypt: "Impossible de déchiffrer la connexion. Vérifie que GH_KEY n’a pas changé.",
              renew: "Échec de la demande de renouvellement.",
              rotation: "Impossible de sauvegarder le jeton renouvelé.",
              read: "La préparation du diagnostic a échoué.",
            }[stage] || "Diagnostic indisponible.",
        },
        502
      );
    if (action === "status") return configuration("Impossible de lire la base privée HEALTH_DB.");
    return action === "callback" ? back(false) : fail(502);
  }
}

// Accès exclusivement interne, jamais exposé dans une réponse HTTP.
export async function healthAccess(e, userId) {
  if (!personalEnergy(e, userId) || !e.HEALTH_DB || e.HEALTH_DB === e.DB) return null;
  const row = await e.HEALTH_DB.prepare("SELECT secret, connected_at FROM google_health WHERE user_id=?")
    .bind(userId)
    .first();
  if (!row?.secret) return null;
  const key = await crypto.subtle.importKey("raw", unb64(e.GH_KEY.trim()), {name: "AES-GCM"}, false, [
    "encrypt",
    "decrypt",
  ]);
  const options = iv => ({name: "AES-GCM", iv, additionalData: enc.encode("google-health:" + userId)});
  const [iv, cipher] = row.secret.split(".");
  const token = new TextDecoder().decode(await crypto.subtle.decrypt(options(unb64(iv)), key, unb64(cipher)));
  const result = await tokenRequest(e, {grant_type: "refresh_token", refresh_token: token});
  if (!result.access_token) return null;
  if (result.refresh_token && result.refresh_token !== token) {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const secret =
      b64(nonce) + "." + b64(await crypto.subtle.encrypt(options(nonce), key, enc.encode(result.refresh_token)));
    const saved = await e.HEALTH_DB.prepare("UPDATE google_health SET secret=? WHERE user_id=? AND secret=?")
      .bind(secret, userId, row.secret)
      .run();
    if (!saved.meta.changes) return null;
  }
  return {access: result.access_token, connected: row.connected_at};
}

// En cas de flux consolidé vide ou indisponible, essayer les sessions brutes.
export async function sleepPoints(access, start, end) {
  let failed = false;
  try {
    const rows = await points(access, "sleep", start, end, false, true);
    if (rows.length) return rows;
  } catch (error) {
    if (/^sleep (401|403|429)$/.test(error.message)) throw error;
    failed = true;
  }
  const rows = await points(access, "sleep", start, end);
  if (!rows.length && failed) throw new Error("sleep format");
  return rows;
}
export async function points(access, type, startTime, endTime, raw = false, reconcile = false) {
  const field = type === "weight" ? "weight.sample_time.physical_time" : fields[type],
    roll = !raw && (type === "heart-rate" || type === "steps");
  const url = new URL(
    "https://health.googleapis.com/v4/users/me/dataTypes/" +
      type +
      "/dataPoints" +
      (roll ? ":rollUp" : reconcile ? ":reconcile" : "")
  );
  const out = [];
  let pageToken;
  for (let page = 0; page < (raw ? 3 : 8); page++) {
    const params = {pageSize: raw ? 8000 : roll || type === "weight" ? 1000 : 25, ...(pageToken ? {pageToken} : {})};
    if (!roll)
      url.search = new URLSearchParams({
        ...params,
        ...(type === "weight"
          ? {fields: "dataPoints(weight(sampleTime(physicalTime),weightGrams)),nextPageToken"}
          : {}),
        ...(raw ? {fields: "dataPoints(heartRate(sampleTime(physicalTime),beatsPerMinute)),nextPageToken"} : {}),
        filter: field + ' >= "' + startTime + '" AND ' + field + ' < "' + endTime + '"',
      });
    const res = await fetch(url.toString(), {
      headers: {Authorization: "Bearer " + access, "Content-Type": "application/json"},
      redirect: "manual",
      signal: AbortSignal.timeout(25000),
      ...(roll
        ? {method: "POST", body: JSON.stringify({...params, windowSize: "900s", range: {startTime, endTime}})}
        : {}),
    });
    if (!res.ok) throw new Error(type + " " + res.status);
    const data = await res.json();
    if (
      (type === "sleep" || type === "weight") &&
      (!data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        data.error ||
        (data.dataPoints !== undefined && !Array.isArray(data.dataPoints)))
    )
      throw new Error(type + " format");
    out.push(...(data[roll ? "rollupDataPoints" : "dataPoints"] || []));
    pageToken = data.nextPageToken;
    if (!pageToken) return out;
  }
  throw new Error(type + " pagination");
}

// La dernière pesée reste dans la base privée. Le profil sportif conserve la saisie manuelle.
export async function ensureWeight(db) {
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS health_weight(user_id TEXT PRIMARY KEY REFERENCES google_health(user_id) ON DELETE CASCADE, connected_at INTEGER NOT NULL, measured INTEGER, kg REAL, checked INTEGER NOT NULL)"
    )
    .bind()
    .run();
}
export async function latestWeight(access, now = Date.now()) {
  const rows = await points(
    access,
    "weight",
    new Date(now - 365 * 86400000).toISOString(),
    new Date(now + 1).toISOString()
  );
  let latest = null;
  for (const {weight} of rows) {
    const measured = Date.parse(weight?.sampleTime?.physicalTime);
    const kg = Number(weight?.weightGrams) / 1000;
    if (measured > 0 && measured <= now && kg >= 25 && kg <= 300 && (!latest || measured > latest.measured))
      latest = {kg: Math.round(kg * 10) / 10, measured};
  }
  return latest;
}
export async function googleWeight(e, id, auth = null) {
  const db = e.HEALTH_DB;
  if (!personalEnergy(e, id) || !db || db === e.DB) return null;
  let cached = null;
  try {
    const row = await db
      .prepare("SELECT connected_at FROM google_health WHERE user_id=? AND secret IS NOT NULL")
      .bind(id)
      .first();
    if (!row?.connected_at || (auth && auth.connected !== row.connected_at)) return null;
    await ensureWeight(db);
    cached = await db
      .prepare("SELECT kg,measured,checked FROM health_weight WHERE user_id=? AND connected_at=?")
      .bind(id, row.connected_at)
      .first();
    const now = Date.now();
    if (!auth && cached && now - cached.checked < 3600000) return cached.kg ? cached : null;
    const session = auth || (await healthAccess(e, id));
    if (!session || session.connected !== row.connected_at) throw new Error();
    const weight = await latestWeight(session.access, now);
    const saved = await db
      .prepare(
        "INSERT INTO health_weight(user_id,connected_at,kg,measured,checked) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM google_health WHERE user_id=? AND connected_at=?) ON CONFLICT(user_id) DO UPDATE SET connected_at=excluded.connected_at,kg=excluded.kg,measured=excluded.measured,checked=excluded.checked WHERE excluded.checked>=health_weight.checked"
      )
      .bind(id, row.connected_at, weight?.kg ?? null, weight?.measured ?? null, now, id, row.connected_at)
      .run();
    return saved.meta.changes ? weight : null;
  } catch {
    return cached?.kg ? {...cached, stale: true} : {unavailable: true};
  }
}
