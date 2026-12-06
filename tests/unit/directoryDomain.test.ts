import assert from "node:assert/strict";
import { test } from "node:test";
import { DIRECTORY_DEPARTEMENT_SHORTCUTS, DIRECTORY_NAF_PRESETS, splitCodes, validateDirectoryForm } from "../../src/domain/leads/directoryImport.ts";

const form = (overrides = {}) => ({ naf: ["43.22A"], departements: ["971"], maxAgeMonths: "", activeOnly: true, maxResults: "500", ...overrides });

test("préréglages du ticket", () => {
  assert.deepEqual(DIRECTORY_NAF_PRESETS.map((p) => p.code), ["43.22A", "43.22B", "43.21A"]);
  const idf = DIRECTORY_DEPARTEMENT_SHORTCUTS.find((s) => s.label === "Île-de-France");
  assert.deepEqual(idf?.departements, ["75", "77", "78", "91", "92", "93", "94", "95"]);
});

test("splitCodes", () => {
  assert.deepEqual(splitCodes("43.29A, 4322b ;  13"), ["43.29A", "4322b", "13"]);
  assert.deepEqual(splitCodes("  "), []);
});

test("validation du formulaire", () => {
  const ok = validateDirectoryForm(form({ naf: ["4322a", "43.22A"], maxAgeMonths: "6" }));
  assert.ok(ok.ok);
  assert.deepEqual(ok.request, { naf: ["43.22A"], departements: ["971"], maxAgeMonths: 6, activeOnly: true, maxResults: 500 });
  assert.equal(validateDirectoryForm(form({ maxResults: "" })).ok, true);
  assert.equal(validateDirectoryForm(form({ naf: [] })).ok, false);
  assert.equal(validateDirectoryForm(form({ departements: [] })).ok, false);
  assert.equal(validateDirectoryForm(form({ naf: ["zz"] })).ok, false);
  assert.equal(validateDirectoryForm(form({ maxResults: "5000" })).ok, false);
  assert.equal(validateDirectoryForm(form({ maxAgeMonths: "1.5" })).ok, false);
});
