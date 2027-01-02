import { emailSourceLabels, emailStatusLabels, isPhoneOnly } from "../domain/leads/emailStatus";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Archive, ArrowLeft, ExternalLink, FileDown, Mail, PencilLine, Phone, Sparkles, SquarePen, TriangleAlert, Users } from "lucide-react";
import ContactCard from "../components/ContactCard";
import CampaignBadge from "../components/CampaignBadge";
import LeadFormDialog from "../components/LeadFormDialog";
import LogActivityDialog from "../components/LogActivityDialog";
import StatusBadge from "../components/StatusBadge";
import LeadCard from "../components/LeadCard";
import ScriptDisplay from "../components/ScriptDisplay";
import { useToast } from "../components/StatusToast";
import { createLeadActions } from "../application/services/leadActions";
import { contactName, contactQualification, rankContacts } from "../domain/leads/contact";
import { formatDueDay, isClosed, needsManualStop, kindLabels, outcomeRules, toDay } from "../domain/leads/followUp";
import { activityOf, formatLeadDate, leadName, phoneHref, websiteHref } from "../domain/leads/lead";
import { relevanceFactors } from "../domain/leads/relevance";
import type { Lead, LeadActivity, LeadWithCapture } from "../domain/shared/types";
import { downloadCsv, leadsToCsv } from "../infrastructure/browser/csv";
import { supabaseDataGateway } from "../infrastructure/supabase/repository";

const Row = ({ label, value }: { label: string; value?: React.ReactNode }) =>
  value ? (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right">{value}</dd>
    </div>
  ) : null;

const Score = ({ label, score, onOpen }: { label: string; score: number | null; onOpen?: () => void }) => {
  const value = <span className={`mono text-lg font-semibold ${score === null ? "text-muted" : "text-foreground"}`}>{score === null ? "N/A" : `${Math.round(score * 100)}/100`}</span>;
  const className = "flex min-h-11 w-full items-center justify-between gap-3 text-sm text-muted";
  return onOpen ? <button type="button" onClick={onOpen} className={`${className} hover:text-foreground`}><span className="underline decoration-dotted underline-offset-4">{label}</span>{value}</button> : <div className={className}><span>{label}</span>{value}</div>;
};

const sourceLabels: Record<string, string> = { csv_import: "Import CSV", directory_import: "Annuaire des entreprises", manual: "Saisie manuelle" };

const scoreFactors = (lead: LeadWithCapture) => [
  { label: "SIREN identifié", weight: 0.4, hit: Boolean(lead.siren) },
  { label: "Téléphone extrait", weight: 0.3, hit: Boolean(lead.telephone) },
  { label: "Nom commercial / raison sociale", weight: 0.2, hit: Boolean(lead.nom_commercial || lead.raison_sociale) },
  { label: "Site web détecté", weight: 0.2, hit: Boolean(lead.site_web) },
  { label: "Ville ou département cohérent", weight: 0.1, hit: Boolean(lead.ville || lead.departement || lead.captures?.exif_city) },
  { label: "NAF disponible", weight: 0.1, hit: Boolean(lead.code_naf) },
  { label: "GPS / contexte terrain", weight: 0.05, hit: Boolean(lead.captures?.exif_lat && lead.captures?.exif_lng) },
];

const ScoreDetails = ({ lead, onClose }: { lead: LeadWithCapture; onClose: () => void }) => {
  const factors = scoreFactors(lead);
  const pct = Math.round((lead.confidence_score ?? 0) * 100);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 px-4 backdrop-blur-sm" onClick={onClose} role="presentation">
      <div className="snap-panel max-h-[86vh] w-full max-w-xl overflow-auto p-5 shadow-[var(--shadow-elegant)]" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="confidence-dialog-title">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <div className="snap-label text-brick">Justification du scoring</div>
            <h2 id="confidence-dialog-title" className="mt-1 text-2xl">{pct}/100</h2>
          </div>
          <button onClick={onClose} className="snap-button-secondary px-3 py-1.5 text-sm">Fermer</button>
        </div>
        <p className="mb-4 text-sm text-muted">
          Score calculé à partir des signaux disponibles après extraction photo, Sirene et Pappers. Les poids affichés suivent la grille de confiance du cahier des charges.
        </p>
        <div className="space-y-2">
          {factors.map((factor) => (
            <div key={factor.label} className="flex items-center gap-3 rounded border p-3" style={{ borderColor: "var(--c-line)", background: factor.hit ? "var(--c-panel)" : "var(--c-panelAlt)" }}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: factor.hit ? "var(--c-confirm)" : "var(--c-inkFaint)" }} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{factor.label}</div>
                <div className="text-xs text-muted">{factor.hit ? "Signal présent" : "Signal absent ou non confirmé"}</div>
              </div>
              <div className="mono text-xs text-muted">+{factor.weight.toFixed(2)}</div>
            </div>
          ))}
        </div>
        {lead.source_matching && <div className="mt-4 text-sm text-muted">Source matching : {lead.source_matching}</div>}
      </div>
    </div>
  );
};

