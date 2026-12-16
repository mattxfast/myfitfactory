// Suivi de l'alimentation : analyse d'un repas par IA (faux service OpenAI local), repas enregistrés, contrôles d'accès.
import {test, before, after} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {startWorker, client, today, addDays, ADMIN_EMAIL} from "./helpers.mjs";

const PASSWORD = "MotDePasse-Test-123";
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U";
const aliment = (nom, quantite, grammes, kcal, proteines_g) => ({
  nom,
  quantite,
  grammes,
  kcal,
  proteines_g,
  glucides_g: 10,
  sucres_g: 1,
  lipides_g: 2,
  satures_g: 0.5,
  fibres_g: 1.5,
  sel_g: 0.2,
});
const FAKE_MEAL = {
  titre: "Poulet riz",
  aliments: [aliment("Blanc de poulet", "150 g", 150, 180, 34.5), aliment("Riz basmati cuit", "200 g", 200, 260, 5.4)],
  confiance: "bonne",
  remarques: "Repas riche en protéines.",
};
let worker,
  openai,
  requests = [],
  alice,
  bob;

before(async () => {
  openai = createServer((req, res) => {
    let raw = "";
    req.on("data", c => (raw += c));
    req.on("end", () => {
      const request = JSON.parse(raw);
      requests.push(request);
      const fields = request.text.format.schema.properties.aliments.items.required;
      let result = FAKE_MEAL;
      if (fields.includes("ligne")) {
        const {aliments} = JSON.parse(request.input[0].content[0].text);
        result = {
          titre: FAKE_MEAL.titre,
          confiance: "moyenne",
          remarques: null,
          aliments: aliments
            .map(({ligne, nom}, i) => {
              const {nom: ignoredName, quantite, ...values} = FAKE_MEAL.aliments[i];
              return {...values, ligne: nom === "Indice répété" ? 1 : ligne};
            })
            .reverse(),
        };
      } else if (!fields.includes("grammes")) {
        result = {
          titre: FAKE_MEAL.titre,
          remarques: null,
          aliments: FAKE_MEAL.aliments.map(({nom, quantite}) => ({nom, quantite})),
        };
      }
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          model: "faux-modele",
          status: "completed",
          output: [{type: "message", content: [{type: "output_text", text: JSON.stringify(result)}]}],
        })
      );
    });
  });
  await new Promise(r => openai.listen(0, "127.0.0.1", r));
  worker = await startWorker(undefined, {
    OPENAI_API_KEY: "cle-de-test",
    OPENAI_API_URL: `http://127.0.0.1:${openai.address().port}/v1/responses`,
  });
  const admin = client(worker.base);
  await admin.post("/register", {email: ADMIN_EMAIL, password: PASSWORD});
  alice = client(worker.base);
  bob = client(worker.base);
  await alice.post("/register", {email: "alice@test.local", password: PASSWORD});
  await bob.post("/register", {email: "bob@test.local", password: PASSWORD});
  for (const member of [alice, bob])
    assert.equal(
      (await admin.put("/admin/users/" + (await member.get("/me")).data.user.id, {is_ai: true, is_premium: true}))
        .status,
      200
    );
});
after(() => {
  worker?.stop();
  openai?.close();
});

test("Alimentation : contrôles de saisie de l'analyse", async () => {
  assert.equal((await client(worker.base).post("/meal-analysis", {items: [{name: "Pomme"}]})).status, 401);
  assert.equal((await alice.post("/meal-analysis", {items: []})).status, 400, "photo ou aliment obligatoire");
  assert.equal((await alice.post("/meal-analysis", {photo: "data:text/html;base64,PGgxPg=="})).status, 400);
  assert.equal(
    (await alice.post("/meal-analysis", {photo: "data:image/jpeg;base64," + "A".repeat(2_100_000)})).status,
    400
  );
  assert.equal(requests.length, 0, "aucun appel au service d'IA pour une demande refusée");
  const st = await alice.get("/meal-analysis");
  assert.equal(st.data.enabled, true);
  assert.equal(st.data.remaining, 50);
});

