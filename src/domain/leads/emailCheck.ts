// Vérification et recherche d'emails en masse depuis le CRM. Domaine pur, sans I/O.
import type { EmailStatus, Lead } from "../shared/types";

type CheckableLead = Pick<
  Lead,
  "id" | "email" | "email_source" | "site_web" | "website_url" | "source_external_id" | "siren" | "raison_sociale" | "nom_commercial"
>;

export const companyKey = (lead: Omit<CheckableLead, "email" | "email_source" | "site_web" | "website_url">) =>
  lead.source_external_id || lead.siren || lead.raison_sociale || lead.nom_commercial || lead.id;

/**
 * Répartit une sélection :
 * - `verify` : l'email existe, on contrôle syntaxe et MX ;
 * - `search` : pas d'email mais un site. Une seule ligne par entreprise, et aucune si l'entreprise a déjà
 *   un email trouvé sur son site : sinon le même contact@ serait recopié sur chaque contact ;
 * - `skipped` : ni email ni site, ou ligne écartée par la règle ci-dessus.
 */
export const planEmailCheck = <T extends CheckableLead>(selected: T[], all: CheckableLead[] = selected) => {
  const alreadySearched = new Set(all.filter((lead) => lead.email && lead.email_source === "website").map(companyKey));
  const verify: T[] = [];
  const search: T[] = [];
  let skipped = 0;
  for (const lead of selected) {
    if (lead.email) {
      verify.push(lead);
    } else if ((lead.website_url || lead.site_web) && !alreadySearched.has(companyKey(lead))) {
      alreadySearched.add(companyKey(lead));
      search.push(lead);
    } else {
      skipped += 1;
    }
  }
  return { verify, search, skipped };
};

export type EmailCheckReport = {
  valid: number;
  invalid: number;
  unchecked: number;
  found: number;
  notFound: number;
  failed: number;
};

export const emptyEmailCheckReport = (): EmailCheckReport => ({ valid: 0, invalid: 0, unchecked: 0, found: 0, notFound: 0, failed: 0 });

export const countEmailCheck = (report: EmailCheckReport, status: EmailStatus, searched: boolean): EmailCheckReport => {
  if (status === "not_found") return { ...report, notFound: report.notFound + 1 };
  const next = searched ? { ...report, found: report.found + 1 } : { ...report };
  if (status === "valid") next.valid += 1;
  else if (status === "unchecked") next.unchecked += 1;
  else next.invalid += 1;
  return next;
};

export const emailCheckSummary = (report: EmailCheckReport) =>
  [
    report.found && `${report.found} trouvé(s)`,
    `${report.valid} valide(s)`,
    report.invalid && `${report.invalid} invalide(s)`,
    report.unchecked && `${report.unchecked} à revérifier (DNS injoignable)`,
    report.notFound && `${report.notFound} sans email sur le site`,
  ].filter(Boolean).join(" · ");
