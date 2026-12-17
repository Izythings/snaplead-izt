import { useState } from "react";
import { Building2, Loader2, X } from "lucide-react";
import { createDirectoryImporter } from "../application/services/directoryImport";
import {
  DIRECTORY_DEFAULT_MAX_RESULTS,
  DIRECTORY_DEPARTEMENT_SHORTCUTS,
  DIRECTORY_NAF_PRESETS,
  splitCodes,
  summarizeDirectoryReport,
  type DirectoryImportReport,
} from "../domain/leads/directoryImport";
import { supabaseDataGateway } from "../infrastructure/supabase/repository";
import { useToast } from "./StatusToast";

const importer = createDirectoryImporter(supabaseDataGateway);
const presetCodes = DIRECTORY_NAF_PRESETS.map((preset) => preset.code);

export default function DirectoryImportModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [naf, setNaf] = useState<string[]>([...presetCodes]);
  const [extraNaf, setExtraNaf] = useState("");
  const [departements, setDepartements] = useState<string[]>([]);
  const [extraDepartements, setExtraDepartements] = useState("");
  const [recentOnly, setRecentOnly] = useState(false);
  const [maxAgeMonths, setMaxAgeMonths] = useState("12");
  const [activeOnly, setActiveOnly] = useState(true);
  const [maxResults, setMaxResults] = useState(String(DIRECTORY_DEFAULT_MAX_RESULTS));
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DirectoryImportReport | null>(null);

  const toggle = (list: string[], setList: (next: string[]) => void, code: string) =>
    setList(list.includes(code) ? list.filter((item) => item !== code) : [...list, code]);

  const toggleShortcut = (codes: readonly string[]) => {
    const allSelected = codes.every((code) => departements.includes(code));
    setDepartements(allSelected ? departements.filter((code) => !codes.includes(code)) : [...new Set([...departements, ...codes])]);
  };

  const submit = async () => {
    setError(null);
    setReport(null);
    setRunning(true);
    const outcome = await importer.run({
      naf: [...naf, ...splitCodes(extraNaf)],
      departements: [...departements, ...splitCodes(extraDepartements)],
      maxAgeMonths: recentOnly ? maxAgeMonths : "",
      activeOnly,
      maxResults,
    });
    setRunning(false);
    if (!outcome.ok) {
      setError(outcome.error);
      toast.error("Import annuaire échoué", outcome.error);
      return;
    }
    setReport(outcome.report);
    toast.success(`Import annuaire terminé : ${summarizeDirectoryReport(outcome.report)}`);
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="directory-import-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
      <div className="snap-panel max-h-[90vh] w-full max-w-2xl overflow-y-auto p-4 md:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-ember/10 text-ember"><Building2 size={20} /></span>
            <div>
              <h2 id="directory-import-title" className="font-semibold">Importer depuis l'annuaire des entreprises</h2>
              <p className="mt-1 text-sm text-muted">Source publique gratuite (API Recherche d'entreprises). Les leads sont créés non qualifiés (score N/A), sans email.</p>
            </div>
          </div>
          <button type="button" aria-label="Fermer" onClick={onClose} disabled={running} className="text-muted hover:text-foreground disabled:opacity-50"><X size={18} /></button>
        </div>

        <fieldset className="mt-5">
          <legend className="snap-label text-muted">Codes NAF</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {DIRECTORY_NAF_PRESETS.map((preset) => (
              <label key={preset.code} className="flex items-start gap-2 rounded-lg border border-border bg-muted-surface/30 p-3 text-sm">
                <input type="checkbox" checked={naf.includes(preset.code)} onChange={() => toggle(naf, setNaf, preset.code)} className="mt-1" />
                <span><span className="block font-semibold">{preset.code}</span><span className="text-xs text-muted">{preset.label}</span></span>
              </label>
            ))}
          </div>
          <input aria-label="Autres codes NAF" value={extraNaf} onChange={(event) => setExtraNaf(event.target.value)} placeholder="Autres codes NAF, séparés par une virgule (ex. 43.29A)" className="snap-input mt-2 w-full px-3 text-sm" />
        </fieldset>

        <fieldset className="mt-5">
          <legend className="snap-label text-muted">Départements</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {DIRECTORY_DEPARTEMENT_SHORTCUTS.map((shortcut) => {
              const active = shortcut.departements.every((code) => departements.includes(code));
              return (
                <button key={shortcut.label} type="button" aria-pressed={active} onClick={() => toggleShortcut(shortcut.departements)} className={`rounded-full border px-3 py-1.5 text-sm ${active ? "border-ember bg-ember/10 font-semibold text-ember" : "border-border text-muted hover:border-ember/40"}`}>
                  {shortcut.label}
                </button>
              );
            })}
          </div>
          <input aria-label="Autres départements" value={extraDepartements} onChange={(event) => setExtraDepartements(event.target.value)} placeholder="Autres départements, séparés par une virgule (ex. 13, 2A)" className="snap-input mt-2 w-full px-3 text-sm" />
          {departements.length > 0 && <p className="mt-1 text-xs text-muted">Sélection : {departements.join(", ")}</p>}
        </fieldset>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={activeOnly} onChange={(event) => setActiveOnly(event.target.checked)} />
            Établissements actifs seulement
          </label>
          <label className="text-sm">
            <span className="block text-xs text-muted">Plafond de nouveaux leads</span>
            <input type="number" min={1} max={2000} value={maxResults} onChange={(event) => setMaxResults(event.target.value)} className="snap-input mt-1 w-full px-3" />
          </label>
          <div className="text-sm sm:col-span-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={recentOnly} onChange={(event) => setRecentOnly(event.target.checked)} />
              Créées depuis moins de
              <input aria-label="Nombre de mois" type="number" min={1} max={600} value={maxAgeMonths} disabled={!recentOnly} onChange={(event) => setMaxAgeMonths(event.target.value)} className="snap-input w-20 px-2 disabled:opacity-50" />
              mois
            </label>
          </div>
        </div>

        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

        {report && (
          <div className="mt-4 rounded-lg border border-border bg-secondary/40 p-3 text-sm" aria-live="polite">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div><div className="text-xl font-semibold">{report.found}</div><div className="text-xs text-muted">Trouvées</div></div>
              <div><div className="text-xl font-semibold">{report.created}</div><div className="text-xs text-muted">Créées</div></div>
              <div><div className="text-xl font-semibold">{report.alreadyPresent}</div><div className="text-xs text-muted">Déjà présentes</div></div>
              <div><div className="text-xl font-semibold">{report.ignored}</div><div className="text-xs text-muted">Ignorées</div></div>
            </div>
            {Object.keys(report.ignoredReasons).length > 0 && (
              <ul className="mt-2 text-xs text-muted">
                {Object.entries(report.ignoredReasons).map(([reason, count]) => <li key={reason}>{count} × {reason}</li>)}
              </ul>
            )}
            {report.truncated && <p className="mt-2 text-xs text-muted">Plafond atteint avant la fin des résultats{report.totalAvailable !== null ? ` (${report.totalAvailable} au total côté annuaire)` : ""}. Relancez pour continuer : les entreprises déjà importées sont ignorées.</p>}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={running} className="rounded-lg border border-border px-4 py-2 text-sm disabled:opacity-50">{report ? "Fermer" : "Annuler"}</button>
          <button type="button" onClick={() => void submit()} disabled={running} className="snap-button disabled:opacity-50">
            {running ? <Loader2 size={16} className="animate-spin" /> : <Building2 size={16} />}{running ? "Import en cours…" : "Lancer l'import"}
          </button>
        </div>
      </div>
    </div>
  );
}
