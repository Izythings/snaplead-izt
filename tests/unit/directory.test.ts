import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildSearchParams,
  cutoffDate,
  DIRECTORY_MIN_INTERVAL_MS,
  mapCompanyToLeadRows,
  normalizeDepartement,
  normalizeNaf,
  parseDirectoryRequest,
  runDirectoryImport,
  type DirectoryDeps,
  type DirectoryRequest,
  type LeadRow,
} from "../../supabase/functions/_shared/directory.ts";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/recherche-entreprises-971.json", import.meta.url), "utf8"));
const NOW = new Date("2026-12-06T10:00:00Z");

const request = (overrides: Partial<DirectoryRequest> = {}): DirectoryRequest => ({
  naf: ["43.22A", "43.22B", "43.21A"],
  departements: ["971"],
  maxAgeMonths: null,
  activeOnly: true,
  maxResults: 500,
  ...overrides,
});

test("normalisation NAF et départements", () => {
  assert.equal(normalizeNaf("4322b"), "43.22B");
  assert.equal(normalizeNaf(" 43.21A "), "43.21A");
  assert.equal(normalizeNaf("43.2"), null);
  assert.equal(normalizeDepartement("971"), "971");
  assert.equal(normalizeDepartement("75"), "75");
  assert.equal(normalizeDepartement("2a"), "2A");
  assert.equal(normalizeDepartement("9"), "09");
  assert.equal(normalizeDepartement("abc"), null);
});

test("parseDirectoryRequest : défauts et rejets", () => {
  const parsed = parseDirectoryRequest({ naf: ["4322A", "43.22A"], departements: ["971", "75"] });
  assert.deepEqual(parsed, { naf: ["43.22A"], departements: ["971", "75"], maxAgeMonths: null, activeOnly: true, maxResults: 500 });
  assert.equal(parseDirectoryRequest({ naf: ["43.22A"], departements: ["75"], active_only: false }).activeOnly, false);
  assert.throws(() => parseDirectoryRequest({ naf: [], departements: ["75"] }), /NAF/);
  assert.throws(() => parseDirectoryRequest({ naf: ["xx"], departements: ["75"] }), /invalide/);
  assert.throws(() => parseDirectoryRequest({ naf: ["43.22A"], departements: ["75"], max_results: 99999 }), /Plafond/);
  assert.throws(() => parseDirectoryRequest({ naf: ["43.22A"], departements: ["75"], max_age_months: 0 }), /Ancienneté/);
});

test("buildSearchParams : noms de paramètres de l'API officielle", () => {
  const params = buildSearchParams(request({ departements: ["971", "972"] }), 3);
  assert.equal(params.get("activite_principale"), "43.22A,43.22B,43.21A");
  assert.equal(params.get("departement"), "971,972");
  assert.equal(params.get("etat_administratif"), "A");
  assert.equal(params.get("page"), "3");
  assert.equal(params.get("per_page"), "25");
  assert.equal(buildSearchParams(request({ activeOnly: false }), 1).has("etat_administratif"), false);
});

test("cutoffDate retire N mois", () => {
  assert.equal(cutoffDate(NOW, 12), "2025-12-06");
  assert.equal(cutoffDate(NOW, 1), "2026-11-06");
});

test("mapping : dirigeants personnes physiques en contacts sans email, qualification non renseignée", () => {
  const outcome = mapCompanyToLeadRows(fixture.results[0], request(), NOW);
  assert.ok(outcome.ok);
  // Le doublon DUPONT Jean est dédoublonné, la personne morale est ignorée.
  assert.equal(outcome.rows.length, 1);
  const [row] = outcome.rows;
  assert.equal(row.siren, "812345678");
  assert.equal(row.siret, "81234567800017");
  assert.match(row.import_key, /^directory:812345678:/);
  assert.equal(row.source_external_id, "directory:812345678");
  assert.equal(row.source_matching, "directory_import");
  assert.equal(row.is_from_photo, false);
  assert.equal(row.nom_commercial, "CFS CLIM");
  assert.equal(row.raison_sociale, "CARAIBES FROID SERVICES");
  assert.equal(row.code_naf, "43.22B");
  assert.equal(row.libelle_naf, "Travaux d'installation d'équipements thermiques et de climatisation");
  assert.equal(row.effectif, "6 à 9 salariés");
  assert.equal(row.tranche_effectif_code, "03");
  assert.equal(row.date_creation, "2016-03-14");
  assert.equal(row.adresse_siege, "ZI JARRY 97122 BAIE-MAHAULT");
  assert.equal(row.ville, "BAIE-MAHAULT");
  assert.equal(row.departement, "971");
  assert.equal(row.contact_first_name, "Jean");
  assert.equal(row.contact_last_name, "Dupont");
  assert.equal(row.contact_job_title, "Gérant");
  assert.equal(row.dirigeant, "Jean Dupont");
  assert.equal(row.confidence_score, null);
  // Jamais de champ de qualification/campagne/email : les défauts de la base s'appliquent.
  for (const key of Object.keys(row)) {
    assert.doesNotMatch(key, /qualif|campaign|^email$|^telephone$/);
  }
});

test("mapping : entreprise sans dirigeant = une ligne clé stable basée sur le SIREN", () => {
  const first = mapCompanyToLeadRows(fixture.results[1], request(), NOW);
  const second = mapCompanyToLeadRows(fixture.results[1], request(), NOW);
  assert.ok(first.ok && second.ok);
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].import_key, "directory:823456789");
  assert.deepEqual(first, second);
  assert.equal(first.rows[0].effectif, "Unité non employeuse");
  assert.equal(first.rows[0].contact_last_name, undefined);
});

