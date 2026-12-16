import {test, before, after} from "node:test";
import assert from "node:assert/strict";
import {startWorker, client, ADMIN_EMAIL, mondayOf, today, addDays} from "./helpers.mjs";
import {sessionRecordCandidates, summarizeSessionResult} from "../public/js/session-result-data.js";
import {prefillSessionResult} from "../public/js/session-result-prefill.js";

const reference = "2026-11-30",
  date = today() < reference ? today() : reference;
const monday = mondayOf(date),
  end = addDays(monday, 6);
const week = `/week-data?from=${monday}&to=${end}`;
const names = {
  snatch: "Snatch",
  back: "Back Squat",
  front: "Front Squat",
  burpees: "Burpees",
  bike: "Bike",
  ski: "SkiErg",
  muscle: "Bar Muscle-up",
  butterfly: "Butterfly Pull-ups",
  manual: "Développé strict",
};
const programFields = {name: "Hybride", start: monday, end};
const moves = {},
  checks = {};
let worker, athlete, other, guest, token, program, wod, activity;
const ok = async request => {
  const response = await request;
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
};
const performed = (key, fields) => ({movement_id: moves[key], ...fields});
const sets = pairs => pairs.map(([reps, load_kg]) => ({reps, load_kg}));
const fixture = () => ({
  version: 1,
  blocks: [
    {
      type: "weightlifting",
      movements: [
        performed("snatch", {
          sets: sets([
            [3, 40],
            [3, 40],
            [3, 45],
            [3, 45],
            [3, 45],
            [1, 50],
            [1, 50],
            [1, 50],
          ]),
        }),
      ],
    },
    {
      type: "strength",
      movements: [
        performed("front", {
          replaces_movement_id: moves.back,
          sets: sets([
            [5, 60],
            [5, 60],
            [5, 60],
            [5, 65],
            [5, 65],
            [3, 70],
          ]),
        }),
      ],
    },
    {
      type: "metcon",
      format: "amrap",
      duration_seconds: 720,
      score: {rounds: 6},
      movements: [
        performed("burpees", {per_round: {reps: 10}}),
        performed("ski", {replaces_movement_id: moves.bike, per_round: {calories: 10}}),
        performed("butterfly", {replaces_movement_id: moves.muscle, per_round: {reps: 10}}),
      ],
    },
  ],
});
const session = extra => ({
  program_id: program,
  wod_id: wod,
  session_date: date,
  activity_id: activity,
  duration_minutes: 50,
  ...extra,
});
const read = async id => (await ok(athlete.get(week))).sessions.find(row => row.id === id);
const checked = async id =>
  (await ok(athlete.get(week))).checks
    .filter(row => row.session_id === id)
    .map(row => row.movement_id)
    .sort();
const api = (method, path, body, version) =>
  guest.call(method, path, body, {Authorization: `Bearer ${token}`, ...(version ? {"If-Match": `"${version}"`} : {})});

