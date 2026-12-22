import {personalEnergy, b64, unb64, enc, sha, cookie, SESSION_COOKIE, LEGACY_SESSION_COOKIE} from "./auth.js";
import {json} from "./http.js";

const scopes = ["health_metrics_and_measurements", "sleep", "activity_and_fitness"].map(
  s => "https://www.googleapis.com/auth/googlehealth." + s + ".readonly"
);
const exerciseScope = "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly";
const exportEnabled = e => e.GH_EXPORT_SESSIONS === "1";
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
      const enabled = exportEnabled(e);
      const row = await sql(
        enabled
          ? "SELECT connected_at,session_export FROM google_health WHERE user_id=?"
          : "SELECT connected_at FROM google_health WHERE user_id=?"
      ).first();
      return json({connected: !!row?.connected_at, ...(enabled ? {sessionExport: row?.session_export === 1} : {})});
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
      const update = "UPDATE google_health SET secret=?,connected_at=?,verifier=NULL,expires=NULL";
      const where = " WHERE user_id=? AND verifier=?";
      const saved = await (
        exportEnabled(e)
          ? e.HEALTH_DB.prepare(update + ",session_export=?" + where).bind(
              secret,
              Date.now(),
              Number(granted.has(exerciseScope)),
              userId,
              row.verifier
            )
          : e.HEALTH_DB.prepare(update + where).bind(secret, Date.now(), userId, row.verifier)
      ).run();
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
        scope: (exportEnabled(e) ? [...scopes, exerciseScope] : scopes).join(" "),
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
export async function healthAccess(e, userId, exercise = false) {
  if (!personalEnergy(e, userId) || !e.HEALTH_DB || e.HEALTH_DB === e.DB) return null;
  const row = await e.HEALTH_DB.prepare(
    exercise
      ? "SELECT secret, connected_at FROM google_health WHERE user_id=? AND session_export=1"
      : "SELECT secret, connected_at FROM google_health WHERE user_id=?"
  )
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
  if (exercise && result.scope && !result.scope.split(/\s+/).includes(exerciseScope)) return null;
  return {access: result.access_token, connected: row.connected_at};
}

const exerciseTime = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZoneName: "longOffset",
});
const googleOffset = parts => {
  const offset = parts.find(part => part.type === "timeZoneName").value;
  if (offset === "GMT") return "0s";
  const [, sign, hour, minute] = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offset);
  return (sign === "-" ? -1 : 1) * (Number(hour) * 3600 + Number(minute) * 60) + "s";
};

export async function exportHealthSession(e, userId, {date, startedAt, duration, activity}) {
  if (!exportEnabled(e) || !personalEnergy(e, userId)) return;
  try {
    const connection = await healthAccess(e, userId, true);
    if (!connection) return "authorization";
    const start = new Date(startedAt);
    const end = new Date(start.getTime() + duration * 60000);
    const parts = exerciseTime.formatToParts(start);
    const part = type => parts.find(item => item.type === type).value;
    if ([part("year"), part("month"), part("day")].join("-") !== date) return "time";
    const response = await fetch("https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints", {
      method: "POST",
      redirect: "manual",
      headers: {Authorization: "Bearer " + connection.access, "Content-Type": "application/json"},
      signal: AbortSignal.timeout(4500),
      body: JSON.stringify({
        dataSource: {recordingMethod: "MANUAL"},
        exercise: {
          exerciseType: /^cross\s*fit$/i.test(activity.trim()) ? "CROSSFIT" : "OTHER",
          displayName: activity,
          interval: {
            startTime: start.toISOString(),
            endTime: end.toISOString(),
            startUtcOffset: googleOffset(parts),
            endUtcOffset: googleOffset(exerciseTime.formatToParts(end)),
          },
          activeDuration: duration * 60 + "s",
          metricsSummary: {},
        },
      }),
    });
    if (response.status === 401 || response.status === 403) return "authorization";
    if (!response.ok) return "failed";
    const operation = await response.json();
    if (operation?.error) return "failed";
    if (operation?.done && operation.response) return "exported";
    return operation?.name && !operation.done ? "pending" : "unknown";
  } catch {
    // Sans clé d’idempotence Google, une réponse perdue ne doit pas provoquer un deuxième POST.
    return "unknown";
  }
}

export async function points(access, type, startTime, endTime, raw = false) {
  const field = fields[type],
    roll = !raw && (type === "heart-rate" || type === "steps");
  const url = new URL(
    "https://health.googleapis.com/v4/users/me/dataTypes/" + type + "/dataPoints" + (roll ? ":rollUp" : "")
  );
  const out = [];
  let pageToken;
  for (let page = 0; page < (raw ? 3 : 8); page++) {
    const params = {pageSize: raw ? 8000 : roll ? 1000 : 25, ...(pageToken ? {pageToken} : {})};
    if (!roll)
      url.search = new URLSearchParams({
        ...params,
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
    out.push(...(data[roll ? "rollupDataPoints" : "dataPoints"] || []));
    pageToken = data.nextPageToken;
    if (!pageToken) return out;
  }
  throw new Error(type + " pagination");
}
