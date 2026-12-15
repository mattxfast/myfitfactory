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
async function tokenRequest(e, params) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    body: new URLSearchParams({client_id: e.GH_CLIENT_ID, client_secret: e.GH_CLIENT_SECRET, ...params}),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) return null;
  return data;
}
async function diagnostic(access) {
  const end = new Date().toISOString(),
    start = new Date(Date.parse(end) - 86400000).toISOString();
  const samples = {};
  for (const [type, field] of Object.entries(fields)) {
    const url = new URL("https://health.googleapis.com/v4/users/me/dataTypes/" + type + "/dataPoints");
    const daily = field.endsWith(".date");
    const from = daily ? start.slice(0, 10) : start,
      to = daily ? new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10) : end;
    url.searchParams.set("filter", field + ' >= "' + from + '" AND ' + field + ' < "' + to + '"');
    url.searchParams.set("pageSize", "1");
    const res = await fetch(url, {headers: {Authorization: "Bearer " + access}, redirect: "error"});
    if (!res.ok) {
      samples[type] = null;
      continue;
    }
    const data = await res.json();
    samples[type] = !!data.dataPoints?.length;
  }
  return {end, samples};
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
  const back = ok =>
    new Response(null, {
      status: 303,
      headers: {
        Location: ok ? "/#health-ok" : "/#health-error",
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
      if (!row || !code || code.length > 4096) return back(false);
      const result = await tokenRequest(e, {
        grant_type: "authorization_code",
        code,
        redirect_uri,
        code_verifier: row.verifier,
      });
      if (!result?.refresh_token || !scopes.every(s => result.scope?.split(" ").includes(s))) return back(false);
      const identity = await fetch("https://health.googleapis.com/v4/users/me/identity", {
        headers: {Authorization: "Bearer " + result.access_token},
        redirect: "error",
      });
      if (!identity.ok) return back(false);
      await identity.body?.cancel();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const secret =
        b64(iv) + "." + b64(await crypto.subtle.encrypt(options(iv), key, enc.encode(result.refresh_token)));
      const saved = await sql(
        "UPDATE google_health SET secret=?2,connected_at=?3,verifier=NULL,expires=NULL WHERE user_id=?1 AND verifier=?4",
        secret,
        Date.now(),
        row.verifier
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
        client_id: e.GH_CLIENT_ID,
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
    const row = await sql("SELECT secret FROM google_health WHERE user_id=?").first();
    if (action === "disconnect") await sql("DELETE FROM google_health WHERE user_id=?").run();
    if (!row?.secret) return action === "disconnect" ? json({revoked: false}) : fail(409);
    const [iv, cipher] = row.secret.split(".");
    const token = new TextDecoder().decode(await crypto.subtle.decrypt(options(unb64(iv)), key, unb64(cipher)));
    if (action === "disconnect") {
      const res = await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        body: new URLSearchParams({token}),
        redirect: "error",
      });
      return json({revoked: res.ok});
    }
    const result = await tokenRequest(e, {grant_type: "refresh_token", refresh_token: token});
    return result ? json(await diagnostic(result.access_token)) : fail(409);
  } catch {
    if (action === "status") return configuration("Impossible de lire la base privée HEALTH_DB.");
    return action === "callback" ? back(false) : fail(502);
  }
}