before(async () => {
  worker = await startWorker();
  const admin = client(worker.base, "203.0.113.1");
  [athlete, other, guest] = [2, 3, 4].map(n => client(worker.base, `203.0.113.${n}`));
  for (const [actor, email] of [
    [admin, ADMIN_EMAIL],
    [athlete, "resultats@test.local"],
    [other, "autre@test.local"],
  ])
    await ok(actor.post("/register", {email, password: "MotDePasse-Test-123"}));
  for (const member of [athlete])
    assert.equal(
      (await admin.put("/admin/users/" + (await member.get("/me")).data.user.id, {is_ai: true, is_premium: false}))
        .status,
      200
    );
  activity = (await ok(athlete.get("/activities"))).activities[0].id;
  ({id: program} = await ok(athlete.post("/programs", programFields)));
  for (const [key, name] of Object.entries(names)) {
    const method = ["snatch", "back", "front", "manual"].includes(key)
      ? "force"
      : ["bike", "ski"].includes(key)
        ? "distance"
        : "reps";
    const category =
      key === "snatch" ? "lift" : method === "force" ? "force" : method === "distance" ? "engine" : "gym";
    moves[key] = (await ok(admin.post("/admin/movements", {name, measurement_method: method, category}))).id;
  }
  for (const name of ["snatch", "back", "front", "muscle", "butterfly", "manual"])
    checks[name] = (await ok(athlete.post(`/programs/${program}/movements`, {catalog_movement_id: moves[name]}))).id;
  ({id: wod} = await ok(
    athlete.post(`/programs/${program}/wods`, {
      name: "Hybride #1",
      activity_id: activity,
      duration_minutes: 50,
      is_tracked: true,
      catalog_movement_ids: [moves.snatch, moves.back, moves.muscle],
    })
  ));
  await ok(
    athlete.put(`/wods/${wod}/weekly-programming`, {
      week_start: monday,
      content: "Snatch, Back Squat, Bike et Bar Muscle-up",
    })
  );
  for (const [rep_count, value] of [
    [1, 60],
    [3, 70],
  ])
    await ok(athlete.post("/prs", {movement_id: moves.snatch, value, rep_count, record_date: addDays(date, -1)}));
  const issued = await athlete.call(
    "POST",
    "/api-keys",
    {
      name: "Résultats",
      expires_on: addDays(today(), 7),
      permissions: ["coaching:read", "workouts:read", "workouts:write"],
    },
    {Origin: worker.base}
  );
  assert.equal(issued.status, 201, JSON.stringify(issued.data));
  token = issued.data.token;
});
after(() => worker?.stop());

test("Hybride #1 : volumes, remplacements, Focus, prévisionnel inchangé et lecture coach", async () => {
  const {id} = await ok(
    athlete.post(
      "/sessions",
      session({detailed_result: fixture(), cardio_intensity: 3, actual_comment: "Séance adaptée"})
    )
  );
  const saved = await read(id),
    summary = saved.detailed_result_summary;
  const measures = Object.fromEntries(summary.movements.map(m => [m.movement_id, m]));
  assert.deepEqual(
    [
      measures[moves.snatch].sets,
      measures[moves.snatch].reps,
      measures[moves.snatch].tonnage_kg,
      measures[moves.snatch].relative_1rm_pct,
    ],
    [8, 18, 795, 83.33]
  );
  assert.deepEqual(
    [measures[moves.front].sets, measures[moves.front].reps, measures[moves.front].tonnage_kg],
    [6, 28, 1760]
  );
  assert.deepEqual(
    [
      measures[moves.burpees].reps,
      measures[moves.ski].calories,
      measures[moves.butterfly].reps,
      summary.total_tonnage_kg,
    ],
    [60, 60, 60, 2555]
  );
  assert.equal(measures[moves.front].relative_1rm_pct, null);
  assert.equal(saved.detailed_result.blocks[1].movements[0].replaced_movement_name, names.back);
  assert.equal(saved.detailed_result.blocks[0].movements[0].rpe, undefined);
  assert.equal(saved.detailed_result.blocks[0].movements[0].technique, undefined);
  assert.equal(saved.detailed_result.feeling, undefined);
  assert.deepEqual(await checked(id), [checks.snatch, checks.front, checks.butterfly].sort());
  const catalogChecks = (await ok(athlete.get(week))).catalogChecks.filter(row => row.session_id === id);
  assert.deepEqual(catalogChecks.map(row => row.catalog_movement_id).sort(), [moves.burpees, moves.ski].sort());
  const context = await ok(api("GET", `/coaching-context?date=${date}&program_id=${program}`));
  assert.equal(context.week.completed_sessions.find(s => s.id === id).detailed_result_summary.total_tonnage_kg, 2555);
  assert.equal(context.recent.sessions.find(s => s.id === id).actual_comment, "Séance adaptée");
  assert.equal(context.week.intense_cardio_exposures, 1);
  assert.match(JSON.stringify(context.programs), /Snatch, Back Squat, Bike et Bar Muscle-up/);
  assert.equal((await ok(athlete.get("/prs"))).records.length, 2);
  assert.equal(
    (await ok(other.get(week))).sessions.some(s => s.id === id),
    false
  );
  assert.equal((await other.put(`/sessions/${id}`, session({detailed_result: null}))).status, 404);
});

