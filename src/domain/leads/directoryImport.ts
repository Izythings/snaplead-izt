// Import en lot depuis l'annuaire des entreprises (API publique gratuite). Domaine pur, sans I/O.
// Le mapping annuaire -> lead vit côté Edge Function (supabase/functions/_shared/directory.ts).

export const DIRECTORY_DEFAULT_MAX_RESULTS = 500;
export const DIRECTORY_HARD_MAX_RESULTS = 2000;

export const DIRECTORY_NAF_PRESETS = [
  { code: "43.22A", label: "Installation d'eau et de gaz" },
  { code: "43.22B", label: "Équipements thermiques et climatisation" },
  { code: "43.21A", label: "Installation électrique" },
] as const;

export const DIRECTORY_DEPARTEMENT_SHORTCUTS = [
  { label: "971 Guadeloupe", departements: ["971"] },
  { label: "972 Martinique", departements: ["972"] },
  { label: "Île-de-France", departements: ["75", "77", "78", "91", "92", "93", "94", "95"] },
] as const;

export type DirectoryImportRequest = {
  naf: string[];
  departements: string[];
  /** null = pas de filtre d'ancienneté. */
  maxAgeMonths: number | null;
  activeOnly: boolean;
  maxResults: number;
};

export type DirectoryImportReport = {
  found: number;
  created: number;
  alreadyPresent: number;
  ignored: number;
  ignoredReasons: Record<string, number>;
  totalAvailable: number | null;
  pagesFetched: number;
  truncated: boolean;
};

export const normalizeNafCode = (value: string): string | null => {
  const match = value.trim().toUpperCase().replace(/\s+/g, "").match(/^(\d{2})\.?(\d{2})([A-Z])$/);
  return match ? `${match[1]}.${match[2]}${match[3]}` : null;
};

export const normalizeDepartementCode = (value: string): string | null => {
  const raw = value.trim().toUpperCase();
  if (/^2[AB]$/.test(raw) || /^\d{3}$/.test(raw)) return raw;
  if (/^\d{1,2}$/.test(raw)) return raw.padStart(2, "0");
  return null;
};

/** Sépare une saisie libre ("43.22A, 4322B ; 43.21A") en jetons. */
export const splitCodes = (input: string) => input.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean);

export type DirectoryFormValues = {
  naf: string[];
  departements: string[];
  maxAgeMonths: string;
  activeOnly: boolean;
  maxResults: string;
};

export type DirectoryValidation =
  | { ok: true; request: DirectoryImportRequest }
  | { ok: false; error: string };

export const validateDirectoryForm = (values: DirectoryFormValues): DirectoryValidation => {
  const naf: string[] = [];
  for (const code of values.naf) {
    const normalized = normalizeNafCode(code);
    if (!normalized) return { ok: false, error: `Code NAF invalide : « ${code} » (format attendu 43.22A).` };
    if (!naf.includes(normalized)) naf.push(normalized);
  }
  if (naf.length === 0) return { ok: false, error: "Choisissez au moins un code NAF." };

  const departements: string[] = [];
  for (const code of values.departements) {
    const normalized = normalizeDepartementCode(code);
    if (!normalized) return { ok: false, error: `Département invalide : « ${code} » (ex. 971, 75, 2A).` };
    if (!departements.includes(normalized)) departements.push(normalized);
  }
  if (departements.length === 0) return { ok: false, error: "Choisissez au moins un département." };

  let maxAgeMonths: number | null = null;
  if (values.maxAgeMonths.trim()) {
    const months = Number(values.maxAgeMonths);
    if (!Number.isInteger(months) || months < 1 || months > 600) {
      return { ok: false, error: "L'ancienneté doit être un nombre entier de mois (1 à 600)." };
    }
    maxAgeMonths = months;
  }

  const maxResults = values.maxResults.trim() ? Number(values.maxResults) : DIRECTORY_DEFAULT_MAX_RESULTS;
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > DIRECTORY_HARD_MAX_RESULTS) {
    return { ok: false, error: `Le plafond doit être un entier entre 1 et ${DIRECTORY_HARD_MAX_RESULTS}.` };
  }

  return { ok: true, request: { naf, departements, maxAgeMonths, activeOnly: values.activeOnly, maxResults } };
};

export const summarizeDirectoryReport = (report: DirectoryImportReport) =>
  `${report.found} trouvée(s) · ${report.created} créée(s) · ${report.alreadyPresent} déjà présente(s) · ${report.ignored} ignorée(s)`;
