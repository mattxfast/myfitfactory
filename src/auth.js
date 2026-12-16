import {appDefaults} from "./settings.js";
import {json} from "./http.js";

export const SESSION_DAYS = 30;
export const enc = new TextEncoder();
export const b64 = b => {
  let s = "";
  for (const x of new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};
export const unb64 = s => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
};
export const sha = async s => b64(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hashPass(p, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const k = await crypto.subtle.importKey("raw", enc.encode(p), "PBKDF2", false, ["deriveBits"]);
  const b = await crypto.subtle.deriveBits({name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000}, k, 256);
  return `pbkdf2$100000$${b64(salt)}$${b64(b)}`;
}
async function verify(p, stored) {
  try {
    const [kind, n, s, e] = stored.split("$");
    if (kind !== "pbkdf2" || n !== "100000" || !s || !e) return false;
    const actual = unb64((await hashPass(p, unb64(s))).split("$")[3]),
      expected = unb64(e);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}
export const cookie = (r, n) => {
  const v = (r.headers.get("Cookie") || "")
    .split(";")
    .map(x => x.trim())
    .find(x => x.startsWith(n + "="));
  return v ? decodeURIComponent(v.slice(n.length + 1)) : null;
};
// Cookie de session : « fitfactory_session » ; l’ancien nom « cfplanner_session » reste accepté et est remplacé à la requête suivante.
export const SESSION_COOKIE = "fitfactory_session";
export const LEGACY_SESSION_COOKIE = "cfplanner_session";
export const setCookie = (v, age, name = SESSION_COOKIE) =>
  `${name}=${encodeURIComponent(v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const sessionToken = r => cookie(r, SESSION_COOKIE) || cookie(r, LEGACY_SESSION_COOKIE);
export async function me(r, e) {
  const t = sessionToken(r);
  if (!t) return null;
  return await e.DB.prepare(
    "SELECT u.id,u.email,u.first_name,u.last_name,u.is_admin,u.is_ai,u.is_premium,u.body_weight_kg,u.birth_date,u.sex,u.height_cm,u.coach_status FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=? AND s.expires_at>? AND u.is_active=1"
  )
    .bind(await sha(t), Math.floor(Date.now() / 1000))
    .first();
}
export function personalEnergy(e, id) {
  return typeof id === "string" && !!id && id === e.ENERGY_OWNER_USER_ID?.trim();
}
async function session(id, email, e) {
  const t = b64(crypto.getRandomValues(new Uint8Array(32))),
    exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  await e.DB.prepare("INSERT INTO sessions(id_hash,user_id,expires_at) VALUES(?,?,?)")
    .bind(await sha(t), id, exp)
    .run();
  const profile = await e.DB.prepare("SELECT first_name,last_name,is_admin,is_ai,is_premium FROM users WHERE id=?")
    .bind(id)
    .first();
  return json(
    {
      ok: true,
      user: {
        id,
        email,
        ...memberAccess(e, {...profile, email}),
        ...(memberAccess(e, {...profile, email}).is_premium && personalEnergy(e, id) ? {private_energy: true} : {}),
        first_name: profile?.first_name || "",
        last_name: profile?.last_name || "",
      },
      is_admin: isAdminUser(e, {email, is_admin: profile?.is_admin}),
    },
    200,
    {"set-cookie": setCookie(t, SESSION_DAYS * 86400)}
  );
}
// Administrateurs : le compte ADMIN_ACCOUNT_EMAIL (administrateur principal, non modifiable) et les comptes nommés par un admin.
export const ownerEmail = e =>
  String(e.ADMIN_ACCOUNT_EMAIL || "")
    .trim()
    .toLowerCase();
export function memberAccess(e, u) {
  const owner = !!u.email && u.email === ownerEmail(e);
  return {is_ai: owner || !!u.is_ai, is_premium: owner || !!u.is_premium};
}
export const isAdminUser = (e, u) => !!u && (u.email === ownerEmail(e) || !!u.is_admin);

// Mot de passe oublié : lien à usage unique valable 30 minutes (seule l'empreinte du jeton est gardée en base).
// Envoi par Resend si le service est configuré. L'administrateur peut aussi générer un lien manuellement.
export const RESET_MINUTES = 30;
export async function createResetLink(e, userId, origin) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)));
  await e.DB.prepare("INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)")
    .bind(await sha(token), userId, Math.floor(Date.now() / 1000) + RESET_MINUTES * 60)
    .run();
  return origin + "/?reset=" + encodeURIComponent(token);
}
async function sendResetEmail(e, to, userId, origin) {
  try {
    const link = await createResetLink(e, userId, origin);
    const text = `Bonjour,\n\nPour choisir un nouveau mot de passe myFitFactory, ouvre ce lien (valable ${RESET_MINUTES} minutes, utilisable une seule fois) :\n${link}\n\nSi tu n’es pas à l’origine de cette demande, ignore simplement ce message.`;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {Authorization: "Bearer " + e.RESEND_API_KEY, "content-type": "application/json"},
      body: JSON.stringify({from: e.MAIL_FROM, to, subject: "Réinitialiser ton mot de passe myFitFactory", text}),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) console.error("myFitFactory : envoi de réinitialisation refusé", {status: res.status});
  } catch {
    console.error("myFitFactory : préparation ou envoi de réinitialisation indisponible");
  }
}
// Limitation des tentatives de connexion : 5 échecs par e-mail ou 60 par adresse IP sur 15 minutes (une box entière
// partage souvent la même adresse IP via son Wi-Fi).
const LOGIN_WINDOW = 15 * 60,
  LOGIN_LIMITS = {email: 5, ip: 60};
const loginKeys = (r, email) => ({
  email: "email:" + email,
  ip: "ip:" + (r.headers.get("CF-Connecting-IP") || "inconnue"),
});
async function loginWaitMinutes(e, keys) {
  const since = Math.floor(Date.now() / 1000) - LOGIN_WINDOW;
  let wait = 0;
  for (const [kind, key] of Object.entries(keys)) {
    const x = await e.DB.prepare(
      "SELECT COUNT(*) AS n,MIN(attempted_at) AS first FROM login_attempts WHERE attempt_key=? AND attempted_at>?"
    )
      .bind(key, since)
      .first();
    if (x.n >= LOGIN_LIMITS[kind])
      wait = Math.max(wait, Math.ceil((x.first + LOGIN_WINDOW - Math.floor(Date.now() / 1000)) / 60));
  }
  return wait;
}

export async function authRoute(r, e, p, ctx) {
  if (r.method === "POST" && p === "/api/register") {
    const b = await r.json(),
      email = String(b.email || "")
        .trim()
        .toLowerCase(),
      pw = String(b.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error: "Adresse e-mail invalide."}, 400);
    if (pw.length < 12) return json({error: "Mot de passe : 12 caractères minimum."}, 400);
    if (await e.DB.prepare("SELECT id FROM users WHERE email=?").bind(email).first())
      return json({error: "Ce compte existe déjà."}, 409);
    const id = crypto.randomUUID();
    await e.DB.prepare("INSERT INTO users(id,email,password_hash,interface_mode) VALUES(?,?,?,'simple')")
      .bind(id, email, await hashPass(pw))
      .run();
    return session(id, email, e);
  }
  if (r.method === "POST" && p === "/api/password/forgot") {
    // Réponse identique que le compte existe ou non (pas de divulgation des adresses inscrites).
    const b = await r.json(),
      email = String(b.email || "")
        .trim()
        .toLowerCase()
        .slice(0, 200),
      ip = r.headers.get("CF-Connecting-IP") || "inconnue",
      since = Math.floor(Date.now() / 1000) - 3600,
      count = async key =>
        (
          await e.DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE attempt_key=? AND attempted_at>?")
            .bind(key, since)
            .first()
        ).n,
      allowed =
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
        (await count("reset:" + email)) < 3 &&
        (await count("reset-ip:" + ip)) < 30;
    if (allowed) {
      const now = Math.floor(Date.now() / 1000);
      await e.DB.batch([
        e.DB.prepare("INSERT INTO login_attempts(attempt_key,attempted_at) VALUES(?,?)").bind("reset:" + email, now),
        e.DB.prepare("INSERT INTO login_attempts(attempt_key,attempted_at) VALUES(?,?)").bind("reset-ip:" + ip, now),
      ]);
      if (e.RESEND_API_KEY?.trim() && e.MAIL_FROM?.trim()) {
        const account = await e.DB.prepare("SELECT id FROM users WHERE email=? AND is_active=1").bind(email).first();
        if (account) {
          const delivery = sendResetEmail(e, email, account.id, new URL(r.url).origin);
          if (ctx?.waitUntil) ctx.waitUntil(delivery);
          else await delivery;
        }
      }
    }
    return json({ok: true});
  }
  if (r.method === "POST" && p === "/api/password/reset") {
    const b = await r.json(),
      pw = String(b.password || ""),
      token = String(b.token || "").slice(0, 200),
      now = Math.floor(Date.now() / 1000);
    if (pw.length < 12) return json({error: "Mot de passe : 12 caractères minimum."}, 400);
    const hash = await sha(token),
      reset = await e.DB.prepare(
        "SELECT pr.user_id,u.email FROM password_resets pr JOIN users u ON u.id=pr.user_id WHERE pr.token_hash=? AND pr.used_at IS NULL AND pr.expires_at>? AND u.is_active=1"
      )
        .bind(hash, now)
        .first();
    if (!reset) return json({error: "Lien invalide ou expiré : demande un nouveau lien."}, 400);
    await e.DB.batch([
      e.DB.prepare("UPDATE users SET password_hash=? WHERE id=?").bind(await hashPass(pw), reset.user_id),
      e.DB.prepare("UPDATE password_resets SET used_at=? WHERE token_hash=?").bind(now, hash),
      e.DB.prepare("DELETE FROM password_resets WHERE user_id=? AND token_hash<>?").bind(reset.user_id, hash),
      e.DB.prepare("DELETE FROM sessions WHERE user_id=?").bind(reset.user_id),
      e.DB.prepare("DELETE FROM login_attempts WHERE attempt_key=?").bind("email:" + reset.email),
    ]);
    return session(reset.user_id, reset.email, e);
  }
  if (r.method === "POST" && p === "/api/login") {
    const b = await r.json(),
      email = String(b.email || "")
        .trim()
        .toLowerCase()
        .slice(0, 200),
      keys = loginKeys(r, email),
      wait = await loginWaitMinutes(e, keys);
    if (wait > 0)
      return json({error: `Trop de tentatives de connexion. Réessaie dans ${wait} minute${wait > 1 ? "s" : ""}.`}, 429);
    const u = await e.DB.prepare("SELECT id,email,password_hash,is_active FROM users WHERE email=?")
      .bind(email)
      .first();
    if (!u || !u.is_active || !(await verify(String(b.password || ""), u.password_hash))) {
      const now = Math.floor(Date.now() / 1000);
      await e.DB.batch([
        e.DB.prepare("INSERT INTO login_attempts(attempt_key,attempted_at) VALUES(?,?)").bind(keys.email, now),
        e.DB.prepare("INSERT INTO login_attempts(attempt_key,attempted_at) VALUES(?,?)").bind(keys.ip, now),
      ]);
      return json({error: "Identifiants incorrects."}, 401);
    }
    await e.DB.prepare("DELETE FROM login_attempts WHERE attempt_key=?").bind(keys.email).run();
    return session(u.id, u.email, e);
  }
  if (r.method === "POST" && p === "/api/logout") {
    const t = sessionToken(r),
      defaults = await appDefaults(e);
    if (t)
      await e.DB.prepare("DELETE FROM sessions WHERE id_hash=?")
        .bind(await sha(t))
        .run();
    return json({ok: true, default_theme: defaults.theme}, 200, {"set-cookie": setCookie("", 0)});
  }
  if (r.method === "GET" && p === "/api/me") {
    const [u, defaults] = await Promise.all([me(r, e), appDefaults(e)]);
    return json({
      user: u
        ? {
            id: u.id,
            ...memberAccess(e, u),
            ...(memberAccess(e, u).is_premium && personalEnergy(e, u.id) ? {private_energy: true} : {}),
            email: u.email,
            first_name: u.first_name,
            last_name: u.last_name,
            body_weight_kg: u.body_weight_kg ?? null,
            height_cm: u.height_cm ?? null,
            birth_date: u.birth_date ?? null,
            sex: u.sex || "",
          }
        : null,
      is_admin: isAdminUser(e, u),
      default_theme: defaults.theme,
    });
  }
  return null;
}