test("Séance ancienne, résultat partiel, zéros, édition concurrente et choix manuels", async () => {
  const {id} = await ok(athlete.post("/sessions", session()));
  const path = `/sessions/${id}`;
  assert.equal((await read(id)).detailed_result, null);
  const detailed_result = {
    blocks: [
      {
        type: "strength",
        movements: [performed("front", {sets: [{reps: 0, load_kg: 0}, {load_kg: 60}]}), performed("manual", {})],
      },
    ],
    feeling: {pain: "none", effort: "easy"},
    focus_overrides: {movement_ids: {[checks.manual]: true}},
  };
  await ok(athlete.put(path, session({detailed_result, movement_ids: [checks.manual, checks.front]})));
  const first = await read(id);
  assert.equal(first.detailed_result_summary.total_tonnage_kg, 0);
  assert.equal(first.detailed_result_summary.movements[0].max_load_kg, 60);
  assert.equal(first.detailed_result_summary.movements[1].reps, null);
  const {edit_version} = await ok(api("PUT", path, {actual_comment: "Ancien client"}, first.edit_version));
  assert.deepEqual((await read(id)).detailed_result, first.detailed_result);
  assert.equal((await api("PUT", path, {detailed_result: null}, first.edit_version)).status, 412);
  const next = await ok(
    api(
      "PUT",
      path,
      {detailed_result: {blocks: [{type: "strength", movements: [performed("snatch", {})]}]}},
      edit_version
    )
  );
  assert.deepEqual(await checked(id), [checks.manual, checks.snatch].sort());
  await ok(api("PUT", path, {detailed_result: null}, next.edit_version));
  assert.equal((await read(id)).detailed_result, null);
  assert.deepEqual(await checked(id), [checks.manual]);
  await ok(athlete.del(path));
  assert.equal(await read(id), undefined);
  assert.deepEqual(await checked(id), []);
});

test("Validation des formats et des champs serveur et changement de Metcon sur la même séance", async () => {
  const wrap = block => ({detailed_result: {blocks: [block]}});
  for (const block of [
    {type: "metcon", score: {time_seconds: 300, reps: 15}},
    {type: "metcon", score: {reps: -1}},
    {type: "metcon", format: "for_time", score: {time_seconds: 300, progress_reps: 15}},
    {type: "metcon", format: "for_time", time_cap_seconds: 300, score: {time_seconds: 301}},
    {type: "metcon", format: "emom", duration_seconds: 180, score: {validated_minutes: 4}},
    {
      type: "metcon",
      format: "amrap",
      score: {rounds: 6, extra_reps: 10},
      movements: [performed("burpees", {per_round: {reps: 10}})],
    },
    {type: "strength", movements: [performed("front", {sets: [{reps: "3"}]})]},
    {type: "engine", movements: [performed("ski", {sets: [{load_kg: 1}]})]},
    {type: "gymnastics", movements: [performed("muscle", {sets: [{reps: 3, unbroken_reps: 4}]})]},
    {type: "strength", movements: [{movement_id: "inexistant"}]},
  ])
    assert.equal((await athlete.post("/sessions", session(wrap(block)))).status, 400, JSON.stringify(block));
  const valid = [
    {type: "metcon", score: {time_seconds: 485}},
    {type: "metcon", format: "amrap", score: {reps: 150}},
    {type: "metcon", score: {reps: 0}},
    {type: "metcon", format: "for_time", score: {progress_reps: 0}},
    {
      type: "metcon",
      format: "emom",
      duration_seconds: 180,
      score: {validated_minutes: 3},
      movements: [performed("front", {sets: [{reps: 5, load_kg: 20}]})],
    },
    {type: "engine", movements: [performed("ski", {sets: [{duration_seconds: 60, calories: 10, distance_m: 150}]})]},
    {type: "gymnastics", movements: [performed("muscle", {sets: [{reps: 3, unbroken_reps: 3, load_kg: 5}]})]},
    {type: "team", score: {team_value: 12, team_unit: "rounds", individual_contribution: "Deux tours"}},
  ];
  const {id} = await ok(athlete.post("/sessions", session(wrap(valid[0]))));
  for (const [i, block] of valid.entries()) {
    if (i) await ok(athlete.put(`/sessions/${id}`, session(wrap(block))));
    const saved = (await read(id)).detailed_result.blocks[0];
    assert.equal(saved.type, block.type);
    if (block.score) assert.deepEqual(saved.score, block.score);
    if (!block.movements) assert.deepEqual(saved.movements, []);
  }
});