test("mapping : filtres d'ignorance", () => {
  const reason = (index: number, req = request()) => {
    const outcome = mapCompanyToLeadRows(fixture.results[index], req, NOW);
    return outcome.ok ? null : outcome.reason;
  };
  assert.match(reason(3)!, /Opposition/);
  assert.match(reason(4)!, /hors des départements/);
  assert.match(reason(5)!, /fermé/);
  assert.equal(reason(5, request({ activeOnly: false })), null, "fermée mais acceptée si activeOnly=false");
  assert.match(reason(7)!, /SIREN/);
  // Ancienneté : 2005 est trop ancien pour 12 mois, 2025-11-02 aussi (cutoff 2025-12-06), 2025-12-01 aussi.
  assert.match(reason(2, request({ maxAgeMonths: 12 }))!, /avant la date limite/);
  assert.match(reason(1, request({ maxAgeMonths: 12 }))!, /avant la date limite/);
  assert.equal(reason(1, request({ maxAgeMonths: 24 })), null);
});

const makeDeps = (pages: any[], existing: string[] = []) => {
  const calls = { fetch: 0, sleeps: [] as number[], inserted: [] as LeadRow[], lookups: [] as string[][] };
  const store = new Set(existing);
  const deps: DirectoryDeps = {
    fetchPage: async (page) => {
      calls.fetch += 1;
      const data = pages[page - 1];
      return { results: data.results, totalResults: data.total_results, totalPages: data.total_pages };
    },
    findExistingSirens: async (sirens) => {
      calls.lookups.push(sirens);
      return new Set(sirens.filter((siren) => store.has(siren)));
    },
    insertRows: async (rows) => {
      calls.inserted.push(...rows);
      return rows.map((row) => row.import_key);
    },
    sleep: async (ms) => { calls.sleeps.push(ms); },
    now: () => NOW,
  };
  return { deps, calls };
};

test("import : compte rendu trouvés / créés / déjà présents / ignorés", async () => {
  const { deps, calls } = makeDeps([fixture], ["834567890"]);
  const report = await runDirectoryImport(request(), deps);
  // 8 entrées dont 1 doublon de SIREN dans la réponse => 7 trouvées.
  assert.equal(report.found, 7);
  assert.equal(report.created, 2); // 812345678 (dirigeant) + 823456789
  assert.equal(report.alreadyPresent, 1); // 834567890
  assert.equal(report.ignored, 4); // opposition, hors dept, fermée, siren invalide
  assert.equal(report.found, report.created + report.alreadyPresent + report.ignored);
  assert.equal(report.totalAvailable, 8);
  assert.equal(report.truncated, false);
  assert.deepEqual(new Set(calls.inserted.map((row) => row.siren)), new Set(["812345678", "823456789"]));
  assert.ok(!calls.lookups.flat().includes("845678901"), "une entreprise ignorée n'est pas recherchée en base");
});

test("import : idempotent, relancer ne recrée rien", async () => {
  const first = makeDeps([fixture]);
  await runDirectoryImport(request(), first.deps);
  const existing = first.calls.inserted.map((row) => row.siren);
  const second = makeDeps([fixture], existing);
  const report = await runDirectoryImport(request(), second.deps);
  assert.equal(report.created, 0);
  assert.equal(second.calls.inserted.length, 0);
  assert.equal(report.alreadyPresent, 3);
});

test("import : insertion concurrente devancée = déjà présente", async () => {
  const { deps } = makeDeps([fixture]);
  deps.insertRows = async () => []; // ON CONFLICT DO NOTHING : rien d'inséré
  const report = await runDirectoryImport(request(), deps);
  assert.equal(report.created, 0);
  assert.equal(report.alreadyPresent, 3);
});

test("import : plafond sur les nouveaux leads, pagination bornée et débit respecté", async () => {
  const mk = (n: number) => ({
    siren: String(900000000 + n),
    nom_complet: `ENTREPRISE ${n}`,
    siege: { departement: "971", etat_administratif: "A", libelle_commune: "BAIE-MAHAULT", adresse: "X" },
    activite_principale: "43.22A",
    etat_administratif: "A",
  });
  const pages = [0, 1, 2, 3].map((p) => ({ results: Array.from({ length: 25 }, (_, i) => mk(p * 25 + i)), total_results: 100, total_pages: 4 }));
  const { deps, calls } = makeDeps(pages);
  const report = await runDirectoryImport(request({ maxResults: 30 }), deps);
  assert.equal(report.created, 30);
  assert.equal(calls.fetch, 2, "arrêt dès que le plafond est atteint");
  assert.equal(report.truncated, true);
  assert.equal(calls.inserted.length, 30);
  assert.ok(calls.sleeps.length >= 1 && calls.sleeps.every((ms) => ms >= DIRECTORY_MIN_INTERVAL_MS));
  assert.ok(1000 / DIRECTORY_MIN_INTERVAL_MS < 7, "sous la limite de 7 req/s");

  const all = makeDeps(pages);
  const full = await runDirectoryImport(request({ maxResults: 500 }), all.deps);
  assert.equal(full.created, 100);
  assert.equal(full.pagesFetched, 4);
  assert.equal(full.truncated, false);
});
