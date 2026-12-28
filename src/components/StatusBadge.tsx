import { statusLabels } from "../domain/leads/lead";
import type { LeadStatus } from "../domain/shared/types";

export const statusClasses: Record<LeadStatus, string> = {
  identified: "bg-muted-surface/70 text-muted",
  enriched: "bg-muted-surface/70 text-muted",
  actionable: "bg-ember/15 text-ember",
  contacted: "bg-secondary text-foreground",
  interested: "bg-warning/15 text-warning",
  won: "bg-success/15 text-success",
  lost: "bg-destructive/15 text-destructive",
  archived: "bg-muted-surface/70 text-muted",
};

export default function StatusBadge({ status }: { status: LeadStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${statusClasses[status]}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {statusLabels[status]}
    </span>
  );
}