test("Préremplissage conservateur et répartition d’un AMRAP confirmé", () => {
  const source = {
    blocks: [
      {type: "force", text: "5 × 3 · 14 min\n• Snatch @ 50 kg\n• mouvement incomplet"},
      {type: "metcon", text: "AMRAP 12 min\n• 10 Burpees\n• 10 cal SkiErg"},
    ],
  };
  const catalog = [
    {id: "s", name: "Snatch", category: "lift", measurement_method: "load"},
    {id: "b", name: "Burpees", measurement_method: "reps"},
    {id: "ski", name: "SkiErg", measurement_method: "distance"},
  ];
  const blocks = prefillSessionResult(source, catalog);
  assert.deepEqual(
    blocks.map(b => b.type),
    ["strength", "metcon"]
  );
  assert.deepEqual(
    blocks[0].movements[0].sets,
    Array.from({length: 5}, () => ({reps: 3, load_kg: 50}))
  );
  assert.equal(blocks[1].format, "amrap");
  assert.ok(blocks.every(block => !Object.hasOwn(block, "duration_seconds") && !Object.hasOwn(block, "label")));
  const [forTime] = prefillSessionResult(
    {blocks: [{type: "metcon", label: "Circuit A", duree_min: 8, text: "For Time · Time cap 8 min"}]},
    catalog
  );
  assert.equal(forTime.format, "for_time");
  assert.equal(forTime.time_cap_seconds, undefined);
  assert.equal(forTime.duration_seconds, undefined);
  assert.equal(forTime.label, undefined);
  assert.deepEqual(blocks[1].score, {});
  assert.deepEqual(blocks[1].movements, []);
  const amrap = {
    ...blocks[1],
    score: {rounds: 6, extra_reps: 12},
    movements: [
      {movement_id: "b", per_round: {reps: 10}},
      {movement_id: "ski", per_round: {calories: 10}},
    ],
  };
  const summary = summarizeSessionResult({blocks: [amrap]});
  assert.deepEqual(
    [summary.movements[0].reps, summary.movements[1].calories, summary.blocks[0].scored_units],
    [70, 62, 132]
  );
  assert.deepEqual(prefillSessionResult({content: "Essayer environ 10 Burpees si possible"}, catalog), []);
  assert.deepEqual(prefillSessionResult({content: "Séance libre", movementIds: ["s"]}, catalog), []);
  const hybrid = prefillSessionResult(
    {
      blocks: [
        {type: "echauffement", text: " "},
        {type: "force", text: "• 3 × 2 Snatch @ 45 kg\n• 4 × 5 Back Squat @ 60 kg"},
        {type: "metcon", text: "AMRAP 12 min"},
      ],
    },
    [...catalog, {id: "sq", name: "Back Squat", category: "force", measurement_method: "force"}]
  );
  assert.deepEqual(
    hybrid.map(b => b.type),
    ["strength", "metcon"]
  );
  assert.deepEqual(hybrid[0].movements[0].sets, Array(3).fill({reps: 2, load_kg: 45}));
  assert.deepEqual(hybrid[0].movements[1].sets, Array(4).fill({reps: 5, load_kg: 60}));
  const manual = prefillSessionResult(
    {
      content: "WOD Hybride #1\n### Haltérophilie\n• 5 × 2 Snatch @ 45 kg\n⚡ METCON — For Time\nFinisher :",
    },
    catalog
  );
  assert.deepEqual(
    manual.map(b => b.type),
    ["technique", "metcon"]
  );
  assert.equal(manual[0].movements[0].sets.length, 5);
  assert.equal(manual[1].format, "for_time");
  const actualShape = prefillSessionResult(
    {
      blocks: [
        {type: "echauffement", text: "10 min\nCardio facile et mobilité"},
        {type: "technique", text: "15 min\n• 6×2 Snatch @ 42,5–45 kg", movement_ids: ["lift-1"]},
        {type: "force", text: "15 min\n• 3×5 Back Squat @ 90–95 kg", movement_ids: ["squat-1"]},
        {type: "metcon", text: "AMRAP · 12 min"},
        {type: "retour_au_calme", text: "8 min\nRécupération et respiration"},
      ],
    },
    [
      {id: "lift-1", name: "Snatch / power", category: "lift", measurement_method: "load"},
      {id: "squat-1", name: "Back Squat", category: "force", measurement_method: "force"},
    ]
  );
  assert.deepEqual(
    actualShape.map(b => b.type),
    ["technique", "strength", "metcon"]
  );
  assert.equal(actualShape[0].movements[0].movement_id, "lift-1");
  assert.deepEqual(actualShape[0].movements[0].sets, Array(6).fill({reps: 2}));
  assert.deepEqual(actualShape[1].movements[0].sets, Array(3).fill({reps: 5}));
  const boxTechnique = prefillSessionResult(
    {
      movementIds: ["clean-1", "jerk-1", "bike-1"],
      blocks: [{type: "technique", text: "Clean : 5 × 2 à 55 kg\nPuis Jerk — travail de placement"}],
    },
    [
      {id: "clean-1", name: "Clean / power", category: "lift", measurement_method: "load"},
      {id: "jerk-1", name: "Jerk", category: "lift", measurement_method: "load"},
      {id: "bike-1", name: "Bike", category: "engine", measurement_method: "distance"},
    ]
  );
  assert.deepEqual(
    boxTechnique.map(block => [block.type, block.movements.map(move => [move.movement_id, move.sets])]),
    [
      [
        "technique",
        [
          ["clean-1", []],
          ["jerk-1", []],
        ],
      ],
    ]
  );
  const combinedTechnique = prefillSessionResult(
    {blocks: [{type: "technique", text: "Complexe de Clean + Jerk\n↳ adapté : Bike"}]},
    [
      {id: "clean", name: "Clean", measurement_method: "load"},
      {id: "jerk", name: "Jerk", measurement_method: "load"},
      {id: "bike", name: "Bike", measurement_method: "distance"},
    ]
  );
  assert.deepEqual(
    combinedTechnique[0].movements.map(move => move.movement_id),
    ["clean", "jerk"]
  );
  const hybrid2 = prefillSessionResult(
    {
      blocks: [
        {type: "technique", text: "15 min\n• 5×2 Clean @ 55 kg", movement_ids: ["clean-1"]},
        {type: "technique", text: "15 min\n• 4×2 Jerk @ 50 kg", movement_ids: ["jerk-1"]},
        {type: "metcon", text: "AMRAP · 12 min"},
      ],
    },
    [
      {id: "clean-1", name: "Clean / power", category: "lift", measurement_method: "load"},
      {id: "jerk-1", name: "Jerk", category: "lift", measurement_method: "load"},
    ]
  );
  assert.deepEqual(
    hybrid2.map(block => block.type),
    ["technique", "metcon"]
  );
  assert.deepEqual(
    hybrid2[0].movements.map(move => [move.movement_id, move.sets.length]),
    [
      ["clean-1", 5],
      ["jerk-1", 4],
    ]
  );
});

