import type { Lead } from "../shared/types";

/**
 * Champs d'identité pouvant être complétés lors d'un réimport CSV.
 * Un champ n'est rempli que s'il est vide côté base ; une valeur existante n'est jamais écrasée.
 * Tout autre champ (statut, campagne, qualification, sales content, notes, score de confiance…)
 * n'appartient pas à cette liste et n'est donc jamais modifié par un réimport.
 */
export const REIMPORT_IDENTITY_FIELDS = [
  "nom_commercial",
  "raison_sociale",
  "activite",
  "libelle_naf",
  "code_naf",
  "site_web",
  "siren",
  "effectif",
  "company_linkedin",
  "adresse",
  "adresse_siege",
  "ville",
  "departement",
  "contact_first_name",
  "contact_last_name",
  "contact_job_title",
  "contact_linkedin",
  "dirigeant",
  "email",
  "telephone",
  "source_external_id",
] as const;

export type ReimportIdentityField = (typeof REIMPORT_IDENTITY_FIELDS)[number];
export type ReimportPatch = Partial<Pick<Lead, ReimportIdentityField>>;

const isEmptyValue = (value: unknown) =>
  value === null || value === undefined || (typeof value === "string" && value.trim() === "");

/**
 * Calcule le patch à appliquer à un lead existant à partir d'une ligne réimportée.
 * Pure : aucun I/O. Un patch vide signifie qu'aucun UPDATE ne doit être envoyé.
 */
export const mergeReimportedLead = (
  existing: Partial<Pick<Lead, ReimportIdentityField>>,
  incoming: Partial<Pick<Lead, ReimportIdentityField>>,
): ReimportPatch => {
  const patch: Record<string, unknown> = {};
  for (const field of REIMPORT_IDENTITY_FIELDS) {
    const incomingValue = incoming[field];
    if (isEmptyValue(existing[field]) && !isEmptyValue(incomingValue)) {
      patch[field] = incomingValue;
    }
  }
  return patch as ReimportPatch;
};
