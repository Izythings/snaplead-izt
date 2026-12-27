import { useState, type FormEvent } from "react";
import { editLeadPayload, leadFormFields, newLeadPayload, toFormValues } from "../domain/leads/leadForm";
import type { Lead } from "../domain/shared/types";
import { supabaseDataGateway } from "../infrastructure/supabase/repository";
import Dialog from "./Dialog";
import { useToast } from "./StatusToast";

export default function LeadFormDialog({ lead, onClose, onSaved }: { lead?: Lead; onClose: () => void; onSaved: (id: string) => void | Promise<void> }) {
  const toast = useToast();
  const [values, setValues] = useState(() => toFormValues(lead));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Un lead importé peut n'avoir que sa raison sociale : le nom n'est exigé qu'à la création.
  const missingName = !lead && !values.nom_commercial.trim();

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (missingName || saving) return;
    setSaving(true);
    let id = lead?.id ?? "";
    try {
      if (lead) {
        const changes = editLeadPayload(lead, values);
        if (Object.keys(changes).length) await supabaseDataGateway.updateLead(lead.id, changes);
      } else {
        id = (await supabaseDataGateway.createLead(newLeadPayload(values))).id;
      }
    } catch (error) {
      setError(`Lead non enregistré : ${error instanceof Error ? error.message : (error as { message?: string })?.message ?? "réessaie."}`);
      setSaving(false);
      return;
    }
    toast.success(lead ? "Lead modifié" : "Lead ajouté");
    onClose();
    await onSaved(id);
  };

  return (
    <Dialog title={lead ? "Modifier le lead" : "Nouveau lead"} onClose={onClose}>
      <form onSubmit={save}>
        <div className="grid gap-3 sm:grid-cols-2">
          {leadFormFields.map(({ key, label, type }, index) => (
            <label key={key} className={index === 0 ? "sm:col-span-2" : ""}>
              <span className="mb-1 block text-sm text-muted">{label}</span>
              <input
                type={type}
                autoFocus={index === 0}
                value={values[key]}
                placeholder={key === "nom_commercial" ? lead?.raison_sociale ?? "" : ""}
                onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                className="snap-input px-3 text-base sm:text-sm"
              />
            </label>
          ))}
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
        <button type="submit" disabled={missingName || saving} className="snap-button mt-5 w-full disabled:opacity-50">{saving ? "Enregistrement…" : "Enregistrer"}</button>
      </form>
    </Dialog>
  );
}