test("WOD de box : les mouvements ambigus restent à préciser dans le bloc Technique", () => {
  const catalog = [
    ["clean-power", "Clean / power"],
    ["clean-squat", "Clean / squat"],
    ["jerk", "Jerk"],
    ["snatch-power", "Snatch / power"],
    ["snatch-squat", "Snatch / squat"],
  ].map(([id, name]) => ({id, name, category: "lift", measurement_method: "load"}));
  const source = {
    movementIds: ["clean-power", "clean-squat", "jerk"],
    blocks: [
      {
        type: "warmup",
        text: "10 min\nCardio facile, mobilité spécifique, activation et montées progressives sans fatigue.",
      },
      {
        type: "technique",
        text: "15 min\nTrajectoire et réception, repos 90–120 s.\n• 5×2 Clean @ 60–65 kg\n\n15 min\nDepuis rack : dip vertical et verrouillage stable.\n• 5×2 Jerk @ 50–55 kg\n\n15 min\n• 5×5 Snatch @ 50–55 kg",
      },
      {type: "metcon", text: "EMOM · 15 min · Time cap 15 min"},
    ],
  };
  const blocks = prefillSessionResult(source, catalog);
  assert.deepEqual(
    blocks.map(block => block.type),
    ["technique", "metcon"]
  );
  assert.deepEqual(
    blocks[0].movements.map(move => [move.movement_name, move.movement_id, move.variantIds, move.sets]),
    [
      ["Clean", undefined, ["clean-power", "clean-squat"], Array(5).fill({reps: 2})],
      ["Jerk", "jerk", undefined, Array(5).fill({reps: 2})],
      ["Snatch", undefined, ["snatch-power", "snatch-squat"], Array(5).fill({reps: 5})],
    ]
  );
  const [unambiguous] = prefillSessionResult({...source, movementIds: ["clean-squat", "jerk"]}, catalog);
  assert.equal(unambiguous.movements[0].movement_id, "clean-squat");
  assert.equal(unambiguous.movements[0].variantIds, undefined);
});

