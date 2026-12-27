// Import en lot depuis l'API publique et gratuite "Recherche d'entreprises" (data.gouv).
// Module volontairement pur (aucun global Deno, aucun import réseau) : il est testé sous Node
// (`npm run test:unit`) et utilisé par l'Edge Function `import-directory`.
// Doc : https://recherche-entreprises.api.gouv.fr/docs/ (limite : 7 requêtes/s/IP, per_page <= 25).

export const DIRECTORY_API_URL = "https://recherche-entreprises.api.gouv.fr/search";
export const DIRECTORY_PER_PAGE = 25;
/** Délai minimal entre deux requêtes : ~6 req/s, sous la limite officielle de 7 req/s. */
export const DIRECTORY_MIN_INTERVAL_MS = 160;
export const DIRECTORY_SOURCE_MATCHING = "directory_import";
export const DEFAULT_MAX_RESULTS = 500;
export const HARD_MAX_RESULTS = 2000;
/** Garde-fou : au-delà, l'API limite de toute façon la pagination profonde. */
export const MAX_PAGES = 200;
const MAX_DIRIGEANTS = 3;

export type DirectoryRequest = {
  naf: string[];
  departements: string[];
  maxAgeMonths: number | null;
  activeOnly: boolean;
  maxResults: number;
  /** Tranches INSEE. Absent : toutes. */
  staffCodes?: string[];
};

export type DirectoryReport = {
  /** Entreprises uniques renvoyées par l'annuaire et examinées. */
  found: number;
  /** Entreprises créées dans Scovi (nouveaux leads). */
  created: number;
  /** Entreprises déjà présentes (même SIREN ou même import_key) : non modifiées. */
  alreadyPresent: number;
  /** Entreprises écartées par les filtres (voir `ignoredReasons`). */
  ignored: number;
  ignoredReasons: Record<string, number>;
  /** Nombre total de résultats annoncé par l'API pour ces critères. */
  totalAvailable: number | null;
  pagesFetched: number;
  /** true si la recherche s'est arrêtée sur le plafond avant d'avoir épuisé les résultats. */
  truncated: boolean;
};

export type LeadRow = Record<string, unknown> & { import_key: string; siren: string };

// ---------------------------------------------------------------------------
// Validation de la requête

export const normalizeNaf = (value: unknown): string | null => {
  const raw = String(value ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const match = raw.match(/^(\d{2})\.?(\d{2})([A-Z])$/);
  return match ? `${match[1]}.${match[2]}${match[3]}` : null;
};

export const normalizeDepartement = (value: unknown): string | null => {
  const raw = String(value ?? "").trim().toUpperCase();
  if (/^2[AB]$/.test(raw) || /^\d{3}$/.test(raw)) return raw;
  if (/^\d{1,2}$/.test(raw)) return raw.padStart(2, "0");
  return null;
};

const uniqueNormalized = (values: unknown, normalize: (value: unknown) => string | null, label: string, limit: number) => {
  if (!Array.isArray(values) || values.length === 0) throw new Error(`${label} : au moins une valeur est requise.`);
  const result: string[] = [];
  for (const value of values) {
    const normalized = normalize(value);
    if (!normalized) throw new Error(`${label} : valeur invalide « ${String(value)} ».`);
    if (!result.includes(normalized)) result.push(normalized);
  }
  if (result.length > limit) throw new Error(`${label} : ${limit} valeurs maximum.`);
  return result;
};

export const parseDirectoryRequest = (body: any): DirectoryRequest => {
  const naf = uniqueNormalized(body?.naf, normalizeNaf, "Codes NAF", 20);
  const departements = uniqueNormalized(body?.departements, normalizeDepartement, "Départements", 110);

  let maxAgeMonths: number | null = null;
  if (body?.max_age_months !== undefined && body.max_age_months !== null && body.max_age_months !== "") {
    const months = Number(body.max_age_months);
    if (!Number.isInteger(months) || months < 1 || months > 600) throw new Error("Ancienneté : entier entre 1 et 600 mois.");
    maxAgeMonths = months;
  }

  let maxResults = DEFAULT_MAX_RESULTS;
  if (body?.max_results !== undefined && body.max_results !== null && body.max_results !== "") {
    const value = Number(body.max_results);
    if (!Number.isInteger(value) || value < 1 || value > HARD_MAX_RESULTS) {
      throw new Error(`Plafond : entier entre 1 et ${HARD_MAX_RESULTS}.`);
    }
    maxResults = value;
  }

  return { naf, departements, maxAgeMonths, activeOnly: body?.active_only !== false, maxResults };
};

// ---------------------------------------------------------------------------
// Appel API

export const buildSearchParams = (request: DirectoryRequest, page: number) => {
  const params = new URLSearchParams({
    activite_principale: request.naf.join(","),
    departement: request.departements.join(","),
    page: String(page),
    per_page: String(DIRECTORY_PER_PAGE),
  });
  if (request.activeOnly) params.set("etat_administratif", "A");
  if (request.staffCodes?.length) params.set("tranche_effectif_salarie", request.staffCodes.join(","));
  return params;
};

// ---------------------------------------------------------------------------
// Mapping

export const NAF_LABELS: Record<string, string> = {
  "43.21A": "Travaux d'installation électrique dans tous locaux",
  "43.21B": "Travaux d'installation électrique sur la voie publique",
  "43.22A": "Travaux d'installation d'eau et de gaz en tous locaux",
  "43.22B": "Travaux d'installation d'équipements thermiques et de climatisation",
  "43.29A": "Travaux d'isolation",
};

// Nomenclature INSEE des tranches d'effectif salarié.
export const EFFECTIF_LABELS: Record<string, string> = {
  NN: "Unité non employeuse",
  "00": "0 salarié",
  "01": "1 ou 2 salariés",
  "02": "3 à 5 salariés",
  "03": "6 à 9 salariés",
  "11": "10 à 19 salariés",
  "12": "20 à 49 salariés",
  "21": "50 à 99 salariés",
  "22": "100 à 199 salariés",
  "31": "200 à 249 salariés",
  "32": "250 à 499 salariés",
  "41": "500 à 999 salariés",
  "42": "1 000 à 1 999 salariés",
  "51": "2 000 à 4 999 salariés",
  "52": "5 000 à 9 999 salariés",
  "53": "10 000 salariés et plus",
};

export const cutoffDate = (now: Date, months: number) => {
  const date = new Date(now.getTime());
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
};

const clean = (value: unknown): string | null => {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text : null;
};

const titleCase = (value: string) =>
  value.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, sep: string, char: string) => sep + char.toUpperCase());

