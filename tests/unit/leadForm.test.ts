import assert from "node:assert/strict";
import { test } from "node:test";
import { editLeadPayload, newLeadPayload, toFormValues } from "../../src/domain/leads/leadForm.ts";

test("un lead saisi à la main avec email est prêt, sans email ni téléphone il reste nouveau", () => {
  const withEmail = newLeadPayload({ ...toFormValues(), nom_commercial: " Froid Sud ", email: "a@b.fr" });
  assert.equal(withEmail.nom_commercial, "Froid Sud");
  assert.equal(withEmail.status, "actionable");
  assert.equal(withEmail.campaign_status, "ready");
  assert.equal(withEmail.email_source, "manual");
  assert.equal(withEmail.telephone, null);
  assert.equal(newLeadPayload({ ...toFormValues(), nom_commercial: "X" }).status, "identified");
});

test("l'édition n'envoie que les changements", () => {
  const lead = { nom_commercial: "X", telephone: "01", email: "a@b.fr", campaign_status: "sent" as const };
  assert.deepEqual(editLeadPayload(lead, toFormValues(lead)), {});
  assert.deepEqual(editLeadPayload(lead, { ...toFormValues(lead), telephone: "02" }), { telephone: "02" });
});

test("changer l'email le remet à vérifier sans toucher une campagne en cours", () => {
  const lead = { email: "a@b.fr", campaign_status: "sent" as const };
  const changes = editLeadPayload(lead, { ...toFormValues(lead), email: "c@b.fr" });
  assert.equal(changes.email_status, "unchecked");
  assert.equal(changes.campaign_status, undefined);
  assert.equal(editLeadPayload({ campaign_status: "not_started" }, { ...toFormValues(), email: "c@b.fr" }).campaign_status, "ready");
});