test("WOD de box : Squat Clean et Split Jerk conservent leurs séries", () => {
  const catalog = [
    ["clean-power", "Clean / power"],
    ["clean-squat", "Clean / squat"],
    ["jerk", "Jerk"],
  ].map(([id, name]) => ({id, name, category: "lift", measurement_method: "load"}));
  const source = {
    blocks: [
      {type: "warmup", text: "10 min\nMobilité spécifique, montées en charge."},
      {
        type: "technique",
        text: "15 min\nRepos 90–120 s, reset entre reps.\n• 6×3 Squat Clean @ 57,5–62,5 kg\n\n20 min\nJerk depuis rack, repos 90–120 s.\n• 6×2 Split Jerk @ 50–55 kg",
      },
      {type: "metcon", text: "EMOM · 12 min · Time cap 12 min"},
    ],
  };
  const getMoves = (wod, movements) => {
    const blocks = prefillSessionResult(wod, movements);
    assert.deepEqual(
      blocks.map(block => block.type),
      ["technique", "metcon"]
    );
    return blocks[0].movements.map(move => [move.movement_id, move.sets]);
  };
  assert.deepEqual(getMoves(source, catalog), [
    ["clean-squat", Array(6).fill({reps: 3})],
    ["jerk", Array(6).fill({reps: 2})],
  ]);
  assert.deepEqual(
    getMoves({...source, movementIds: ["clean-power"]}, [
      ...catalog,
      {id: "split-jerk", name: "Split Jerk", category: "lift", measurement_method: "load"},
    ]),
    [
      ["clean-squat", Array(6).fill({reps: 3})],
      ["split-jerk", Array(6).fill({reps: 2})],
    ]
  );
});

test("suggestions de PR : mouvement et RM identiques, meilleure série réellement saisie", () => {
  const catalog = [
    {id: "squat", name: "Squat", measurement_method: "force"},
    {id: "bike", name: "Bike", measurement_method: "distance"},
  ];
  const records = [
    {movement_id: "squat", rep_count: 5, value: 100},
    {movement_id: "squat", rep_count: 1, value: 160},
  ];
  const blocks = [
    {
      movements: [
        {
          movement_id: "squat",
          per_round: {reps: 5, load_kg: 200},
          sets: [
            {reps: 5, load_kg: 100},
            {reps: 5, load_kg: 105},
            {reps: 5, load_kg: 110.25},
            {reps: 1, load_kg: 150},
            {reps: 3, load_kg: 100},
            {reps: 21, load_kg: 200},
            {reps: 2},
          ],
        },
        {movement_id: "bike", sets: [{reps: 5, load_kg: 200}]},
      ],
    },
  ];
  assert.deepEqual(sessionRecordCandidates({blocks}, catalog, records), [
    {movement_id: "squat", name: "Squat", rep_count: 5, value: 110.25, previous: 100},
    {movement_id: "squat", name: "Squat", rep_count: 3, value: 100, previous: 0},
  ]);
});
