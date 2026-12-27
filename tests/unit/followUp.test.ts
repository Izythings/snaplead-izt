import assert from "node:assert/strict";
import { test } from "node:test";
import { addWorkDays, buildAgenda, daysBetween, formatDueDay, statusAfter } from "../../src/domain/leads/followUp.ts";

const TODAY = "2026-12-28"; // lundi
const lead = (id: string, overrides = {}) => ({
  id, status: "contacted", campaign_status: "not_started", next_action_at: null, email: null, email_status: "unchecked", telephone: null,
  company_qualification_score: null, source_external_id: null, siren: null, raison_sociale: null, nom_commercial: null,
  created_at: "2026-12-01T10:00:00Z", ...overrides,
}) as Parameters<typeof buildAgenda>[0][number];
const ids = (leads: Array<{ id: string }>) => leads.map((item) => item.id);

test("les relances du week-end passent au lundi", () => {
  assert.equal(addWorkDays("2026-12-31", 2), "2027-01-04"); // samedi
  assert.equal(addWorkDays("2026-12-31", 3), "2027-01-04"); // dimanche
  assert.equal(addWorkDays("2026-12-28", 2), "2026-12-30");
});

test("compte des jours civils, y compris au changement d'heure", () => {
  assert.equal(daysBetween("2026-03-28", "2026-03-30"), 2);
  assert.equal(formatDueDay("2026-12-29", TODAY), "Demain");
  assert.equal(formatDueDay("2026-12-25", TODAY), "Il y a 3 jours");
});

test("un appel sans réponse ne fait pas reculer un lead intéressé", () => {
  assert.equal(statusAfter("interested", "no_answer"), null);
  assert.equal(statusAfter("actionable", "no_answer"), "contacted");
  assert.equal(statusAfter("interested", "not_interested"), "lost");
  assert.equal(statusAfter("actionable", null), null);
});

test("range chaque lead ouvert dans un seul groupe", () => {
  const agenda = buildAgenda([
    lead("retard", { next_action_at: "2026-12-24" }),
    lead("vieux", { next_action_at: "2026-12-01" }),
    lead("jour", { next_action_at: TODAY }),
    lead("bientot", { next_action_at: "2027-01-04" }),
    lead("loin", { next_action_at: "2027-02-01" }),
    lead("reponse", { campaign_status: "replied" }),
    lead("oubli", { status: "interested" }),
    lead("sequence", { status: "actionable", campaign_status: "sent", email: "a@b.fr" }),
    lead("perdu", { status: "lost", next_action_at: TODAY }),
  ], TODAY);
  assert.deepEqual(ids(agenda.overdue), ["vieux", "retard"]);
  assert.deepEqual(ids(agenda.today), ["jour"]);
  assert.deepEqual(ids(agenda.upcoming), ["bientot"]);
  assert.deepEqual(ids(agenda.replied), ["reponse"]);
  assert.deepEqual(ids(agenda.unplanned), ["oubli"]);
  assert.deepEqual(agenda.toStart, []);
});

test("à démarrer : joignable, un par entreprise, jamais une entreprise déjà engagée", () => {
  const agenda = buildAgenda([
    lead("a1", { status: "actionable", telephone: "01", source_external_id: "a", company_qualification_score: 0.5 }),
    lead("a2", { status: "actionable", telephone: "01", source_external_id: "a", company_qualification_score: 0.9 }),
    lead("b1", { status: "identified" }),
    lead("c1", { status: "actionable", email: "x@y.fr", email_status: "no_mx" }),
    lead("d1", { status: "actionable", email: "x@d.fr", source_external_id: "d" }),
    lead("d2", { status: "contacted", source_external_id: "d", next_action_at: "2027-03-01" }),
  ], TODAY);
  assert.deepEqual(ids(agenda.toStart), ["a2"]);
});
