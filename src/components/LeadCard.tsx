import { Link } from "react-router-dom";
import { Mail, PencilLine, Phone } from "lucide-react";
import { isPhoneOnly } from "../domain/leads/emailStatus";
import { formatDueDay, toDay } from "../domain/leads/followUp";
import { leadName } from "../domain/leads/lead";
import type { LeadWithCapture } from "../domain/shared/types";
import PhoneOnlyBadge from "./PhoneOnlyBadge";
import StatusBadge from "./StatusBadge";
import CampaignBadge from "./CampaignBadge";
import QualificationBadge from "./QualificationBadge";

export default function LeadCard({
  lead,
  index,
  onLog,
  selected = false,
  onToggle,
}: {
  lead: LeadWithCapture;
  index?: number;
  onLog?: () => void;
  selected?: boolean;
  onToggle?: () => void;
}) {
  return (
    <article className="snap-panel transition-colors hover:border-ember/30">
      <div className="flex items-start gap-2 px-4 py-3">
        {onToggle && <input type="checkbox" checked={selected} onChange={onToggle} className="mt-1 h-4 w-4 accent-[oklch(var(--ember))]" aria-label={`Sélectionner ${leadName(lead)}`} />}
        {index !== undefined && <span className="mono mt-1 text-xs text-muted">{String(index + 1).padStart(2, "0")}</span>}
        <Link to={`/leads/${lead.id}`} className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate font-display text-[15px] font-semibold">{leadName(lead)}</h3>
              <p className="mt-1 truncate text-xs text-muted">{lead.libelle_naf || lead.activite || "Métier non identifié"} · {lead.ville || lead.departement || "Zone inconnue"}</p>
            </div>
          </div>
          {lead.next_action_at && <p className="mt-2 text-sm text-foreground">{lead.next_action || "Relancer"} · {formatDueDay(lead.next_action_at, toDay(new Date()))}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <StatusBadge status={lead.status} />
            <QualificationBadge status={lead.company_qualification_status} score={lead.company_qualification_score} />
            <CampaignBadge status={lead.campaign_status ?? "not_started"} />
            {isPhoneOnly(lead) && <PhoneOnlyBadge />}
          </div>
        </Link>
        <div className="flex shrink-0">
          {lead.telephone && (
            <a href={`tel:${lead.telephone.replace(/\s/g, "")}`} className="grid h-11 w-10 place-items-center rounded-md text-muted hover:bg-accent hover:text-ember" aria-label={`Appeler ${leadName(lead)}`}>
              <Phone size={17} />
            </a>
          )}
          {lead.email && (
            <a href={`mailto:${lead.email}`} className="grid h-11 w-10 place-items-center rounded-md text-muted hover:bg-accent hover:text-ember" aria-label={`Envoyer un email à ${leadName(lead)}`}>
              <Mail size={17} />
            </a>
          )}
          {onLog && (
            <button type="button" onClick={onLog} className="grid h-11 w-10 place-items-center rounded-md text-muted hover:bg-accent hover:text-ember" aria-label={`Noter un échange avec ${leadName(lead)}`}>
              <PencilLine size={17} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
