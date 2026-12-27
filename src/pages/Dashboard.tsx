import { useState } from "react";
import { Link } from "react-router-dom";
import { Mail, PencilLine, Phone } from "lucide-react";
import { AutopilotStrip } from "../components/AutopilotPanel";
import LogActivityDialog from "../components/LogActivityDialog";
import StatusBadge from "../components/StatusBadge";
import { contactName } from "../domain/leads/contact";
import { buildAgenda, formatDueDay, toDay } from "../domain/leads/followUp";
import { leadName, phoneHref } from "../domain/leads/lead";
import type { LeadWithCapture } from "../domain/shared/types";
import { useLeads } from "../hooks/useLeads";

const iconButton = "grid h-11 w-11 shrink-0 place-items-center rounded-md text-muted hover:bg-accent hover:text-ember";

function AgendaRow({ lead, detail, late = false, onLog }: { lead: LeadWithCapture; detail: string; late?: boolean; onLog: () => void }) {
  const person = lead.contact_first_name || lead.contact_last_name || lead.dirigeant ? contactName(lead) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <Link to={`/leads/${lead.id}`} className="group min-w-0 flex-1 basis-48">
        <span className="block truncate font-semibold group-hover:text-ember">{leadName(lead)}</span>
        <span className="mt-0.5 block truncate text-sm text-muted">{[person, lead.ville || lead.departement].filter(Boolean).join(" · ")}</span>
      </Link>
      <span className={`text-sm sm:w-60 ${late ? "text-destructive" : "text-muted"}`}>{detail}</span>
      <span className="hidden w-28 md:block"><StatusBadge status={lead.status} /></span>
      <span className="ml-auto flex items-center justify-end sm:w-48">
        {lead.telephone && <a href={phoneHref(lead.telephone)} className={iconButton} aria-label={`Appeler ${leadName(lead)}`}><Phone size={18} /></a>}
        {lead.email && <a href={`mailto:${lead.email}`} className={iconButton} aria-label={`Écrire à ${leadName(lead)}`}><Mail size={18} /></a>}
        <button type="button" onClick={onLog} className="snap-button-secondary ml-1" aria-label={`Noter un échange avec ${leadName(lead)}`}><PencilLine size={16} />Noter</button>
      </span>
    </li>
  );
}

export default function Dashboard() {
  const { leads, loading, reload } = useLeads();
  const [logging, setLogging] = useState<LeadWithCapture | null>(null);
  const today = toDay(new Date());
  const agenda = buildAgenda(leads, today);
  const due = agenda.replied.length + agenda.overdue.length + agenda.today.length;
  const dueDetail = (lead: LeadWithCapture) => [lead.next_action, lead.next_action_at && formatDueDay(lead.next_action_at, today)].filter(Boolean).join(" · ");

  const groups: Array<{ title: string; leads: LeadWithCapture[]; detail: (lead: LeadWithCapture) => string; late?: boolean }> = [
    { title: "Ils ont répondu", leads: agenda.replied, detail: () => "Réponse à ton email" },
    { title: "En retard", leads: agenda.overdue, detail: dueDetail, late: true },
    { title: "Aujourd'hui", leads: agenda.today, detail: (lead) => lead.next_action || "À relancer" },
    { title: "Sans prochaine action", leads: agenda.unplanned, detail: () => "Aucune relance prévue" },
    { title: "Les 7 prochains jours", leads: agenda.upcoming, detail: dueDetail },
    { title: "À démarrer", leads: agenda.toStart, detail: () => "Jamais contacté" },
  ];

  return (
    <div>
      <header className="mb-6">
        <h1 className="text-xl md:text-[30px]">Aujourd'hui</h1>
        <p className="mt-1 text-sm text-muted first-letter:uppercase md:text-base">
          {new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}
          {!loading && (due ? ` · ${due} lead${due > 1 ? "s" : ""} à traiter` : " · rien en attente")}
        </p>
      </header>
      <AutopilotStrip />

      {loading && leads.length === 0 ? (
        <div className="snap-panel p-6 text-muted" role="status">Chargement</div>
      ) : leads.length === 0 ? (
        <div className="snap-panel p-8 text-center">
          <h2 className="text-lg">Aucun lead</h2>
          <p className="mt-1 text-sm text-muted">Ajoute un lead à la main ou importe une liste.</p>
          <Link to="/import" className="snap-button mt-4">Importer</Link>
        </div>
      ) : (
        <div className="space-y-7">
          {groups.filter((group) => group.leads.length > 0).map((group) => (
            <section key={group.title} aria-label={group.title}>
              <h2 className="mb-2 flex items-baseline gap-2 text-base">{group.title}<span className="mono text-sm font-normal text-muted">{group.leads.length}</span></h2>
              <ul className="snap-panel divide-y divide-border">
                {group.leads.map((lead) => <AgendaRow key={lead.id} lead={lead} detail={group.detail(lead)} late={group.late} onLog={() => setLogging(lead)} />)}
              </ul>
            </section>
          ))}
          <Link to="/leads" className="inline-block min-h-11 py-3 text-sm font-semibold text-ember hover:underline">Voir tous les leads ({leads.length})</Link>
        </div>
      )}
      {logging && <LogActivityDialog lead={logging} onClose={() => setLogging(null)} onSaved={reload} />}
    </div>
  );
}
