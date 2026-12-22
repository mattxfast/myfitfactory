import {execFileSync} from "node:child_process";
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {exportHealthSession, googleHealth} from "../src/google-health.js";
import {personalEnergy, SESSION_COOKIE} from "../src/auth.js";
import {startWorker, client, ADMIN_EMAIL} from "./helpers.mjs";

test("Google Health réservé au propriétaire et désactivé sans configuration", async t => {
  const w = await startWorker(undefined, {ENERGY_OWNER_USER_ID: "private-owner"});
  t.after(() => w.stop());
  const a = client(w.base, "203.0.113.1"),
    b = client(w.base, "203.0.113.2");
  const path = "/google-health/status";
  assert.equal((await a.get("/health")).status, 401);
  assert.equal((await a.get(path)).status, 401);
  for (const [actor, email] of [
    [a, ADMIN_EMAIL],
    [b, "bob@example.org"],
  ])
    assert.equal((await actor.post("/register", {email, password: "MotDePasse-Test-123"})).status, 200);
  execFileSync(
    "npx",
    [
      "--no-install",
      "wrangler",
      "d1",
      "execute",
      "myfitfactory",
      "--local",
      "--persist-to",
      w.persistPath,
      "--command",
      "INSERT INTO users(id,email,password_hash) VALUES('private-owner','private@example.org','disabled')",
    ],
    {stdio: "pipe"}
  );
  assert.equal((await a.post("/admin/users/private-owner/reset-link")).status, 404);
  assert.equal((await b.get(path)).status, 404);
  assert.equal((await b.get("/health")).status, 404);
  assert.equal((await a.post("/health", {action: "sync"})).status, 404);
  assert.equal((await a.get(path)).status, 404);
});
test("OAuth lié à la session, usage unique, chiffrement et diagnostic sans mesures brutes", async t => {
  const db = new DatabaseSync(":memory:");
  const migration = readFileSync("health-migrations/0001_google_health.sql", "utf8");
  db.exec(migration);
  db.exec(migration);
  assert.doesNotMatch(readFileSync("src/schema.js", "utf8"), /google_health/);
  const origin = "https://test.example";
  const e = {
    GH_ORIGIN: origin,
    GH_KEY: btoa("x".repeat(32)),
    GH_CLIENT_ID: "test",
    GH_CLIENT_SECRET: "test",
    ENERGY_OWNER_USER_ID: "a",
    DB: {prepare: () => assert.fail("Base sportive utilisée")},
    HEALTH_DB: {
      prepare: q => ({
        bind: (...args) => {
          const stmt = db.prepare(q);
          const values = q.includes("?1") ? [Object.fromEntries(args.map((a, i) => [String(i + 1), a]))] : args;
          return {first: () => stmt.get(...values), run: () => ({meta: stmt.run(...values)})};
        },
      }),
    },
  };
  assert.equal(personalEnergy(e, "a"), true);
  assert.equal(personalEnergy({...e, ADMIN_ACCOUNT_EMAIL: ADMIN_EMAIL}, "b"), false);
  assert.equal(personalEnergy({...e, ENERGY_OWNER_USER_ID: undefined}, "a"), false);
  const call = (path, id = "a", session = "1", method = "POST") =>
    googleHealth(
      new Request(origin + "/api/google-health/" + path, {
        method,
        headers: {Origin: origin, Cookie: SESSION_COOKIE + "=" + session},
      }),
      e,
      id
    );
  for (const path of ["connect", "disconnect", "diagnostic", "status", "callback"]) {
    const res = await call(path, "b", "1", ["status", "callback"].includes(path) ? "GET" : "POST");
    assert.equal(res.status, 404);
  }
  const health = e.HEALTH_DB;
  e.HEALTH_DB = e.DB;
  assert.equal((await call("connect")).status, 503);
  e.HEALTH_DB = health;
  const validKey = e.GH_KEY;
  e.GH_KEY = "abc";
  assert.equal((await call("status", "a", "1", "GET")).status, 503);
  assert.equal((await call("status", "b", "1", "GET")).status, 404);
  e.GH_KEY = validKey;
  e.GH_ORIGIN = origin + "/";
  e.ENERGY_OWNER_USER_ID = " a ";
  assert.deepEqual(await (await call("status", "a", "1", "GET")).json(), {connected: false});
  const auth = new URL((await (await call("connect")).json()).url);
  const scope = auth.searchParams.get("scope");
  let tokenScope = scope;
  assert.equal(scope.split(" ").filter(s => s.endsWith(".readonly")).length, 3);
  const cb = "callback?code=example&state=" + auth.searchParams.get("state");
  const back = async (id, s) => (await call(cb, id, s, "GET")).headers.get("location");
  assert.equal(await back("b", "1"), null);
  assert.equal(await back("a", "2"), "/#health-error-session");
  let attempts = 0,
    linked = false,
    fault = "";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/token")) {
      assert.equal(init.headers["Content-Type"], "application/x-www-form-urlencoded");
      const form = new URLSearchParams(init.body);
      if (form.get("grant_type") === "authorization_code") {
        assert.equal(form.get("redirect_uri"), origin + "/api/google-health/callback");
        assert.equal(form.get("code"), "example");
        assert.equal(form.get("code_verifier").length, 43);
      }
      if (fault === "expired") return Response.json({error: "invalid_grant"}, {status: 400});
      if (fault === "rotate") return Response.json({access_token: "access", refresh_token: "replacement"});
      if (fault === "network") throw new Error("secret");
      if (fault === "html") return new Response("secret", {status: 502});
      if (fault === "unknown" || fault === "invalid_request")
        return Response.json(
          {error: fault === "unknown" ? "leaked-secret" : fault, error_description: "secret"},
          {status: 400}
        );
    }
    if (String(url).endsWith("/token") && fault === "client")
      return Response.json({error: "invalid_client", error_description: "secret"}, {status: 401});
    if (String(url).endsWith("/token") && fault === "scope")
      return Response.json({access_token: "access", scope: scope.split(" ")[0]});
    if (String(url).endsWith("/token"))
      return Response.json({scope: tokenScope, access_token: "access", refresh_token: "private-refresh"});
    if (String(url).endsWith("/revoke")) return Response.json({});
    assert.equal(init.headers.Authorization, "Bearer access");
    if (url.endsWith("/dataTypes/exercise/dataPoints")) {
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "manual");
      assert.deepEqual(JSON.parse(init.body), {
        dataSource: {recordingMethod: "MANUAL"},
        exercise: {
          exerciseType: "CROSSFIT",
          displayName: "CrossFit",
          interval: {
            startTime: "2026-03-29T00:45:00.000Z",
            endTime: "2026-03-29T01:15:00.000Z",
            startUtcOffset: "3600s",
            endUtcOffset: "7200s",
          },
          activeDuration: "1800s",
          metricsSummary: {},
        },
      });
      if (fault === "exercise-refused") return Response.json({}, {status: 403});
      if (fault === "exercise-pending") return Response.json({name: "operations/test"});
      return Response.json({done: true, response: {name: "exercise/test"}});
    }
    if (String(url).endsWith("/identity")) {
      assert.equal(init.headers.Accept, "application/json");
      attempts++;
      if (fault === "unlinked")
        return Response.json({error: {details: [{reason: "ACCOUNT_NOT_LINKED"}]}}, {status: 400});
      if (fault === "deniedHealth") return Response.json({error: {message: "private"}}, {status: 403});
      if (fault === "emptyIdentity") return Response.json({});
      if (fault === "busy") return new Response(null, {status: 503});
      if (linked && attempts === 1) return new Response(null, {status: 401});
      return linked ? Response.json({healthUserId: "example"}) : new Response(null, {status: 400});
    }
    if (fault === "partial") {
      if (url.includes("/steps/")) throw Error("private-data");
      if (url.includes("/heart-rate/")) return new Response("private-data", {status: 400});
      if (url.includes("/daily-resting-heart-rate/")) return Response.json({});
      if (url.includes("/heart-rate-variability/")) return new Response("invalid");
    }
    return Response.json({dataPoints: [{value: "private-data"}]});
  });
  assert.equal(await back("a", "1"), "/#health-error-identity-400");
  assert.equal((await call("diagnostic")).status, 409);
  for (const [mode, expected] of [
    ["unlinked", "unlinked"],
    ["deniedHealth", "identity-403"],
    ["emptyIdentity", "identity-format"],
    ["busy", "identity-503"],
    ["client", "client"],
    ["network", "network"],
    ["html", "http-502-format"],
    ["unknown", "http-400-unknown"],
    ["invalid_request", "http-400-invalid_request"],
    ["scope", "scopes23"],
    ["denied", "denied"],
  ]) {
    attempts = 0;
    fault = mode;
    const next = new URL((await (await call("connect")).json()).url);
    const path =
      "callback?" +
      (mode === "denied" ? "error=access_denied" : "code=example") +
      "&state=" +
      next.searchParams.get("state");
    assert.equal((await call(path, "a", "1", "GET")).headers.get("location"), "/#health-error-" + expected);
  }
  fault = "";
  assert.equal((await call("diagnostic")).status, 409);
  attempts = 0;
  linked = true;
  const retry = new URL((await (await call("connect")).json()).url);
  const retryPath = "callback?code=example&state=" + retry.searchParams.get("state");
  assert.equal((await call(retryPath, "a", "1", "GET")).headers.get("location"), "/#health-ok");
  assert.equal(attempts, 2);
  assert.equal((await call(retryPath, "a", "1", "GET")).headers.get("location"), "/#health-error-session");
  assert.equal(await back("a", "1"), "/#health-error-session");
  assert.ok(!db.prepare("SELECT secret FROM google_health").get().secret.includes("private-refresh"));
  assert.equal((await call("diagnostic", "b")).status, 404);
  const data = await (await call("diagnostic")).json();
  assert.equal(data.samples.sleep, true);
  assert.ok(!JSON.stringify(data).includes("private-data"));
  fault = "partial";
  const partial = await (await call("diagnostic")).json();
  assert.equal(partial.samples.sleep, true);
  assert.equal(partial.samples["daily-resting-heart-rate"], false);
  assert.equal(partial.samples.steps, null);
  assert.equal(partial.errors.steps, "Service injoignable");
  assert.equal(partial.errors["heart-rate"], "HTTP 400");
  assert.equal(partial.errors["heart-rate-variability"], "Réponse illisible");
  assert.ok(!JSON.stringify(partial).includes("private-data"));
  for (const [mode, status] of [
    ["expired", 409],
    ["network", 502],
    ["client", 502],
  ]) {
    fault = mode;
    assert.equal((await call("diagnostic")).status, status);
  }
  fault = "rotate";
  const previous = db.prepare("SELECT secret FROM google_health").get().secret;
  assert.equal((await call("diagnostic")).status, 200);
  const nextSecret = db.prepare("SELECT secret FROM google_health").get().secret;
  assert.notEqual(nextSecret, previous);
  assert.ok(!nextSecret.includes("replacement"));
  fault = "";
  const exercise = {date: "2026-03-29", startedAt: "2026-03-29T00:45:00Z", duration: 30, activity: "CrossFit"};
  const writeScope = "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly";
  assert.equal(await exportHealthSession(e, "a", exercise), undefined);
  db.exec(readFileSync("health-migrations/0003_session_export.sql", "utf8"));
  e.GH_EXPORT_SESSIONS = "1";
  assert.equal(await exportHealthSession(e, "b", exercise), undefined);
  assert.equal(await exportHealthSession(e, "a", exercise), "authorization");
  assert.deepEqual(await (await call("status", "a", "1", "GET")).json(), {connected: true, sessionExport: false});
  const writeAuth = new URL((await (await call("connect")).json()).url);
  tokenScope = writeAuth.searchParams.get("scope");
  assert.deepEqual(tokenScope.split(" "), [...scope.split(" "), writeScope]);
  const writeCallback = "callback?code=example&state=" + writeAuth.searchParams.get("state");
  assert.equal((await call(writeCallback, "a", "1", "GET")).headers.get("location"), "/#health-ok");
  assert.deepEqual(await (await call("status", "a", "1", "GET")).json(), {connected: true, sessionExport: true});
  assert.equal(await exportHealthSession(e, "a", {...exercise, date: "2026-03-28"}), "time");
  assert.equal(await exportHealthSession(e, "a", exercise), "exported");
  fault = "exercise-pending";
  assert.equal(await exportHealthSession(e, "a", exercise), "pending");
  fault = "exercise-refused";
  assert.equal(await exportHealthSession(e, "a", exercise), "authorization");
  fault = "";
  tokenScope = scope;
  assert.equal(await exportHealthSession(e, "a", exercise), "authorization");
  assert.equal((await (await call("disconnect")).json()).revoked, true);
  assert.equal(await exportHealthSession(e, "a", exercise), "authorization");
  assert.equal((await call("diagnostic")).status, 409);
  db.close();
});
