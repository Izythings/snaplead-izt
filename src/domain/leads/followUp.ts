// Relances et suivi commercial. Domaine pur, sans I/O.
// Les dates d'action sont des jours civils "AAAA-MM-JJ", sans fuseau.
import type { ActivityKind, ActivityOutcome, CampaignStatus, Lead, LeadStatus } from "../shared/types";
import { companyKey } from "./emailCheck.ts";

const CLOSED: LeadStatus[] = ["won", "lost", "archived"];
const IN_SEQUENCE: CampaignStatus[] = ["queued", "sent", "follow_up_1", "follow_up_2"];

export const isClosed = (lead: Pick<Lead, "status">) => CLOSED.includes(lead.status);

/** Des mails partent encore vers ce lead. */
export const isInSequence = (lead: Pick<Lead, "campaign_status">) => IN_SEQUENCE.includes(lead.campaign_status);

/** Ancienne séquence n8n lancée à la main : le pilote, lui, lit le statut et s'arrête seul. */
export const needsManualStop = (lead: Pick<Lead, "campaign_status" | "autopilot_state">) => isInSequence(lead) && !lead.autopilot_state;

export const toDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const parseDay = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
};

export const daysBetween = (from: string, to: string) =>
  Math.round((parseDay(to).getTime() - parseDay(from).getTime()) / 86_400_000);

/** Ajoute des jours. Un samedi ou un dimanche est reporté au lundi. */
export const addWorkDays = (day: string, count: number) => {
  const date = parseDay(day);
  date.setDate(date.getDate() + count);
  if (date.getDay() === 6) date.setDate(date.getDate() + 2);
  if (date.getDay() === 0) date.setDate(date.getDate() + 1);
  return toDay(date);
};

export const formatDueDay = (day: string, today: string) => {
  const delta = daysBetween(today, day);
  if (delta === 0) return "Aujourd'hui";
  if (delta === 1) return "Demain";
  if (delta === -1) return "Hier";
  if (delta < 0) return `Il y a ${-delta} jours`;
  return parseDay(day).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
};

export const kindLabels: Record<ActivityKind, string> = { call: "Appel", email: "Email", meeting: "Rendez-vous", note: "Note" };

type OutcomeRule = { label: string; status: LeadStatus; next: { days: number; label: string } | null };

/** Résultat d'un échange : statut qui en découle et relance proposée. */
export const outcomeRules: Record<ActivityOutcome, OutcomeRule> = {
  no_answer: { label: "Pas de réponse", status: "contacted", next: { days: 2, label: "Rappeler" } },
  callback: { label: "À rappeler", status: "contacted", next: { days: 7, label: "Rappeler" } },
  interested: { label: "Intéressé", status: "interested", next: { days: 3, label: "Relancer" } },
  demo: { label: "Démo prévue", status: "interested", next: { days: 7, label: "Démo" } },
  not_interested: { label: "Pas intéressé", status: "lost", next: null },
  signed: { label: "Client signé", status: "won", next: null },
};

/** Un « pas de réponse » ne fait pas reculer un lead déjà intéressé ou signé. */
export const statusAfter = (current: LeadStatus, outcome: ActivityOutcome | null): LeadStatus | null => {
  if (!outcome) return null;
  const next = outcomeRules[outcome].status;
  if (next === "contacted" && (current === "interested" || current === "won")) return null;
  return next;
};

type FollowUpLead = Pick<
  Lead,
  | "id" | "status" | "campaign_status" | "next_action_at" | "email" | "email_status" | "telephone" | "company_qualification_score"
  | "source_external_id" | "siren" | "raison_sociale" | "nom_commercial" | "created_at"
>;

export const START_LIMIT = 5;

/** Répartit les leads ouverts pour la page « Aujourd'hui ». Un lead n'apparaît que dans un groupe. */
export const buildAgenda = <T extends FollowUpLead>(leads: T[], today: string) => {
  const agenda = { replied: [] as T[], overdue: [] as T[], today: [] as T[], upcoming: [] as T[], unplanned: [] as T[], toStart: [] as T[] };
  const candidates: T[] = [];
  const activeCompanies = new Set<string>();

  for (const lead of leads) {
    const started = !["identified", "enriched", "actionable"].includes(lead.status) || isInSequence(lead) || lead.campaign_status === "replied" || Boolean(lead.next_action_at);
    if (started) activeCompanies.add(companyKey(lead));
    if (isClosed(lead)) continue;
    if (lead.next_action_at) {
      const delta = daysBetween(today, lead.next_action_at);
      if (delta < 0) agenda.overdue.push(lead);
      else if (delta === 0) agenda.today.push(lead);
      else if (delta <= 7) agenda.upcoming.push(lead);
    } else if (lead.campaign_status === "replied") {
      agenda.replied.push(lead);
    } else if (isInSequence(lead)) {
      continue;
    } else if (lead.status === "contacted" || lead.status === "interested") {
      agenda.unplanned.push(lead);
    } else if (lead.telephone || (lead.email && !["invalid_syntax", "no_mx", "bounced"].includes(lead.email_status))) {
      candidates.push(lead);
    }
  }

  const byDue = (a: T, b: T) => (a.next_action_at ?? "").localeCompare(b.next_action_at ?? "");
  agenda.overdue.sort(byDue);
  agenda.upcoming.sort(byDue);

  // Un seul contact par entreprise, et aucune entreprise déjà en cours d'échange.
  candidates.sort((a, b) => (b.company_qualification_score ?? -1) - (a.company_qualification_score ?? -1) || b.created_at.localeCompare(a.created_at));
  for (const lead of candidates) {
    if (agenda.toStart.length >= START_LIMIT) break;
    if (activeCompanies.has(companyKey(lead))) continue;
    activeCompanies.add(companyKey(lead));
    agenda.toStart.push(lead);
  }
  return agenda;
};
