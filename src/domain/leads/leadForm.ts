// Saisie manuelle d'un lead. Domaine pur, sans I/O.
import type { Lead } from "../shared/types";

export const leadFormFields = [
  { key: "nom_commercial", label: "Entreprise", type: "text" },
  { key: "contact_first_name", label: "Prénom", type: "text" },
  { key: "contact_last_name", label: "Nom", type: "text" },
  { key: "contact_job_title", label: "Fonction", type: "text" },
  { key: "telephone", label: "Téléphone", type: "tel" },
  { key: "email", label: "Email", type: "email" },
  { key: "site_web", label: "Site web", type: "text" },
  { key: "activite", label: "Activité", type: "text" },
  { key: "ville", label: "Ville", type: "text" },
] as const;

export type LeadFormValues = Record<(typeof leadFormFields)[number]["key"], string>;

export const toFormValues = (lead?: Partial<Lead>): LeadFormValues =>
  Object.fromEntries(leadFormFields.map(({ key }) => [key, lead?.[key] ?? ""])) as LeadFormValues;

const cleaned = (values: LeadFormValues) =>
  Object.fromEntries(leadFormFields.map(({ key }) => [key, values[key].trim() || null])) as Record<keyof LeadFormValues, string | null>;

export const newLeadPayload = (values: LeadFormValues): Partial<Lead> => {
  const fields = cleaned(values);
  return {
    ...fields,
    is_from_photo: false,
    source_matching: "manual",
    status: fields.email || fields.telephone ? "actionable" : "identified",
    campaign_status: fields.email ? "ready" : "not_started",
    ...(fields.email ? { email_source: "manual" as const } : {}),
  };
};

/** Ne renvoie que les champs modifiés. Un nouvel email repart « non vérifié ». */
export const editLeadPayload = (lead: Partial<Lead>, values: LeadFormValues): Partial<Lead> => {
  const before = toFormValues(lead);
  const fields = cleaned(values);
  const changes: Partial<Lead> = {};
  for (const { key } of leadFormFields) {
    if ((fields[key] ?? "") !== before[key].trim()) changes[key] = fields[key];
  }
  if ("email" in changes) {
    changes.email_status = "unchecked";
    changes.email_source = changes.email ? "manual" : null;
    changes.email_source_url = null;
    changes.email_checked_at = null;
    if (changes.email && lead.campaign_status === "not_started") changes.campaign_status = "ready";
    if (!changes.email && lead.campaign_status === "ready") changes.campaign_status = "not_started";
  }
  return changes;
};
