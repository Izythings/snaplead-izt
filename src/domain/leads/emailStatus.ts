// Règles métier sur l'email d'un lead (DEV-31). Domaine pur, sans I/O.
// Les règles côté Edge Function vivent dans supabase/functions/_shared/email-discovery.ts.
import type { Lead, EmailStatus } from "../shared/types";

type EmailFields = Pick<Lead, "email" | "email_status" | "campaign_status" | "status">;

/** Lead sans email trouvé après recherche : à joindre par téléphone, exclu des séquences. */
export const isPhoneOnly = (lead: Pick<Lead, "email_status">) => lead.email_status === "not_found";

/** Email exploitable en campagne : vérifié, ou pas encore vérifié (leads existants avant DEV-31). */
export const hasUsableEmail = (lead: Pick<Lead, "email" | "email_status">) =>
  Boolean(lead.email) && (lead.email_status === "valid" || lead.email_status === "unchecked" || !lead.email_status);

/** Jamais vers un client, un lead perdu ou écarté. */
export const canLaunchCampaign = (lead: EmailFields) =>
  !["won", "lost", "archived"].includes(lead.status) && hasUsableEmail(lead) && ["ready", "failed"].includes(lead.campaign_status);

export const emailStatusLabels: Record<EmailStatus, string> = {
  unchecked: "Non vérifié",
  valid: "Email vérifié",
  invalid_syntax: "Email invalide",
  no_mx: "Domaine sans MX",
  not_found: "Téléphone seulement",
  bounced: "Adresse refusée",
};

export const emailSourceLabels: Record<string, string> = {
  capture: "Capture photo",
  import: "Import",
  website: "Site web",
  manual: "Saisie manuelle",
};
