import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {WOD_RESULT_TYPES} from "../public/js/session-result-data.js";

const source = readFileSync(new URL("../public/js/wod-structure.js", import.meta.url), "utf8");
const {wodParts, wodText} = runInNewContext(`${source}\n({wodParts, wodText})`);
const shape = parts => JSON.parse(JSON.stringify(parts));
const order = ["warmup", "technique", "strength", "metcon", "finisher"];

test("WOD : usage des mêmes rubriques pour les blocs IA, les blocs manuels et le texte historique", () => {
  const generated = [
    {type: "metcon", text: "EMOM 12 min"},
    {type: "technique", text: "6 × 3 Squat Clean"},
    {type: "technique", text: "6 × 2 Split Jerk"},
    {type: "echauffement", text: "Mobilité"},
    {type: "notes", label: "Note du coach", text: "Rester à l’aise."},
  ];
  const parts = shape(wodParts(generated));
  assert.deepEqual(
    parts.slice(0, 5).map(part => part.type),
    order
  );
  assert.equal(parts[1].text, "6 × 3 Squat Clean\n\n6 × 2 Split Jerk");
  assert.equal(parts[2].text, "");
  assert.deepEqual(parts[5], {label: "Note du coach", text: "Rester à l’aise."});
  assert.deepEqual(shape(wodParts(null, wodText(parts))), parts);
  assert.deepEqual(
    shape(wodParts(JSON.stringify({warmup: "Mobilité", metcon: "EMOM 12 min"})))
      .slice(0, 5)
      .map(part => part.type),
    order
  );
  assert.equal(wodParts(null, "21-15-9 Thrusters")[3].text, "21-15-9 Thrusters");
});

test("WOD : anciens titres IA et consignes de programme conservés lors d’une édition", () => {
  const parts = shape(
    wodParts(
      null,
      "Rester à RPE 7\n\n🔥 ÉCHAUFFEMENT — 10 min\nMobilité\n\n🏋️ FORCE — 5x5 · 20 min\nBack Squat\n\n⚡ METCON\nEMOM\n\n💬 Note du coach : Adapter la charge"
    )
  );
  assert.deepEqual(
    parts.slice(0, 5).map(part => part.type),
    order
  );
  assert.equal(parts[0].text, "10 min\nMobilité");
  assert.equal(parts[2].text, "5x5 · 20 min\nBack Squat");
  assert.deepEqual(parts.slice(5), [
    {label: "Consignes", text: "Rester à RPE 7"},
    {label: "Note du coach", text: "Adapter la charge"},
  ]);
  assert.deepEqual(shape(wodParts(null, wodText(parts))), parts);
});
