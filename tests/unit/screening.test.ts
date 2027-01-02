import assert from "node:assert/strict";
import { test } from "node:test";
import {
  departementOf, hasSearchCriteria, lookupCompany, callFirstRelease, matchExclusion, runWithCriteria, screenCallFirst, screenProspect, screenTrade, sequenceStopReason, unansweredCalls,
  type CompanyLookupDeps, type ScreenContext,
} from "../../supabase/functions/_shared/screening.ts";

const NAF = ["43.22B", "43.22A", "43.21A"];
const exclusion = (label: string, extra: Record<string, string> = {}) => ({ label, ...extra });
const context = (overrides: Partial<ScreenContext> = {}): ScreenContext => ({ exclusions: [], allowedNaf: NAF, callFirstDepartements: [], unanswered: 0, ...overrides });

test("exclusion : nom avec accents et majuscules", () => {
  assert.ok(matchExclusion({ nom_commercial: "SOCIETE EXEMPLE" }, [exclusion("Société Exemple")]));
  assert.ok(matchExclusion({ raison_sociale: "Société Éxemple SARL" }, [exclusion("societe exemple")]));
  assert.ok(matchExclusion({ nom_commercial: "L'Atelier d'Éléonore" }, [exclusion("atelier d eleonore")]));
});

test("exclusion : nom contenu dans un nom plus long", () => {
  const lead = { nom_commercial: "Groupe Société Exemple Services Antilles" };
  assert.ok(matchExclusion(lead, [exclusion("Societe Exemple")]));
  assert.ok(matchExclusion({ raison_sociale: "GROUPE SOCIETE EXEMPLE SERVICES" }, [exclusion("Societe Exemple Services")]));
  assert.equal(matchExclusion(lead, [exclusion("Exemple Societe")]), null, "les mots restent dans l'ordre");
});

test("exclusion : un mot partiel n'est pas une correspondance", () => {
  assert.equal(matchExclusion({ nom_commercial: "Exemplaire Froid" }, [exclusion("Exemple")]), null);
  assert.equal(matchExclusion({ nom_commercial: "Alpinisme Services" }, [exclusion("Alpin")]), null);
  assert.equal(matchExclusion({ nom_commercial: "Sociétés Exemples" }, [exclusion("Societe Exemple")]), null);
  assert.equal(matchExclusion({ nom_commercial: "Quelconque" }, [exclusion("   ")]), null);
});

test("exclusion : SIREN ou téléphone identique, quel que soit le nom", () => {
  assert.ok(matchExclusion({ nom_commercial: "Autre nom", siren: "123 456 789" }, [exclusion("Societe Exemple", { siren: "123456789" })]));
  assert.ok(matchExclusion({ telephone: "06 12 34 56 78" }, [exclusion("Societe Exemple", { telephone: "+33 6 12 34 56 78" })]));
  assert.equal(matchExclusion({ telephone: "06 12 34 56 79", siren: "987654321" }, [exclusion("Societe Exemple", { siren: "123456789", telephone: "0612345678" })]), null);
});

test("exclusion ajoutée entre deux relances : la seconde est arrêtée", () => {
  const lead = { nom_commercial: "Societe Exemple Froid", siren: "123456789" };
  const avant: Array<{ label: string }> = [];
  assert.equal(sequenceStopReason(lead, avant), null, "la première relance part");
  const apres = [...avant, exclusion("Societe Exemple")];
  assert.equal(sequenceStopReason(lead, apres), "entreprise exclue", "la seconde est stoppée");
  assert.equal(screenProspect(lead, context({ exclusions: apres })).action, "skip");
});

test("métier : NAF hors réglages avec le mot maintenance, refusé", () => {
  const lead = { code_naf: "33.12Z", libelle_naf: "Réparation de machines", activite: "Maintenance industrielle, installation et travaux" };
  assert.equal(screenTrade(lead, NAF), "off_target");
  assert.equal(screenProspect(lead, context()).action, "skip");
});

test("métier : NAF des réglages accepté, avec ou sans point", () => {
  assert.equal(screenTrade({ code_naf: "43.22B" }, NAF), "ok");
  assert.equal(screenTrade({ code_naf: "4322A" }, NAF), "ok");
  assert.equal(screenTrade({ code_naf: "43.22B" }, ["43.21A"]), "off_target");
});

test("métier : NAF absent, il faut un métier cible explicite", () => {
  for (const activite of ["Maintenance", "Installation", "Travaux", "Maintenance, installation et travaux"]) {
    assert.equal(screenTrade({ activite }, NAF), "off_target", activite);
  }
  for (const activite of ["Climatisation", "Froid commercial", "Plomberie", "Chauffage", "Électricité générale", "Maintenance de clim"]) {
    assert.equal(screenTrade({ activite }, NAF), "ok", activite);
  }
  assert.equal(screenTrade({}, NAF), "off_target");
});