const hashKey = (value: string) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

export type MapOutcome = { ok: true; rows: LeadRow[] } | { ok: false; reason: string };

export const IGNORE_REASONS = {
  invalidSiren: "SIREN absent ou invalide",
  noName: "Nom absent",
  closed: "Entreprise ou siège fermé",
  outsideDepartements: "Siège hors des départements demandés",
  tooOld: "Créée avant la date limite",
  unknownCreationDate: "Date de création inconnue",
  commercialOpposition: "Opposition à la diffusion commerciale",
} as const;

/**
 * Transforme un résultat de l'API en lignes de leads (une ligne par dirigeant personne physique,
 * jusqu'à 3, ou une ligne entreprise seule). Aucune qualification ni campagne n'est renseignée :
 * les défauts de la base (`pending`, scores null, `not_started`) s'appliquent.
 */
export const mapCompanyToLeadRows = (company: any, request: DirectoryRequest, now: Date = new Date()): MapOutcome => {
  const siren = clean(company?.siren);
  if (!siren || !/^\d{9}$/.test(siren)) return { ok: false, reason: IGNORE_REASONS.invalidSiren };

  const siege = company?.siege ?? {};
  const legalName = clean(company?.nom_raison_sociale) ?? clean(company?.nom_complet);
  const tradeName = clean(siege.nom_commercial) ?? clean(siege.liste_enseignes?.[0]) ?? legalName;
  if (!tradeName) return { ok: false, reason: IGNORE_REASONS.noName };

  if (company?.opposition_diffusion_commerciale === true) return { ok: false, reason: IGNORE_REASONS.commercialOpposition };
  if (request.activeOnly && (company?.etat_administratif === "C" || siege.etat_administratif === "C")) {
    return { ok: false, reason: IGNORE_REASONS.closed };
  }

  const siegeDepartement = clean(siege.departement)?.toUpperCase() ?? null;
  if (siegeDepartement && !request.departements.includes(siegeDepartement)) {
    return { ok: false, reason: IGNORE_REASONS.outsideDepartements };
  }

  const dateCreation = clean(company?.date_creation) ?? clean(siege.date_creation);
  if (request.maxAgeMonths !== null) {
    if (!dateCreation) return { ok: false, reason: IGNORE_REASONS.unknownCreationDate };
    if (dateCreation < cutoffDate(now, request.maxAgeMonths)) return { ok: false, reason: IGNORE_REASONS.tooOld };
  }

  const nafCode = clean(company?.activite_principale) ?? clean(siege.activite_principale);
  const effectifCode = clean(company?.tranche_effectif_salarie) ?? clean(siege.tranche_effectif_salarie);
  const address = clean(siege.adresse);

  const base = {
    nom_commercial: tradeName,
    raison_sociale: legalName ?? tradeName,
    siren,
    siret: clean(siege.siret),
    code_naf: nafCode,
    libelle_naf: nafCode ? NAF_LABELS[nafCode] ?? null : null,
    activite: nafCode ? NAF_LABELS[nafCode] ?? null : null,
    date_creation: dateCreation,
    effectif: effectifCode ? EFFECTIF_LABELS[effectifCode] ?? null : null,
    tranche_effectif_code: effectifCode,
    adresse: address,
    adresse_siege: address,
    ville: clean(siege.libelle_commune),
    departement: siegeDepartement,
    source_external_id: `directory:${siren}`,
    confidence_score: null,
    source_matching: DIRECTORY_SOURCE_MATCHING,
    is_from_photo: false,
    status: "identified",
  };

  const people = (Array.isArray(company?.dirigeants) ? company.dirigeants : [])
    .filter((person: any) => person?.type_dirigeant === "personne physique" && clean(person.nom))
    .slice(0, MAX_DIRIGEANTS);

  if (people.length === 0) {
    return { ok: true, rows: [{ ...base, import_key: `directory:${siren}`, siren }] };
  }

  const seen = new Set<string>();
  const rows: LeadRow[] = [];
  for (const person of people) {
    const lastName = titleCase(clean(person.nom)!);
    // L'API renvoie souvent plusieurs prénoms ("Jean, Pierre") : on garde le premier.
    const firstName = clean(person.prenoms) ? titleCase(clean(person.prenoms)!.split(/[,\s]+/)[0]) : null;
    const key = `directory:${siren}:${hashKey(`${lastName}:${firstName ?? ""}`.toLowerCase())}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      ...base,
      import_key: key,
      siren,
      contact_first_name: firstName,
      contact_last_name: lastName,
      contact_job_title: clean(person.qualite),
      dirigeant: [firstName, lastName].filter(Boolean).join(" "),
    });
  }
  return { ok: true, rows };
};

// ---------------------------------------------------------------------------
// Orchestration (dépendances injectées pour rester testable)

export type DirectoryPage = { results: any[]; totalResults: number | null; totalPages: number | null };

export type DirectoryDeps = {
  fetchPage: (page: number) => Promise<DirectoryPage>;
  /** SIREN (parmi ceux fournis) déjà présents dans le compte, quelle que soit leur source. */
  findExistingSirens: (sirens: string[]) => Promise<Set<string>>;
  /** Insère sans jamais écraser (ON CONFLICT DO NOTHING). Retourne les import_key réellement insérés. */
  insertRows: (rows: LeadRow[]) => Promise<string[]>;
  sleep: (ms: number) => Promise<void>;
  now?: () => Date;
};

export const runDirectoryImport = async (request: DirectoryRequest, deps: DirectoryDeps): Promise<DirectoryReport> => {
  const report: DirectoryReport = {
    found: 0,
    created: 0,
    alreadyPresent: 0,
    ignored: 0,
    ignoredReasons: {},
    totalAvailable: null,
    pagesFetched: 0,
    truncated: false,
  };
  const seenSirens = new Set<string>();

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    if (page > 1) await deps.sleep(DIRECTORY_MIN_INTERVAL_MS);
    const data = await deps.fetchPage(page);
    report.pagesFetched += 1;
    if (data.totalResults !== null) report.totalAvailable = data.totalResults;

    const candidates: Array<{ siren: string; rows: LeadRow[] }> = [];
    for (const company of data.results) {
      const siren = typeof company?.siren === "string" ? company.siren : "";
      if (siren && seenSirens.has(siren)) continue; // doublon dans l'annuaire lui-même
      if (siren) seenSirens.add(siren);
      report.found += 1;

      const outcome = mapCompanyToLeadRows(company, request, deps.now?.());
      if (!outcome.ok) {
        report.ignored += 1;
        report.ignoredReasons[outcome.reason] = (report.ignoredReasons[outcome.reason] ?? 0) + 1;
        continue;
      }
      candidates.push({ siren, rows: outcome.rows });
    }

    if (candidates.length > 0) {
      const existing = await deps.findExistingSirens(candidates.map((candidate) => candidate.siren));
      const fresh: Array<{ siren: string; rows: LeadRow[] }> = [];
      for (const candidate of candidates) {
        if (existing.has(candidate.siren)) report.alreadyPresent += 1;
        else fresh.push(candidate);
      }

      // Plafond sur le nombre de NOUVELLES entreprises : relancer la même recherche continue donc là où la précédente s'est arrêtée.
      const room = request.maxResults - report.created;
      const toInsert = fresh.slice(0, Math.max(0, room));
      if (toInsert.length > 0) {
        const insertedKeys = new Set(await deps.insertRows(toInsert.flatMap((candidate) => candidate.rows)));
        for (const candidate of toInsert) {
          // Une entreprise est comptée créée si au moins une de ses lignes a été insérée ;
          // sinon une insertion concurrente l'a devancée : elle était déjà présente.
          if (candidate.rows.some((row) => insertedKeys.has(row.import_key))) report.created += 1;
          else report.alreadyPresent += 1;
        }
      }
    }

    if (report.created >= request.maxResults) {
      report.truncated = data.totalPages === null ? true : page < data.totalPages;
      break;
    }
    if (data.results.length === 0 || (data.totalPages !== null && page >= data.totalPages)) break;
    if (page === MAX_PAGES) report.truncated = true;
  }

  return report;
};
