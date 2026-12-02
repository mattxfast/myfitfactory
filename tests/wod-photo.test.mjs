import {test, before, after} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {startWorker, client, ADMIN_EMAIL, today, addDays} from "./helpers.mjs";

const PATH = "/wod-photo-analysis";
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U";
const DRAFT = {
  name: "WOD du mercredi",
  blocks: {
    warmup: "5 min rameur",
    technique: "",
    strength: "5 × 5 Back Squat",
    metcon: "AMRAP 12 min\n8 burpees",
    finisher: "",
  },
};
let worker,
  openai,
  alice,
  reply = DRAFT;
const requests = [];

before(async () => {
  openai = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        model: "faux-modele",
        output: [{type: "message", content: [{type: "output_text", text: JSON.stringify(reply)}]}],
        usage: {input_tokens: 300, output_tokens: 100},
      })
    );
  });
  await new Promise(resolve => openai.listen(0, "127.0.0.1", resolve));
  worker = await startWorker(undefined, {
    OPENAI_API_KEY: "cle-de-test",
    OPENAI_API_URL: "http://127.0.0.1:" + openai.address().port,
  });
  await client(worker.base).post("/register", {email: ADMIN_EMAIL, password: "MotDePasse-Test-123"});
  alice = client(worker.base);
  await alice.post("/register", {email: "alice-photo@test.local", password: "MotDePasse-Test-123"});
});

after(() => {
  worker?.stop();
  openai?.close();
});

test("photo de WOD : session requise et validation avant transmission", async () => {
  assert.equal((await client(worker.base).post(PATH, {photo: PHOTO})).status, 401);
  for (const photo of [null, 123, "data:text/html;base64,PGgxPg==", "data:image/jpeg;base64," + "A".repeat(2_000_000)])
    assert.equal((await alice.post(PATH, {photo})).status, 400);
  assert.equal(requests.length, 0);
});

test("photo de WOD : brouillon prérempli puis enregistrement explicite du contenu corrigé", async () => {
  const date = today();
  const program = await alice.post("/programs", {name: "Programme photo", start: date, end: addDays(date, 7)});
  assert.equal(program.status, 200);
  const programId = program.data.id;

  const response = await alice.post(PATH, {photo: PHOTO});
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.deepEqual(response.data, DRAFT);
  assert.equal(requests[0].store, false);
  assert.deepEqual(requests[0].input[0].content, [{type: "input_image", image_url: PHOTO, detail: "high"}]);
  assert.equal((await alice.get("/program-data")).data.wods[programId]?.length || 0, 0);

  const activityId = (await alice.get("/activities")).data.activities[0].id;
  const planned_comment =
    "Échauffement\n5 min rameur\n\nForce - renfo - muscu\n5 × 5 Back Squat\n\nMetcon\nAMRAP 12 min\n10 burpees";
  const saved = await alice.post("/programs/" + programId + "/wods", {
    name: response.data.name,
    planned_comment,
    activity_id: activityId,
    duration_minutes: 60,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal((await alice.get("/program-data")).data.wods[programId][0].planned_comment, planned_comment);
});

test("photo de WOD : réponses illisibles, trop longues ou mal structurées", async () => {
  const empty = {warmup: "", technique: "", strength: "", metcon: "", finisher: ""};
  reply = {name: "", blocks: {...empty, metcon: "[illisible]"}};
  assert.equal((await alice.post(PATH, {photo: PHOTO})).status, 422);
  reply = {name: "", blocks: {...empty, metcon: "A".repeat(2001)}};
  assert.equal((await alice.post(PATH, {photo: PHOTO})).status, 422);
  reply = {name: "", blocks: {metcon: "12 burpees"}};
  assert.equal((await alice.post(PATH, {photo: PHOTO})).status, 502);
});
