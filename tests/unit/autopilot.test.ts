import assert from "node:assert/strict";
import { test } from "node:test";
import { autopilotStatus, parseDepartements, parseExclusion, parseOptionalDepartements } from "../../src/domain/leads/autopilot.ts";

test("départements : formats acceptés et refusés", () => {
  assert.deepEqual(parseDepartements("75, 1 2a;971 75"), ["75", "01", "2A", "971"]);
  for (const value of ["", "99", "Paris", "20", "75 abc"]) assert.equal(parseDepartements(value), null, value);
});

test("état du pilote : un n8n muet se voit", () => {
  const now = new Date("2027-01-05T10:00:00Z");
  const settings = { user_id: "u", enabled: true, naf: [], departements: [], daily_new: 10, paused_reason: null, last_inbound_check_at: "2027-01-05T09:55:00Z", last_tick_at: null, last_error: null };
  assert.equal(autopilotStatus(settings, now).tone, "on");
  assert.equal(autopilotStatus({ ...settings, enabled: false }, now).tone, "off");
  assert.match(autopilotStatus({ ...settings, last_inbound_check_at: null }, now).label, /n8n/);
  assert.match(autopilotStatus({ ...settings, paused_reason: "Gmail 401" }, now).label, /Gmail 401/);
});

test("réglages : appel d'abord facultatif, exclusion saisie avec SIREN et téléphone valides", () => {
  assert.deepEqual(parseOptionalDepartements("  "), []);
  assert.deepEqual(parseOptionalDepartements("971, 972"), ["971", "972"]);
  assert.equal(parseOptionalDepartements("99"), null);
  const empty = { label: "", siren: "", telephone: "", reason: "" };
  assert.equal(parseExclusion(empty), null);
  assert.equal(parseExclusion({ ...empty, label: "Societe Exemple", siren: "12345" }), null);
  assert.equal(parseExclusion({ ...empty, label: "Societe Exemple", telephone: "06 12" }), null);
  assert.deepEqual(parseExclusion({ label: " Societe  Exemple ", siren: "123 456 789", telephone: "", reason: "" }), { label: "Societe Exemple", siren: "123456789", telephone: null, reason: null });
});

test("exclusion : un libellé sans lettre ni chiffre est refusé", () => {
  const empty = { label: "", siren: "", telephone: "", reason: "" };
  for (const label of ["??", "&", " - . "]) assert.equal(parseExclusion({ ...empty, label }), null, label);
  assert.ok(parseExclusion({ ...empty, label: "Cœur Froid" }));
});
