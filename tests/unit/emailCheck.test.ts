import assert from "node:assert/strict";
import { test } from "node:test";
import { countEmailCheck, emailCheckSummary, emptyEmailCheckReport, planEmailCheck } from "../../src/domain/leads/emailCheck.ts";

const lead = (id: string, overrides = {}) => ({
  id,
  email: null,
  email_source: null,
  site_web: null,
  website_url: null,
  source_external_id: null,
  siren: null,
  raison_sociale: null,
  nom_commercial: null,
  ...overrides,
});
const ids = (leads: Array<{ id: string }>) => leads.map((item) => item.id);

test("sépare emails à vérifier, sites à explorer et lignes sans rien", () => {
  const plan = planEmailCheck([
    lead("a", { email: "contact@a.fr" }),
    lead("b", { site_web: "b.fr" }),
    lead("c", { website_url: "https://c.fr" }),
    lead("d"),
  ]);
  assert.deepEqual(ids(plan.verify), ["a"]);
  assert.deepEqual(ids(plan.search), ["b", "c"]);
  assert.equal(plan.skipped, 1);
});

test("une seule recherche par entreprise", () => {
  const plan = planEmailCheck([
    lead("a", { site_web: "x.fr", source_external_id: "x" }),
    lead("b", { site_web: "x.fr", source_external_id: "x" }),
  ]);
  assert.deepEqual(ids(plan.search), ["a"]);
  assert.equal(plan.skipped, 1);
});

test("pas de nouvelle recherche si l'entreprise a déjà un email trouvé sur son site", () => {
  const found = lead("a", { email: "contact@x.fr", email_source: "website", siren: "1" });
  const other = lead("b", { site_web: "x.fr", siren: "1" });
  const plan = planEmailCheck([other], [found, other]);
  assert.deepEqual(plan.search, []);
  assert.equal(plan.skipped, 1);
});

test("compte les résultats et résume sans les lignes à zéro", () => {
  let report = emptyEmailCheckReport();
  report = countEmailCheck(report, "valid", false);
  report = countEmailCheck(report, "valid", true);
  report = countEmailCheck(report, "no_mx", false);
  report = countEmailCheck(report, "not_found", true);
  assert.deepEqual(report, { valid: 2, invalid: 1, unchecked: 0, found: 1, notFound: 1, failed: 0 });
  assert.equal(emailCheckSummary(report), "1 trouvé(s) · 2 valide(s) · 1 invalide(s) · 1 sans email sur le site");
});
