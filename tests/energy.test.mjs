import test from "node:test";
import assert from "node:assert/strict";
import {midnight, localDay, importHealth} from "../src/health-import.js";
test("Santé : jours parisiens et isolation", async () => {
  assert.equal(midnight("2026-10-26") - midnight("2026-10-25"), 25 * 3600000);
  assert.equal(localDay(midnight("2026-03-29")), "2026-03-29");
  await importHealth({HEALTH_DB: {}});
});
