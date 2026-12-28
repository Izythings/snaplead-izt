import { useState, type FormEvent } from "react";
import { TriangleAlert } from "lucide-react";
import { contactName } from "../domain/leads/contact";
import { addWorkDays, needsManualStop, kindLabels, outcomeRules, statusAfter, toDay } from "../domain/leads/followUp";
import { leadName } from "../domain/leads/lead";
import type { ActivityKind, ActivityOutcome, LeadWithCapture } from "../domain/shared/types";
import { supabaseDataGateway } from "../infrastructure/supabase/repository";
import Dialog from "./Dialog";
import { useToast } from "./StatusToast";

const chip = (active: boolean) =>
  `min-h-10 rounded-full border px-3 text-sm font-semibold transition-colors ${active ? "border-ember bg-ember/15 text-ember" : "border-border bg-secondary text-foreground hover:bg-accent"}`;

const delays = [
  { label: "Demain", days: 1 },
  { label: "3 jours", days: 3 },
  { label: "1 semaine", days: 7 },
  { label: "1 mois", days: 30 },
];

export default function LogActivityDialog({ lead, onClose, onSaved }: { lead: LeadWithCapture; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const today = toDay(new Date());
  const toast = useToast();
  const [kind, setKind] = useState<ActivityKind>(lead.telephone || !lead.email ? "call" : "email");
  const [outcome, setOutcome] = useState<ActivityOutcome | null>(null);
  const [body, setBody] = useState("");
  const [nextAt, setNextAt] = useState(lead.next_action_at ?? "");
  const [nextLabel, setNextLabel] = useState(lead.next_action ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pickOutcome = (value: ActivityOutcome) => {
    const selected = outcome === value ? null : value;
    setOutcome(selected);
    const next = selected ? outcomeRules[selected].next : null;
    if (selected) {
      setNextAt(next ? addWorkDays(today, next.days) : "");
      setNextLabel(next?.label ?? "");
    } else {
      setNextAt(lead.next_action_at ?? "");
      setNextLabel(lead.next_action ?? "");
    }
  };

  const nextUnchanged = nextAt === (lead.next_action_at ?? "") && nextLabel === (lead.next_action ?? "");
  const empty = !outcome && !body.trim() && nextUnchanged;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (empty || saving) return;
    setSaving(true);
    try {
      await supabaseDataGateway.logActivity({
        leadId: lead.id,
        kind,
        outcome,
        body,
        status: statusAfter(lead.status, outcome),
        nextActionAt: nextAt || null,
        nextAction: nextLabel,
      });
    } catch (error) {
      setError(`Échange non enregistré : ${error instanceof Error ? error.message : (error as { message?: string })?.message ?? "réessaie."}`);
      setSaving(false);
      return;
    }
    toast.success("Échange enregistré");
    onClose();
    await onSaved();
  };

  return (
    <Dialog title="Noter un échange" subtitle={[leadName(lead), contactName(lead)].filter(Boolean).join(" · ")} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        <fieldset>
          <legend className="mb-2 text-sm text-muted">Type</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(kindLabels) as ActivityKind[]).map((value) => (
              <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)} className={chip(kind === value)}>{kindLabels[value]}</button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm text-muted">Résultat</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(outcomeRules) as ActivityOutcome[]).map((value) => (
              <button key={value} type="button" aria-pressed={outcome === value} onClick={() => pickOutcome(value)} className={chip(outcome === value)}>{outcomeRules[value].label}</button>
            ))}
          </div>
        </fieldset>
        {outcome === "not_interested" && needsManualStop(lead) && (
          <p className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning" role="alert">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" />
            La séquence d'emails tourne encore dans n8n et enverra ses relances. Arrête l'exécution{lead.campaign_execution_id ? ` ${lead.campaign_execution_id}` : ""} dans n8n.
          </p>
        )}
        <label className="block">
          <span className="mb-2 block text-sm text-muted">Note</span>
          <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={3} placeholder="Ce qui s'est dit, ce qu'il utilise aujourd'hui…" className="snap-input p-3 text-base sm:text-sm" />
        </label>
        <fieldset>
          <legend className="mb-2 text-sm text-muted">Prochaine action</legend>
          <div className="mb-2 flex flex-wrap gap-2">
            {delays.map(({ label, days }) => {
              const day = addWorkDays(today, days);
              return (
                <button key={label} type="button" aria-pressed={nextAt === day} onClick={() => { setNextAt(day); if (!nextLabel) setNextLabel("Relancer"); }} className={chip(nextAt === day)}>{label}</button>
              );
            })}
            <button type="button" aria-pressed={!nextAt} onClick={() => { setNextAt(""); setNextLabel(""); }} className={chip(!nextAt)}>Aucune</button>
          </div>
          <div className="grid gap-2 sm:grid-cols-[1fr_11rem]">
            <input aria-label="Action à faire" value={nextLabel} onChange={(event) => setNextLabel(event.target.value)} placeholder="Rappeler, envoyer le devis…" className="snap-input px-3 text-base sm:text-sm" />
            <input aria-label="Date de la prochaine action" type="date" value={nextAt} onChange={(event) => setNextAt(event.target.value)} className="snap-input px-3 text-base sm:text-sm" />
          </div>
        </fieldset>
        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={empty || saving} className="snap-button w-full disabled:opacity-50">{saving ? "Enregistrement…" : "Enregistrer"}</button>
      </form>
    </Dialog>
  );
}
