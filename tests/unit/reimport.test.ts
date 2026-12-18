import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeReimportedLead, REIMPORT_IDENTITY_FIELDS } from "../../src/domain/leads/reimport.ts";

const existingLead = (overrides = {}) => ({
  import_key: "csv:abc",
  nom_commercial: "Clim Pro",
  raison_sociale: "Clim Pro SAS",
  siren: "123456789",
  email: "contact@climpro.fr",
  telephone: null,
  contact_first_name: "Jean",
  contact_last_name: "Dupont",
  status: "contacted",
  campaign_status: "replied",
  campaign_started_at: "2026-11-01T10:00:00Z",
  campaign_replied_at: "2026-11-03T10:00:00Z",
  campaign_error: null,
  campaign_execution_id: "exec-1",
  company_qualification_status: "qualified",
  company_qualification_score: 82,
  company_qualification_reason: "Bonne taille",
  contact_qualification_status: "qualified",
  contact_qualification_score: 70,
  contact_qualification_role: "decision",
  angle_approche: "Angle existant",
  email_prospection: "Message déjà envoyé",
  script_appel: "Script existant",
  notes: "Rappeler en janvier",
  confidence_score: 91,
  ...overrides,
});

const csvLead = (overrides = {}) => ({
  import_key: "csv:abc",
  nom_commercial: "Autre nom",
  raison_sociale: "Autre raison",
  siren: "999999999",
  email: "autre@climpro.fr",
  telephone: "0600000000",
  contact_first_name: "Paul",
  contact_last_name: "Martin",
  status: "identified",
  campaign_status: "ready",
  angle_approche: "Nouvel angle",
  email_prospection: "Nouveau message",
  company_qualification_status: "pending",
  company_qualification_score: null,
  confidence_score: null,
  ...overrides,
});

const NEVER_TOUCHED = [
  "status",
  "campaign_status",
  "campaign_started_at",
  "campaign_last_event_at",
  "campaign_replied_at",
  "campaign_error",
  "campaign_execution_id",
  "company_qualification_status",
  "company_qualification_score",
  "company_qualification_reason",
  "company_qualified_at",
  "contact_qualification_status",
  "contact_qualification_score",
  "contact_qualification_role",
  "contact_qualification_reason",
  "contact_qualified_at",
  "angle_approche",
  "email_prospection",
  "script_appel",
  "notes",
  "confidence_score",
] as const;

test("lead répondu : statut et campagne restent identiques", () => {
  const existing = existingLead();
  const patch = mergeReimportedLead(existing, csvLead());
  for (const field of ["status", "campaign_status", "campaign_replied_at", "campaign_execution_id"] as const) {
    assert.equal(field in patch, false, `${field} ne doit pas être modifié`);
  }
  assert.equal(existing.campaign_status, "replied");
  assert.equal(existing.status, "contacted");
});

test("qualification et scores conservés, même si le CSV en fournit", () => {
  const patch = mergeReimportedLead(existingLead(), csvLead({ company_qualification_score: 10, contact_qualification_score: 5 }));
  for (const field of NEVER_TOUCHED) {
    assert.equal(field in patch, false, `${field} ne doit jamais être dans le patch`);
  }
});

test("champ d'identité vide en base et présent dans le CSV : rempli", () => {
  const patch = mergeReimportedLead(existingLead({ telephone: null, ville: "" }), csvLead({ ville: "Pointe-à-Pitre" }));
  assert.equal(patch.telephone, "0600000000");
  assert.equal(patch.ville, "Pointe-à-Pitre");
});

test("email différent : l'email en base est conservé", () => {
  const patch = mergeReimportedLead(existingLead({ email: "contact@climpro.fr" }), csvLead({ email: "autre@climpro.fr" }));
  assert.equal("email" in patch, false);
});

test("valeurs existantes d'identité jamais écrasées", () => {
  const patch = mergeReimportedLead(existingLead(), csvLead());
  assert.equal("nom_commercial" in patch, false);
  assert.equal("siren" in patch, false);
  assert.equal("contact_first_name" in patch, false);
});

test("espaces seuls considérés comme vides", () => {
  const patch = mergeReimportedLead(existingLead({ telephone: "   " }), csvLead({ telephone: "0600000000" }));
  assert.equal(patch.telephone, "0600000000");
});

test("aucun champ à compléter : patch vide", () => {
  const patch = mergeReimportedLead(existingLead({ telephone: "0611111111" }), csvLead({ telephone: "0600000000", ville: "" }));
  assert.deepEqual(patch, {});
});

test("tous les champs du patch font partie de la liste d'identité", () => {
  const patch = mergeReimportedLead(
    existingLead({ telephone: null, site_web: null, ville: null, contact_linkedin: null }),
    csvLead({ telephone: "0600000000", site_web: "https://climpro.fr", ville: "Fort-de-France", contact_linkedin: "https://linkedin.com/in/x", status: "actionable" }),
  );
  for (const field of Object.keys(patch)) {
    assert.ok((REIMPORT_IDENTITY_FIELDS as readonly string[]).includes(field), `${field} hors liste d'identité`);
  }
  assert.equal(patch.site_web, "https://climpro.fr");
});