test("appel d'abord : pas de mail dans le département, sauf deux appels sans réponse ou sans téléphone", () => {
  const lead = { departement: "971", telephone: "05 90 12 34 56" };
  assert.equal(screenCallFirst(lead, ["971"], 0), "call");
  assert.equal(screenCallFirst(lead, ["971"], 1), "call");
  assert.equal(screenCallFirst(lead, ["971"], 2), "mail");
  assert.equal(screenCallFirst({ departement: "971" }, ["971"], 0), "mail", "aucun téléphone trouvé");
  assert.equal(screenCallFirst({ departement: "75", telephone: "01 23 45 67 89" }, ["971"], 0), "mail");
  assert.equal(screenCallFirst(lead, [], 0), "mail", "réglage vide par défaut");
  assert.equal(departementOf({ adresse_siege: "12 rue Exemple, 97122 Baie-Mahault" }), "971");
  assert.equal(screenProspect({ ...lead, code_naf: "43.22B" }, context({ callFirstDepartements: ["971"] })).action, "call");
  assert.equal(screenProspect({ ...lead, code_naf: "43.22B" }, context({ callFirstDepartements: ["971"], unanswered: 2 })).action, "send");
  assert.equal(unansweredCalls([
    { kind: "call", outcome: "no_answer" }, { kind: "call", outcome: "no_answer" },
    { kind: "call", outcome: "callback" }, { kind: "email", outcome: "no_answer" }, { kind: "note", outcome: null },
  ]), 2);
});

const spyDeps = () => {
  const calls: string[] = [];
  const deps: CompanyLookupDeps = {
    searchSirene: async () => { calls.push("sirene"); return { siren: "111222333" }; },
    findCachedLead: async () => { calls.push("cache"); return null; },
    searchPappers: async () => { calls.push("pappers"); return { resultats: [{ siren: "111222333" }] }; },
    getPappersCompany: async (siren) => { calls.push(`fiche:${siren}`); return { siren }; },
  };
  return { calls, deps };
};

test("photo sans nom lisible : aucune recherche, Pappers n'est jamais appelé", async () => {
  for (const nom_commercial of [null, undefined, "", "   ", "?"]) {
    const { calls, deps } = spyDeps();
    const result = await lookupCompany({ nom_commercial, ville: "Lyon" }, deps);
    assert.deepEqual(calls, [], String(nom_commercial));
    assert.equal(result.named, false);
    assert.equal(result.pappers, null);
  }
  const { calls, deps } = spyDeps();
  await lookupCompany({ nom_commercial: "Société Exemple", ville: "Lyon" }, deps);
  assert.deepEqual(calls, ["sirene", "cache", "pappers", "fiche:111222333"]);
});

test("searchPappers refuse une recherche sans critère, sans réseau", async () => {
  assert.equal(hasSearchCriteria({ q: null, code_postal: null }), false);
  assert.equal(hasSearchCriteria({ q: "  ", api_token: "x" }), false);
  assert.equal(hasSearchCriteria({ q: "Societe Exemple" }), true);
  let networkCalls = 0;
  const run = async () => { networkCalls += 1; return { resultats: [{ siren: "111222333" }] }; };
  assert.equal(await runWithCriteria({ q: null, code_postal: null }, run), null);
  assert.equal(networkCalls, 0);
  assert.ok(await runWithCriteria({ q: "Societe Exemple" }, run));
  assert.equal(networkCalls, 1);
});

test("nom trouvé mais NAF hors cible alors que la photo montre un métier cible : à vérifier, pas de mail", () => {
  const found = { is_from_photo: true, nom_commercial: "Societe Exemple", activite: "Climatisation, dépannage", code_naf: "47.11F" };
  assert.equal(screenTrade(found, NAF), "review");
  assert.deepEqual(screenProspect(found, context()), { action: "review", reason: "NAF différent du métier vu sur la photo" });
  // Photo sans métier cible, ou lead importé : simplement hors cible.
  assert.equal(screenTrade({ ...found, activite: "Boulangerie" }, NAF), "off_target");
  assert.equal(screenTrade({ ...found, is_from_photo: false }, NAF), "off_target");
});

test("fiche confirmée à la main : le mail peut partir malgré le NAF, mais pas malgré une exclusion", () => {
  const found = { is_from_photo: true, nom_commercial: "Societe Exemple", activite: "Climatisation", code_naf: "47.11F", autopilot_confirmed: true };
  assert.equal(screenTrade(found, NAF), "ok");
  assert.equal(screenProspect(found, context()).action, "send");
  assert.equal(screenProspect(found, context({ exclusions: [exclusion("Societe Exemple")] })).action, "skip");
});

test("exclusion : œ et æ se replient comme oe et ae", () => {
  assert.ok(matchExclusion({ nom_commercial: "Cœur de Froid" }, [exclusion("coeur de froid")]));
  assert.ok(matchExclusion({ nom_commercial: "Coeur de Froid" }, [exclusion("Cœur de Froid")]));
});

test("libération appel d'abord : le « Rappeler » automatique se lève, une action de Pablo reste", () => {
  assert.equal(callFirstRelease({ next_action_at: null, next_action: null }), "release");
  assert.equal(callFirstRelease({ next_action_at: "2027-01-05", next_action: "Rappeler" }), "release");
  assert.equal(callFirstRelease({ next_action_at: "2027-01-07", next_action: "Rappeler jeudi" }), "keep");
  assert.equal(callFirstRelease({ next_action_at: "2027-01-07", next_action: "Démo" }), "keep");
});
