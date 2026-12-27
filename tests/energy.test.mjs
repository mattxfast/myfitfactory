import {googleWeight} from "../src/google-health.js";
import test from "node:test";
import assert from "node:assert/strict";
import {midnight, localDay, importHealth} from "../src/health-import.js";
test("Santé : jours parisiens et isolation", async () => {
  assert.equal(midnight("2026-10-26") - midnight("2026-10-25"), 25 * 3600000);
  assert.equal(localDay(midnight("2026-03-29")), "2026-03-29");
  await importHealth({HEALTH_DB: {}});
});
import {replay, workout} from "../public/js/energy-model.js";
import {health} from "../src/health.js";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const day = "2026-10-10",
  t = midnight(day);
function sample(hours = 8) {
  const hr = {},
    steps = {};
  for (let i = 0; i < 96; i++) {
    hr[t + i * 900000] = 80;
    steps[t + i * 900000] = 15;
  }
  return {day, hr, steps, rest: 60, sleep: [[t, t + hours * 3600000, hours * 60]]};
}
test("Sommeil, bureau, effort unique, absence, recalcul et continuité", () => {
  const calc = d => replay([d], day)[0];
  const good = calc(sample()),
    short = calc(sample(4));
  assert.ok(good.wake > short.wake && good.wake < 100 && good.score < good.wake);
  assert.equal(calc({day}).score, null);
  assert.equal(calc({day, hr: {[t]: 70}}).score, null);
  const force = workout(
    {started_at: new Date(t + 43200000).toISOString(), duration_minutes: 60},
    {total_tonnage_kg: 6000, movements: [{movement_name: "Squat", relative_1rm_pct: 90}]}
  );
  for (const session of [force, {...force, intensity: 1.6}, {...force, minutes: 120, intensity: 1}]) {
    const sport = calc({...sample(), workouts: [session]});
    assert.ok(sport.score < good.score && sport.muscles.Jambes < 100);
    assert.deepEqual(calc({...sample(), workouts: [session, session]}).score, sport.score);
  }
  const next = "2026-10-11",
    a = midnight(next);
  const second = replay([sample(), {day: next, sleep: [[a, a + 28800000, 480]]}], next)[1];
  assert.ok(Math.abs(second.points[0].value - good.score) <= 2);
  assert.deepEqual(calc(sample()), good);
});
test("Santé : opt-in, isolation, import borné, ressenti et effacement", async t => {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_google_health", "0002_energy"])
    db.exec(readFileSync("health-migrations/" + name + ".sql", "utf8"));
  db.exec("INSERT INTO google_health(user_id,secret) VALUES('a','mock')");
  const e = {
    ENERGY_OWNER_USER_ID: "a",
    HEALTH_DB: {
      prepare: q => ({
        bind: (...args) => {
          const s = db.prepare(q);
          return {
            first: () => s.get(...args),
            all: () => ({results: s.all(...args)}),
            run: () => ({meta: s.run(...args)}),
          };
        },
      }),
      batch: arr => arr.map(x => x.run()),
    },
    DB: {prepare: () => ({bind: () => ({all: () => ({results: []})})})},
  };
  const call = (b, id = "a", coach = false) =>
    health(
      new Request("https://example.org/api/health?day=" + day, b ? {method: "POST", body: JSON.stringify(b)} : {}),
      e,
      id,
      "",
      coach
    );
  assert.equal((await call(null, "b")).status, 404);
  const settings = new Request("https://example.org/api/health?settings=1");
  assert.equal((await health(settings, e, "b", "")).status, 404);
  assert.equal((await call({action: "options", automatic: true, coach: false})).status, 200);
  const prefs = await (await health(settings, e, "a", "")).json();
  assert.deepEqual(Object.keys(prefs).sort(), ["job", "synced", "today"]);
  assert.equal(prefs.job.automatic, 1);
  assert.equal(prefs.job.cursor, prefs.job.until_day);
  assert.equal((await call({action: "sync", from: "2026-01-01", to: day})).status, 400);
  assert.equal((await call({action: "sync", from: day, to: day})).status, 200);
  assert.equal((await call({action: "refresh"})).status, 409);
  assert.equal((await (await health(settings, e, "a", "")).json()).job.cursor, day);
  assert.deepEqual(await call(null, "a", true), {});
  assert.equal((await call({action: "feedback", day, fatigue: 3, stress: 5, soreness: 1})).status, 200);
  db.prepare("INSERT INTO energy_days VALUES(?,?,?,?)").run("a", day, JSON.stringify(sample()), 1);
  const result = await (await call()).json();
  assert.equal(result.history.length, 90);
  assert.equal(result.history.at(-1).feedback.stress, 5);
  assert.equal(result.meta.latest, day);
  const local = new Request("https://example.org/api/health?local=1&day=" + day);
  assert.equal((await health(local, e, "b", "")).status, 404);
  const response = await health(local, e, "a", "");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const {series, days, until} = await response.json();
  assert.equal(series.length, 1);
  Object.assign(days.at(-2), JSON.parse(series[0].payload));
  const simulated = replay(days, day, until).at(-2);
  assert.equal(simulated.score, result.history.at(-1).score);
  await call({action: "options", automatic: false, coach: true});
  assert.ok((await call(null, "a", true)).energy_reserve);
  db.exec("UPDATE google_health SET connected_at=1");
  const auth = {access: "mock", connected: 1},
    now = Date.now();
  const point = (delta, weightGrams) => ({
    weight: {weightGrams, sampleTime: {physicalTime: new Date(now + delta).toISOString()}},
  });
  const mock = t.mock.method(globalThis, "fetch", async url => {
    assert.match(String(url), /dataTypes\/weight/);
    return Response.json({dataPoints: [point(-1000, 72580), point(-2000, 84000), point(60000, 90000), point(0, 0)]});
  });
  assert.equal(await googleWeight(e, "b", auth), null);
  assert.deepEqual(await googleWeight(e, "a", auth), {kg: 72.6, measured: now - 1000});
  const weightRequest = new Request("https://example.org/api/health?weight=1");
  assert.equal((await (await health(weightRequest, e, "a", "")).json()).weight.kg, 72.6);
  assert.equal(mock.mock.callCount(), 1);
  mock.mock.mockImplementation(async () => Response.error());
  assert.equal((await googleWeight(e, "a", auth)).stale, true);
  await call({action: "erase"});
  assert.equal(db.prepare("SELECT count(*) n FROM health_weight").get().n, 0);
  assert.equal((await (await call()).json()).meta.latest, null);
  assert.equal((await call({action: "refresh"}, "b")).status, 404);
  assert.equal((await call({action: "refresh", from: day, to: day})).status, 202);
  const recent = await (await health(settings, e, "a", "")).json();
  assert.equal(Date.parse(recent.today) - Date.parse(recent.job.cursor), 86400000);
  assert.equal(Date.parse(recent.job.until_day) - Date.parse(recent.today), 86400000);
  assert.equal((await call({action: "refresh"})).status, 409);
  db.exec("DELETE FROM google_health");
  assert.equal((await call({action: "refresh"})).status, 409);
});
import {collect} from "../src/health-import.js";
test("Google Health v4 : agrégats, pagination, heures de Paris et doublons", async context => {
  const startTime = new Date(t).toISOString();
  context.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.redirect, "manual");
    const kind = url.split("/dataTypes/")[1].split("/")[0];
    if (init.method === "POST") {
      const req = JSON.parse(init.body);
      assert.equal(req.range.startTime, startTime);
      assert.equal(req.windowSize, "900s");
      return Response.json({
        rollupDataPoints: [
          {startTime, ...(kind === "heart-rate" ? {heartRate: {beatsPerMinuteAvg: 73.3}} : {steps: {countSum: "100"}})},
        ],
        ...(!req.pageToken ? {nextPageToken: "more"} : {}),
      });
    }
    const date = {year: 2026, month: 10, day: 10};
    return Response.json({
      dataPoints: [
        kind === "sleep"
          ? {
              sleep: {
                interval: {startTime, endTime: new Date(t + 28800000).toISOString()},
                summary: {minutesAsleep: "440"},
              },
            }
          : kind === "daily-resting-heart-rate"
            ? {dailyRestingHeartRate: {date, beatsPerMinute: "57"}}
            : {dailyHeartRateVariability: {date, averageHeartRateVariabilityMilliseconds: 41}},
      ],
    });
  });
  const data = (await collect("mock", day, "2026-10-11"))[day];
  assert.deepEqual(data, {hr: {[t]: 73}, steps: {[t]: 100}, rest: 57, hrv: 41, sleep: [[t, t + 28800000, 440]]});
});
test("Défaillance isolée du cardio et lecture quotidienne", async context => {
  let attempts = 0;
  context.mock.method(globalThis, "fetch", async url => {
    if (url.includes("/heart-rate/")) {
      attempts++;
      throw new Error("offline");
    }
    return Response.json({});
  });
  const data = await collect("mock", day, "2026-10-12");
  assert.equal(attempts, 2);
  assert.deepEqual(data[day], {missing: ["hr"], steps: {}, sleep: []});
});
test("Secours sans rollUp, dédoublonnage des échantillons de pouls", async context => {
  context.mock.method(globalThis, "fetch", async (url, init) => {
    if (!url.includes("/heart-rate/")) return Response.json({});
    if (init.method === "POST") throw new Error("timeout");
    const point = (bpm, time) => ({
      heartRate: {beatsPerMinute: bpm, sampleTime: {physicalTime: new Date(time).toISOString()}},
    });
    return Response.json({dataPoints: [point(60, t), point(60, t), point(80, t + 30000)]});
  });
  const data = await collect("mock", day, "2026-10-11");
  assert.deepEqual(data[day].hr, {[t]: 70});
});
test("Sommeil consolidé au réveil, priorité au marquage principal et secours brut", async context => {
  let raw = 0,
    empty = false;
  const sleep = {
    interval: {startTime: new Date(t - 3600000).toISOString(), endTime: new Date(t + 3600000).toISOString()},
    summary: {minutesAsleep: 105},
    metadata: {mainSleep: true},
  };
  context.mock.method(globalThis, "fetch", async url => {
    if (!url.includes("/sleep/")) return Response.json({});
    if (url.includes(":reconcile")) {
      if (empty) return Response.json({});
    } else raw++;
    return Response.json({dataPoints: [{sleep}]});
  });
  const read = async () => (await collect("mock", day, "2026-10-11"))[day];
  const data = await read();
  assert.equal(raw, 0);
  assert.equal(replay([{day, ...data}], day)[0].minutes, 105);
  empty = true;
  assert.deepEqual((await read()).sleep, data.sleep);
  assert.equal(raw, 1);
});
