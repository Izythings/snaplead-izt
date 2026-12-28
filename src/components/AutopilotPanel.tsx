import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { autopilotStatus, autopilotTrades, parseDepartements, type AutopilotChanges, type AutopilotPreview, type AutopilotState } from "../domain/leads/autopilot";
import { supabaseDataGateway } from "../infrastructure/supabase/repository";
import Dialog from "./Dialog";
import { useToast } from "./StatusToast";

const dotClass = { on: "bg-success", off: "bg-muted", warning: "bg-warning" };

const useAutopilot = () => {
  const [state, setState] = useState<AutopilotState | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setState(await supabaseDataGateway.fetchAutopilot());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { state, failed, load };
};

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? "s" : ""}`;

/** Ligne d'état sur l'accueil. Muette si la migration n'est pas passée. */
export function AutopilotStrip() {
  const { state } = useAutopilot();
  if (!state) return null;
  const status = autopilotStatus(state.settings, new Date());
  const { written, followedUp, replies } = state.week;
  return (
    <section aria-label="Pilote automatique" className="snap-panel mb-7 flex flex-wrap items-center justify-between gap-3 p-4">
      <div className="min-w-0">
        <p className="flex items-center gap-2 font-semibold"><span className={`h-2 w-2 shrink-0 rounded-full ${dotClass[status.tone]}`} aria-hidden="true" />Pilote automatique</p>
        <p className={`mt-1 text-sm ${status.tone === "warning" ? "text-warning" : "text-muted"}`}>{status.label}</p>
      </div>
      <p className="text-sm text-muted">7 derniers jours : {plural(written, "premier")} {written > 1 ? "mails" : "mail"}, {plural(followedUp, "relance")}, {plural(replies, "réponse")}</p>
      <Link to="/settings" className="snap-button-secondary">Régler</Link>
    </section>
  );
}

export default function AutopilotPanel() {
  const { state, failed, load } = useAutopilot();
  const toast = useToast();
  const [naf, setNaf] = useState<string[]>([]);
  const [departements, setDepartements] = useState("");
  const [dailyNew, setDailyNew] = useState("10");
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [preview, setPreview] = useState<AutopilotPreview | null>(null);

  useEffect(() => {
    if (!state) return;
    setNaf(state.settings.naf);
    setDepartements(state.settings.departements.join(", "));
    setDailyNew(String(state.settings.daily_new));
  }, [state]);

  if (failed) return <section className="snap-panel mb-6 p-5"><h2 className="font-semibold">Pilote automatique</h2><p className="mt-1 text-sm text-muted">Indisponible. La migration 012 n'est peut-être pas passée.</p></section>;
  if (!state) return null;

  const { settings } = state;
  const status = autopilotStatus(settings, new Date());
  const zones = parseDepartements(departements);
  const daily = Number(dailyNew);
  const valid = naf.length > 0 && zones !== null && Number.isInteger(daily) && daily >= 1 && daily <= 30;

  const update = async (changes: AutopilotChanges, message: string) => {
    setBusy(true);
    try {
      await supabaseDataGateway.updateAutopilot(settings.user_id, changes);
      toast.success(message);
      await load();
    } catch (error) {
      toast.error("Réglage non enregistré", error);
    } finally {
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (valid && zones) void update({ naf, departements: zones, daily_new: daily }, "Cible enregistrée");
  };

  const writeExample = async () => {
    setWriting(true);
    try {
      setPreview(await supabaseDataGateway.previewAutopilot());
    } catch (error) {
      toast.error("Exemple non rédigé", error);
    } finally {
      setWriting(false);
    }
  };

  const running = settings.enabled && !settings.paused_reason;

  return (
    <section className="snap-panel mb-6 p-4 md:p-5" aria-label="Pilote automatique">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-xl">
          <h2 className="text-lg">Pilote automatique</h2>
          <p className={`mt-1 flex items-center gap-2 text-sm ${status.tone === "warning" ? "text-warning" : "text-muted"}`}><span className={`h-2 w-2 shrink-0 rounded-full ${dotClass[status.tone]}`} aria-hidden="true" />{status.label}</p>
          <p className="mt-3 text-sm leading-6 text-muted">Il cherche des entreprises, leur écrit, les relance deux fois et s'arrête dès qu'elles répondent. Tu reçois les réponses et les appels conseillés sur Telegram.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={writing} onClick={writeExample} className="snap-button-secondary disabled:opacity-50">{writing ? "Rédaction…" : "Voir un exemple"}</button>
          {running
            ? <button type="button" disabled={busy} onClick={() => update({ enabled: false }, "Pilote arrêté. Plus aucun mail ne part.")} className="snap-button-secondary disabled:opacity-50">Arrêter</button>
            : <button type="button" disabled={busy} onClick={() => update({ enabled: true, paused_reason: null }, "Pilote en marche")} className="snap-button disabled:opacity-50">{settings.enabled ? "Reprendre" : "Mettre en marche"}</button>}
        </div>
      </div>

      <form onSubmit={save} className="mt-5 grid gap-4 border-t border-border pt-5 md:grid-cols-[1.3fr_1.3fr_8rem_auto] md:items-end">
        <fieldset>
          <legend className="mb-2 text-sm text-muted">Métiers</legend>
          <div className="space-y-1">
            {autopilotTrades.map(({ code, label }) => (
              <label key={code} className="flex min-h-9 items-center gap-2 text-sm">
                <input type="checkbox" checked={naf.includes(code)} onChange={() => setNaf((current) => (current.includes(code) ? current.filter((item) => item !== code) : [...current, code]))} className="h-4 w-4 accent-[oklch(var(--ember))]" />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <label>
          <span className="mb-2 block text-sm text-muted">Départements</span>
          <input value={departements} onChange={(event) => setDepartements(event.target.value)} aria-invalid={zones === null} className="snap-input px-3 text-base sm:text-sm" />
          <span className={`mt-1 block text-xs ${zones === null ? "text-destructive" : "text-muted"}`}>{zones === null ? "Numéros séparés par des virgules : 75, 2A, 971" : `${zones.length} département${zones.length > 1 ? "s" : ""}`}</span>
        </label>
        <label>
          <span className="mb-2 block text-sm text-muted">Nouveaux par jour</span>
          <input type="number" min={1} max={30} value={dailyNew} onChange={(event) => setDailyNew(event.target.value)} className="snap-input px-3 text-base sm:text-sm" />
          <span className="mt-1 block text-xs text-muted">5 la première semaine</span>
        </label>
        <button type="submit" disabled={!valid || busy} className="snap-button-secondary disabled:opacity-50 md:mb-5">Enregistrer</button>
      </form>

      {preview && (
        <Dialog title={preview.subject} subtitle={`Exemple pour ${preview.company}. Rien n'est envoyé.`} onClose={() => setPreview(null)}>
          {!preview.personalized && <p className="mb-4 text-sm text-warning">Version de secours : le site n'a pas donné de détail exploitable.</p>}
          <div className="space-y-5">
            {[...preview.messages, preview.call].map((text, index) => (
              <section key={index}>
                <h3 className="mb-1 text-sm">{["Premier mail", "Relance 1", "Relance 2", "Si tu l'appelles"][index]}</h3>
                <p className="whitespace-pre-wrap text-sm leading-6 text-muted">{text}</p>
              </section>
            ))}
          </div>
        </Dialog>
      )}
    </section>
  );
}