const RelevanceDetails = ({ lead, onClose }: { lead: LeadWithCapture; onClose: () => void }) => {
  const factors = relevanceFactors(lead);
  const pct = lead.company_qualification_score === null ? null : Math.round(lead.company_qualification_score * 100);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-background/80 px-4 backdrop-blur-sm" onClick={onClose} role="presentation">
      <div className="snap-panel max-h-[86vh] w-full max-w-xl overflow-auto p-5 shadow-[var(--shadow-elegant)]" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="relevance-dialog-title">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <div className="snap-label text-brick">Pertinence commerciale</div>
            <h2 id="relevance-dialog-title" className="mt-1 text-2xl">{pct === null ? "N/A" : `${pct}/100`}</h2>
          </div>
          <button onClick={onClose} className="snap-button-secondary px-3 py-1.5 text-sm">Fermer</button>
        </div>
        <p className="mb-4 text-sm text-muted">
          {pct === null ? "Ce lead n'a pas encore été qualifié." : "Score orienté prospection KarayCRM. Il mesure l'intérêt commercial du lead."}
        </p>
        <div className="space-y-2">
          {factors.map((factor) => (
            <div key={factor.label} className="flex items-center gap-3 rounded border p-3" style={{ borderColor: "var(--c-line)", background: factor.score >= 0.7 ? "var(--c-panel)" : "var(--c-panelAlt)" }}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: factor.score >= 0.7 ? "var(--c-confirm)" : factor.score >= 0.4 ? "var(--c-warn)" : "var(--c-alert)" }} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{factor.label}</div>
                <div className="text-xs text-muted">{factor.detail}</div>
              </div>
              <div className="mono text-xs text-muted">{Math.round(factor.score * 100)}% · {Math.round(factor.weight * 100)}%</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const leadActions = createLeadActions(supabaseDataGateway);

export default function LeadDetail() {
  const { id } = useParams();
  const [lead, setLead] = useState<LeadWithCapture | null>(null);
  const [confreres, setConfreres] = useState<LeadWithCapture[]>([]);
  const [contacts, setContacts] = useState<LeadWithCapture[]>([]);
  const [notes, setNotes] = useState("");
  const [activities, setActivities] = useState<LeadActivity[]>([]);
  const [logging, setLogging] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scoreOpen, setScoreOpen] = useState(false);
  const [relevanceOpen, setRelevanceOpen] = useState(false);
  const [qualificationMenuOpen, setQualificationMenuOpen] = useState(false);
  const toast = useToast();

  const load = async () => {
    if (!id) return;
    try {
      const { lead: nextLead, confreres: nextConfreres, contacts: nextContacts } = await supabaseDataGateway.fetchLeadDetail(id);
      setLead(nextLead);
      setNotes(nextLead?.notes ?? "");
      setConfreres(nextConfreres);
      setContacts(rankContacts(nextContacts));
    } catch (error) {
      toast.error("Chargement lead échoué", error);
    }
    try {
      setActivities(await supabaseDataGateway.fetchActivities(id));
    } catch (error) {
      toast.error("Historique indisponible", error);
    }
  };

  useEffect(() => {
    void load();
  }, [id]);

  useEffect(() => {
    const closeDialogs = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setScoreOpen(false);
        setRelevanceOpen(false);
      }
    };
    window.addEventListener("keydown", closeDialogs);
    return () => window.removeEventListener("keydown", closeDialogs);
  }, []);

  const updateLead = async (payload: Partial<Lead>) => {
    if (!lead) return;
    try {
      await leadActions.updateLead(lead.id, payload);
    } catch (error) {
      toast.error("Mise à jour lead échouée", error instanceof Error ? error.message : String(error));
      return;
    }
    toast.success("Lead mis à jour");
    await load();
  };

  const searchConfreres = async () => {
    if (!lead) return;
    setBusy(true);
    try {
      const data = await leadActions.searchConfreres(lead.id);
      toast.success(`${data?.created ?? 0} confrère(s) ajouté(s)`);
    } catch (error) {
      toast.error("Recherche confrères échouée", error instanceof Error ? error.message : String(error));
    }
    await load();
    setBusy(false);
  };

  const qualify = async (scope: "lead" | "contacts" | "both") => {
    if (!lead) return;
    setBusy(true);
    setQualificationMenuOpen(false);
    try {
      await leadActions.qualifyLeads([lead.id], scope);
      toast.success("Qualification terminée");
      await load();
    } catch (error) {
      toast.error("Qualification échouée", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  if (!lead) return <div>Chargement</div>;
  const all = [lead, ...contacts.filter((contact) => contact.id !== lead.id), ...confreres];
  const qualification = contactQualification(lead);
  const primaryDecisionMaker = contacts.find((contact) => contactQualification(contact).role === "Décideur");
  const operationalSponsor = contacts.find((contact) => contactQualification(contact).role === "Sponsor opérationnel");
  const financialInfluencer = contacts.find((contact) => {
    const title = (contact.contact_job_title ?? "").toLowerCase();
    return title.includes("financial") || title.includes("financier") || title.includes("administratif") || title.includes("daf");
  });

  const today = toDay(new Date());
  const place = lead.adresse_siege || lead.adresse || [lead.ville, lead.departement].filter(Boolean).join(" · ");
  const site = lead.site_web || lead.website_url;
  const hasContact = Boolean(lead.contact_first_name || lead.contact_last_name || lead.dirigeant);
  const emailNote = lead.email && lead.email_status && lead.email_status !== "unchecked" ? emailStatusLabels[lead.email_status] : null;

  return (
    <div>
      <Link to="/leads" className="mb-3 hidden min-h-9 items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground md:inline-flex"><ArrowLeft size={16} />Leads</Link>

      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-xl leading-tight md:text-[30px]">{leadName(lead)}</h1>
          <StatusBadge status={lead.status} />
        </div>
        <p className="mt-2 text-sm text-muted md:text-base">
          {[hasContact && [contactName(lead), lead.contact_job_title].filter(Boolean).join(", "), activityOf(lead), lead.ville].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <button type="button" onClick={() => setLogging(true)} className="snap-button"><PencilLine size={16} />Noter un échange</button>
          {lead.telephone && <a href={phoneHref(lead.telephone)} className="snap-button-secondary"><Phone size={16} />Appeler</a>}
          {lead.email && <a href={`mailto:${lead.email}`} className="snap-button-secondary"><Mail size={16} />Écrire</a>}
          <button type="button" onClick={() => setEditing(true)} className="snap-button-secondary"><SquarePen size={16} />Modifier</button>
          {!isClosed(lead) && <button type="button" onClick={() => updateLead({ status: "archived", next_action_at: null, next_action: null })} className="snap-button-secondary"><Archive size={16} />Écarter</button>}
          {lead.status === "archived" && <button type="button" onClick={() => updateLead({ status: lead.email || lead.telephone ? "actionable" : "identified" })} className="snap-button-secondary">Remettre à contacter</button>}
        </div>
      </header>

      {isClosed(lead) && needsManualStop(lead) && (
        <p className="mb-6 flex gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning" role="alert">
          <TriangleAlert size={18} className="mt-0.5 shrink-0" />
          La séquence d'emails tourne encore dans n8n et enverra ses relances. Arrête l'exécution{lead.campaign_execution_id ? ` ${lead.campaign_execution_id}` : ""} dans n8n.
        </p>
      )}

      {lead.autopilot_state === "review" && !lead.autopilot_confirmed && (
        <section className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm" aria-label="À vérifier">
          <p className="flex min-w-0 max-w-2xl gap-2 text-warning"><TriangleAlert size={18} className="mt-0.5 shrink-0" />À vérifier : le pilote n'écrit pas à cette entreprise tant que tu n'as pas confirmé qu'elle est la bonne et qu'elle exerce un métier cible. Corrige la fiche si besoin.</p>
          <button type="button" onClick={() => updateLead({ autopilot_confirmed: true, autopilot_state: null })} className="snap-button-secondary">Confirmer, le pilote peut écrire</button>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <section className="snap-panel flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Prochaine action">
            <div>
              <h2 className="text-sm font-normal text-muted">Prochaine action</h2>
              <p className="mt-1 font-semibold">
                {lead.next_action_at ? <>{lead.next_action || "Relancer"} · <span className={lead.next_action_at < today ? "text-destructive" : ""}>{formatDueDay(lead.next_action_at, today)}</span></> : "Aucune"}
              </p>
            </div>
            <button type="button" onClick={() => setLogging(true)} className="snap-button-secondary">{lead.next_action_at ? "Changer" : "Planifier"}</button>
          </section>

          <section aria-label="Historique">
            <h2 className="mb-2 text-lg">Historique</h2>
            <ol className="snap-panel divide-y divide-border">
              {activities.map((activity) => (
                <li key={activity.id} className="p-4 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-semibold">{[kindLabels[activity.kind], activity.outcome && outcomeRules[activity.outcome].label].filter(Boolean).join(" · ")}</span>
                    <time dateTime={activity.created_at} className="text-muted">{new Date(activity.created_at).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time>
                  </div>
                  {activity.body && <p className="mt-1 whitespace-pre-wrap leading-6">{activity.body}</p>}
                </li>
              ))}
              <li className="flex flex-wrap items-baseline justify-between gap-x-3 p-4 text-sm text-muted"><span>Lead ajouté</span><time dateTime={lead.created_at}>{formatLeadDate(lead.created_at)}</time></li>
            </ol>
          </section>

          <section>
            <label htmlFor="lead-notes" className="mb-2 block font-display text-lg font-semibold">À retenir</label>
            <textarea id="lead-notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Outil actuel, taille d'équipe, contexte…" className="snap-input min-h-24 p-3 text-base sm:text-sm" />
            {notes !== (lead.notes ?? "") && <button type="button" onClick={() => updateLead({ notes })} className="snap-button-secondary mt-2">Enregistrer</button>}
          </section>

          {(lead.resume_business || lead.angle_approche) && (
            <section>
              <h2 className="mb-2 text-lg">Synthèse</h2>
              {lead.resume_business && <p className="max-w-prose leading-7">{lead.resume_business}</p>}
              {lead.angle_approche && <p className="mt-3 max-w-prose leading-7"><span className="text-muted">Angle : </span>{lead.angle_approche}</p>}
            </section>
          )}

          {(lead.script_appel || lead.email_prospection) && (
            <section>
              <h2 className="mb-2 text-lg">Scripts</h2>
              <div className="grid gap-4 xl:grid-cols-2">
                {lead.script_appel && <ScriptDisplay title="Script d'appel · 30 s" content={lead.script_appel} />}
                {lead.email_prospection && <ScriptDisplay title="Email de prise de contact" content={lead.email_prospection} />}
              </div>
            </section>
          )}

          {contacts.length > 1 && (
            <section>
              <h2 className="mb-2 text-lg">{contacts.length} contacts dans l'entreprise</h2>
              {(primaryDecisionMaker || operationalSponsor) && (
                <p className="mb-3 text-sm leading-6 text-muted">
                  {primaryDecisionMaker && <>Décision : <strong className="text-foreground">{contactName(primaryDecisionMaker)}</strong>. </>}
                  {operationalSponsor && <>Validation terrain : <strong className="text-foreground">{contactName(operationalSponsor)}</strong>. </>}
                  {financialInfluencer && financialInfluencer.id !== primaryDecisionMaker?.id && <>Validation administrative : <strong className="text-foreground">{contactName(financialInfluencer)}</strong>.</>}
                </p>
              )}
              <div className="grid gap-3 xl:grid-cols-2">
                {contacts.map((contact) => <ContactCard key={contact.id} contact={contact} selected={contact.id === lead.id} />)}
              </div>
            </section>
          )}

          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg">Entreprises similaires</h2>
              <button type="button" disabled={busy} onClick={searchConfreres} className="snap-button-secondary disabled:opacity-50"><Users size={16} />Rechercher (Pappers)</button>
            </div>
            {confreres.length > 0
              ? <div className="grid gap-3 xl:grid-cols-2">{confreres.map((peer, index) => <LeadCard key={peer.id} lead={peer} index={index} />)}</div>
              : <p className="text-sm text-muted">Même code NAF, même département. Aucune recherche lancée.</p>}
          </section>
        </div>

        <aside className="space-y-4">
          <section className="snap-panel p-4">
            <h2 className="mb-1 text-base">Coordonnées</h2>
            <dl className="divide-y divide-border">
              <Row label="Téléphone" value={lead.telephone && <a href={phoneHref(lead.telephone)} className="mono hover:text-ember">{lead.telephone}</a>} />
              <Row label="Email" value={lead.email ? <><a href={`mailto:${lead.email}`} className="break-all hover:text-ember">{lead.email}</a>{emailNote && <span className={`block text-xs ${lead.email_status === "valid" ? "text-success" : "text-destructive"}`}>{emailNote}</span>}</> : isPhoneOnly(lead) ? emailStatusLabels.not_found : null} />
              <Row label="Source email" value={lead.email && lead.email_source ? lead.email_source_url ? <a href={lead.email_source_url} target="_blank" rel="noreferrer" className="hover:text-ember">{emailSourceLabels[lead.email_source]}</a> : emailSourceLabels[lead.email_source] : null} />
              <Row label="Site" value={site && <a href={websiteHref(site)} target="_blank" rel="noreferrer" className="break-all hover:text-ember">{site}</a>} />
              <Row label="LinkedIn" value={lead.contact_linkedin && <a href={websiteHref(lead.contact_linkedin)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ember">Profil<ExternalLink size={13} /></a>} />
              <Row label="Adresse" value={place} />
            </dl>
            {!lead.telephone && !lead.email && !site && !place && <p className="text-sm text-muted">Aucune. Ajoute-les avec « Modifier ».</p>}
          </section>

          <section className="snap-panel p-4">
            <h2 className="mb-1 text-base">Entreprise</h2>
            <dl className="divide-y divide-border">
              <Row label="Raison sociale" value={lead.raison_sociale} />
              <Row label="Dirigeant" value={lead.dirigeant} />
              <Row label="Effectif" value={lead.effectif} />
              <Row label="Chiffre d'affaires" value={lead.chiffre_affaires} />
              <Row label="Création" value={lead.date_creation} />
              <Row label="NAF" value={lead.code_naf} />
              <Row label="SIREN" value={lead.siren && <span className="mono">{lead.siren}</span>} />
              <Row label="SIRET" value={lead.siret && <span className="mono">{lead.siret}</span>} />
              <Row label="Origine" value={lead.source_matching && (sourceLabels[lead.source_matching] ?? lead.source_matching)} />
            </dl>
          </section>

          <section className="snap-panel p-4">
            <h2 className="mb-1 text-base">Qualification</h2>
            <Score label="Pertinence" score={lead.company_qualification_score} onOpen={() => setRelevanceOpen(true)} />
            <Score label="Contact" score={lead.contact_qualification_score} />
            <Score label="Identification" score={lead.confidence_score} onOpen={() => setScoreOpen(true)} />
            {lead.contact_qualification_score !== null && <p className="mb-3 text-sm text-muted">{qualification.role} · {qualification.reason}</p>}
            <div className="relative mt-2">
              <button type="button" disabled={busy} aria-expanded={qualificationMenuOpen} onClick={() => setQualificationMenuOpen((open) => !open)} className="snap-button-secondary w-full disabled:opacity-50"><Sparkles size={16} />Qualifier</button>
              {qualificationMenuOpen && (
                <div className="absolute inset-x-0 top-full z-20 mt-2 rounded-lg border border-border bg-popover p-2 shadow-[var(--shadow-elegant)]">
                  <button type="button" onClick={() => qualify("lead")} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Lead uniquement</button>
                  <button type="button" onClick={() => qualify("contacts")} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Contacts uniquement</button>
                  <button type="button" onClick={() => qualify("both")} className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-accent">Lead et contacts</button>
                </div>
              )}
            </div>
          </section>

          <section className="snap-panel p-4">
            <div className="flex items-center justify-between gap-3"><h2 className="text-base">Campagne</h2><CampaignBadge status={lead.campaign_status ?? "not_started"} /></div>
            {lead.campaign_last_event_at && <p className="mt-2 text-sm text-muted">Dernier événement : {formatLeadDate(lead.campaign_last_event_at)}</p>}
            {lead.campaign_error && <p className="mt-2 break-words text-sm text-destructive">{lead.campaign_error}</p>}
          </section>

          <button type="button" onClick={() => downloadCsv("scovio-lead.csv", leadsToCsv(all))} className="snap-button-secondary w-full"><FileDown size={16} />Exporter en CSV</button>
        </aside>
      </div>
      {logging && <LogActivityDialog lead={lead} onClose={() => setLogging(false)} onSaved={load} />}
      {editing && <LeadFormDialog lead={lead} onClose={() => setEditing(false)} onSaved={load} />}
      {scoreOpen && <ScoreDetails lead={lead} onClose={() => setScoreOpen(false)} />}
      {relevanceOpen && <RelevanceDetails lead={lead} onClose={() => setRelevanceOpen(false)} />}
    </div>
  );
}