test("Alimentation : analyse d'un repas (photo et aliments)", async () => {
  const res = await alice.post("/meal-analysis", {
    photo: PHOTO,
    items: [{name: "Poulet", quantity: "150 g"}, {name: "Riz"}],
    note: "cuit à l'huile d'olive",
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const a = res.data.analysis;
  assert.equal(a.title, "Poulet riz");
  assert.equal(a.items.length, 2);
  assert.deepEqual(a.items[0], {
    name: "Blanc de poulet",
    quantity: "150 g",
    grams: 150,
    kcal: 180,
    protein_g: 34.5,
    carbs_g: 10,
    sugars_g: 1,
    fat_g: 2,
    sat_fat_g: 0.5,
    fiber_g: 1.5,
    salt_g: 0.2,
  });
  assert.equal(a.totals.kcal, 440, "totaux calculés par le serveur");
  assert.equal(a.totals.protein_g, 39.9);
  assert.equal(a.totals.fiber_g, 3);
  assert.equal(a.confidence, "bonne");
  const call = requests.at(-1);
  assert.equal(call.text.format.name, "repas");
  assert.equal(call.text.format.strict, true);
  const content = call.input[0].content;
  assert.match(content[0].text, /- Poulet : 150 g/);
  assert.match(content[0].text, /- Riz\n/);
  assert.match(content[0].text, /Précision : cuit à l'huile d'olive/);
  assert.equal(content[1].type, "input_image");
  assert.equal(content[1].image_url, PHOTO);
  assert.equal((await alice.get("/meal-analysis")).data.remaining, 49);
  assert.equal((await bob.get("/meal-analysis")).data.remaining, 50);
  assert.equal((await alice.get(`/meals?from=${today()}&to=${today()}`)).data.meals.length, 0, "rien d'enregistré");
});

test("Alimentation : une description seule préremplit les aliments", async () => {
  for (const description of ["   ", "a".repeat(1001), ["Poulet"]]) {
    assert.equal((await alice.post("/meal-analysis", {description})).status, 400);
  }
  const description = "Aujourd’hui j’ai mangé 150 g de poulet et du riz.";
  const res = await alice.post("/meal-analysis", {description});
  assert.equal(res.status, 200);
  assert.deepEqual(
    res.data.analysis.items.map(x => x.name),
    ["Blanc de poulet", "Riz basmati cuit"]
  );
  const content = requests.at(-1).input[0].content;
  assert.equal(content.length, 1, "aucune photo nécessaire");
  assert.ok(content[0].text.includes(description));
  assert.equal((await alice.get("/meal-analysis")).data.remaining, 48, "même quota que les photos");
  assert.equal((await alice.get(`/meals?from=${today()}&to=${today()}`)).data.meals.length, 0);
});

test("Alimentation : la composition précède les indicateurs calculés sur la liste corrigée", async () => {
  const count = requests.length;
  for (const body of [
    {stage: "composition", items: [{name: "Pomme"}]},
    {stage: "nutrition", description: "Une pomme"},
    {stage: "nutrition", items: [{name: "Pomme"}], photo: PHOTO},
    {stage: ["nutrition"], items: [{name: "Pomme"}]},
    {stage: "autre"},
  ]) {
    assert.equal((await alice.post("/meal-analysis", body)).status, 400);
  }
  assert.equal(requests.length, count);

  const first = await alice.post("/meal-analysis", {stage: "composition", photo: PHOTO, description: "Poulet et riz"});
  assert.equal(first.status, 200);
  assert.deepEqual(first.data, {
    composition: {
      title: "Poulet riz",
      items: [
        {name: "Blanc de poulet", quantity: "150 g"},
        {name: "Riz basmati cuit", quantity: "200 g"},
      ],
      remarks: "",
    },
  });
  const firstCall = requests.at(-1);
  assert.deepEqual(firstCall.text.format.schema.properties.aliments.items.required, ["nom", "quantite"]);
  assert.equal(firstCall.input[0].content[1].image_url, PHOTO);

  const items = [
    {name: "Poulet grillé", quantity: "150 g"},
    {name: "Riz complet", quantity: "200 g"},
  ];
  const second = await alice.post("/meal-analysis", {stage: "nutrition", items, note: "Sans sauce"});
  assert.equal(second.status, 200);
  const a = second.data.analysis;
  assert.deepEqual(
    a.items.map(({name, quantity}) => ({name, quantity})),
    items
  );
  assert.deepEqual(
    a.items.map(x => x.kcal),
    [180, 260],
    "les valeurs suivent leur ligne même si l’IA les réordonne"
  );
  assert.equal(a.totals.kcal, 440);
  const content = requests.at(-1).input[0].content;
  assert.equal(content.length, 1, "l’étape nutritionnelle reçoit du texte seul");
  assert.deepEqual(JSON.parse(content[0].text), {
    aliments: [
      {ligne: 1, nom: "Poulet grillé", quantite: "150 g"},
      {ligne: 2, nom: "Riz complet", quantite: "200 g"},
    ],
    precision: "Sans sauce",
  });

  items[1].name = "Indice répété";
  assert.equal((await alice.post("/meal-analysis", {stage: "nutrition", items})).status, 502);
  assert.equal(
    (await alice.get("/meal-analysis")).data.remaining,
    46,
    "les deux étapes réussies comptent dans le quota"
  );
  assert.equal((await alice.get(`/meals?from=${today()}&to=${today()}`)).data.meals.length, 0);
});

test("Alimentation : repas enregistrés, modifiés, supprimés", async () => {
  const day = today(),
    items = [
      {name: "Pomme", quantity: "1", grams: 150, kcal: 78, protein_g: 0.4, carbs_g: 17, fiber_g: 3.6},
      {name: "Amandes", quantity: "20 g", grams: 20, kcal: 120.4, protein_g: 4.2, fat_g: 10, kcal_bidon: 9},
    ],
    meal = {meal_date: day, meal_time: "10:30", title: "Collation", items, kcal: 99999};
  assert.equal((await alice.post("/meals", {...meal, meal_time: "25:00"})).status, 400);
  assert.equal((await alice.post("/meals", {...meal, meal_date: "2026-02-30x"})).status, 400);
  assert.equal((await alice.post("/meals", {...meal, items: [{name: ""}]})).status, 400);
  assert.equal((await alice.post("/meals", {...meal, meal_date: addDays(day, 5)})).status, 400, "pas dans le futur");
  const clientId = crypto.randomUUID();
  const created = await alice.post("/meals", {...meal, client_id: clientId});
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.id, clientId);
  assert.equal((await alice.post("/meals", {...meal, client_id: clientId})).data.id, clientId, "rejeu sans doublon");
  await alice.post("/meals", {...meal, meal_date: addDays(day, -1), meal_time: "20:00", title: "Dîner"});
  let list = (await alice.get(`/meals?from=${addDays(day, -6)}&to=${day}`)).data.meals;
  assert.equal(list.length, 2);
  const saved = list.find(x => x.id === clientId);
  assert.equal(saved.kcal, 198.4, "total recalculé à partir des aliments");
  assert.equal(saved.fiber_g, 3.6);
  assert.equal(saved.items.length, 2);
  assert.equal(saved.items[1].fat_g, 10);
  assert.equal(saved.items[1].kcal_bidon, undefined);
  assert.equal(list[0].title, "Dîner", "tri par date puis heure");
  assert.equal((await alice.get(`/meals?from=${day}&to=${addDays(day, 100)}`)).status, 400, "93 jours au plus");

  // Isolation : bob ne voit, ne modifie ni ne supprime les repas d'alice.
  assert.equal((await bob.get(`/meals?from=${addDays(day, -6)}&to=${day}`)).data.meals.length, 0);
  assert.equal((await bob.put("/meals/" + clientId, {...meal, title: "Piraté"})).status, 404);
  await bob.del("/meals/" + clientId);
  const other = await bob.post("/meals", {...meal, client_id: clientId});
  assert.equal(other.status, 200);
  assert.notEqual(other.data.id, clientId, "identifiant déjà pris par un autre compte");

  const updated = await alice.put("/meals/" + clientId, {...meal, meal_time: "11:00", items: [items[0]]});
  assert.equal(updated.status, 200);
  list = (await alice.get(`/meals?from=${day}&to=${day}`)).data.meals;
  assert.equal(list.length, 1);
  assert.equal(list[0].meal_time, "11:00");
  assert.equal(list[0].kcal, 78);
  assert.equal((await alice.del("/meals/" + clientId)).status, 200);
  assert.equal((await alice.get(`/meals?from=${day}&to=${day}`)).data.meals.length, 0);
});

test("Alimentation : dépense du jour selon le profil et les séances réalisées du compte", async () => {
  const day = "2026-01-01",
    yesterday = addDays(day, -1),
    path = "/meals?from=" + yesterday + "&to=" + day;
  assert.equal((await alice.get(path)).data.energy.status, "profile_incomplete");

  const profile = {first_name: "Alice", last_name: "Test", birth_date: "1996-01-01", body_weight_kg: 70, sex: "F"};
  assert.equal((await alice.put("/profile", {...profile, height_cm: 999})).status, 400);
  assert.equal((await alice.put("/profile", {...profile, height_cm: 170})).status, 200);
  assert.equal((await alice.get("/me")).data.user.height_cm, 170);
  assert.equal((await alice.put("/profile", profile)).data.user.height_cm, 170);
  assert.deepEqual((await alice.get(path)).data.energy, {
    status: "estimated",
    resting_kcal: 1452,
    baseline_kcal: 1742,
    training_kcal: 0,
    total_kcal: 1742,
    sessions: 0,
    assumed_intensity: 0,
    missing_duration: 0,
  });

  async function logSession(account, date, intensity) {
    const activity = (await account.get("/activities")).data.activities[0];
    const response = await account.post("/sessions", {
      program_id: "none",
      wod_id: "other",
      session_date: date,
      activity_id: activity.id,
      duration_minutes: 60,
      actual_comment: "",
      cardio_intensity: intensity,
    });
    assert.ok(response.status < 300, JSON.stringify(response.data));
  }

  await logSession(alice, day, 3);
  await logSession(alice, day, null);
  await logSession(alice, yesterday, 3);
  await logSession(bob, day, 4);
  const energy = (await alice.get(path)).data.energy;
  assert.equal(energy.sessions, 2);
  assert.equal(energy.training_kcal, 700);
  assert.equal(energy.total_kcal, 2442);
  assert.equal(energy.assumed_intensity, 1);

  assert.equal((await alice.put("/profile", {...profile, birth_date: "2010-01-01"})).status, 200);
  assert.equal((await alice.get(path)).data.energy.status, "under_18");
  assert.equal((await alice.put("/profile", {...profile, height_cm: ""})).data.user.height_cm, null);
  assert.equal((await alice.get(path)).data.energy.status, "profile_incomplete");
});
