import { adminClient, authenticatedAccount, AuthenticationError, callClaude, extractJson } from "../_shared/api.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { crawlPages } from "../_shared/crawl.ts";
import { importDirectory } from "../_shared/directory-import.ts";
import {
  addBusinessDays,
  buildDigest,
  buildDraftPrompt,
  buildGmailSend,
  buildReplyPrompt,
  composeEmail,
  dailyNewLimit,
  DELAY_AFTER_STEP,
  draftProblem,
  fallbackDraft,
  htmlToText,
  inSendWindow,
  obviousReplyKind,
  parisDay,
  parisDayStart,
  parseGmailMessage,
  readableName,
  replyNotification,
  toReplyKind,
  type Draft,
  type ProspectFacts,
  type ReplyKind,
} from "../_shared/outreach.ts";
import { qualifyCompany, qualifyContact } from "../_shared/qualification.ts";
import { callFirstRelease, departementOf, matchExclusion, REQUIRED_UNANSWERED_CALLS, screenProspect, sequenceStopReason, unansweredCalls, type Exclusion } from "../_shared/screening.ts";
import { fetchWithJwtRetry } from "./jwt-retry.ts";

type Db = ReturnType<typeof adminClient>;
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

const MIN_COMPANY_SCORE = 0.8;
const CALL_SCORE = 0.95;
const MAX_CALLS_PER_DIGEST = 3;
/** Google Places offre 1 000 recherches par mois. On s'arrête avant. */
const PLACES_MONTHLY_CAP = 900;
const DAILY_TOTAL_CAP = 40;
const POOL_MINIMUM = 30;
const IMPORT_BATCH = 150;
/** 1 à 19 salariés : la cible de KarayCRM. */
const TARGET_STAFF_CODES = ["01", "02", "03", "11"];
const WORK_BUDGET_MS = 45_000;
/** Pas d'envoi si les réponses n'ont pas été relevées récemment : on relancerait quelqu'un qui a déjà répondu. */
const INBOUND_FRESHNESS_MS = 45 * 60_000;

const OPEN_STATUSES = ["identified", "enriched", "actionable"];
const CLOSED_STATUSES = ["won", "lost", "archived"];

const must = <T>({ data, error }: { data: T; error: unknown }): T => {
  if (error) throw error;
  return data;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : (error as { message?: string })?.message ?? String(error)).slice(0, 300);

const updateSettings = async (db: Db, userId: string, changes: Row) => {
  must(await db.from("autopilot_settings").update(changes).eq("user_id", userId).select("user_id"));
};

const updateLead = async (db: Db, leadId: string, changes: Row) => {
  must(await db.from("leads").update(changes).eq("id", leadId).select("id"));
};

const logActivity = async (db: Db, lead: Row, body: string, outcome: string | null = null) => {
  must(await db.from("lead_activities").insert({ lead_id: lead.id, user_id: lead.user_id, author_id: null, kind: "email", outcome, body }).select("id"));
};

const callFunction = async (name: string, leadId: string): Promise<Row> => {
  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
    body: JSON.stringify({ lead_id: leadId }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.lead) throw new Error(`${name} : ${data.error ?? `HTTP ${response.status}`}`);
  return data.lead;
};

/** Relue à chaque contrôle : une exclusion ajoutée entre deux relances doit compter tout de suite. */
const loadExclusions = async (db: Db, userId: string): Promise<Exclusion[]> =>
  (must(await db.from("outreach_exclusions").select("label, siren, telephone").eq("user_id", userId)) ?? []) as Exclusion[];

const unansweredFor = async (db: Db, leadId: string) =>
  unansweredCalls((must(await db.from("lead_activities").select("kind, outcome").eq("lead_id", leadId).eq("kind", "call")) ?? []) as Row[] as Array<{ kind: string; outcome: string | null }>);

// --- Rédaction ---------------------------------------------------------------------------------

const writeDraft = async (lead: Row): Promise<Draft> => {
  const facts: ProspectFacts = {
    company: readableName(lead.nom_commercial || lead.raison_sociale) || "votre entreprise",
    trade: lead.libelle_naf || lead.activite,
    city: readableName(lead.ville),
    staff: lead.effectif,
    googleReviews: lead.gbp_review_count,
    googleRating: lead.gbp_rating,
  };
  const website = lead.website_url || lead.site_web;
  const pages = website ? await crawlPages(website) : [];
  const siteText = pages.map((page) => htmlToText(page.html)).join("\n").slice(0, 9000);
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const draft = extractJson(await callClaude([{ type: "text", text: buildDraftPrompt(facts, siteText, feedback) }], 2500)) as Draft;
    const problem = draftProblem(draft, siteText.slice(0, 7000));
    if (!problem) return draft;
    feedback = problem;
  }
  return fallbackDraft(facts);
};

// --- Choix du prochain prospect ----------------------------------------------------------------

const siblingsOf = async (db: Db, lead: Row): Promise<Row[]> => {
  const rows: Row[] = [];
  for (const column of ["source_external_id", "siren"]) {
    if (!lead[column]) continue;
    rows.push(...must(await db.from("leads").select("id, status, autopilot_state, email").eq("user_id", lead.user_id).eq(column, lead[column]).neq("id", lead.id)) ?? []);
  }
  return rows;
};

const refillPool = async (db: Db, settings: Row) => {
  // HEAD masque le corps des erreurs PostgREST. GET limité conserve le décompte exact.
  const { count, error } = await db.from("leads").select("id", { count: "exact" }).limit(1)
    .eq("user_id", settings.user_id).is("autopilot_state", null).in("status", OPEN_STATUSES);
  if (error) throw error;
  if ((count ?? 0) >= POOL_MINIMUM) return;
  await importDirectory(db, settings.user_id, {
    naf: settings.naf,
    departements: settings.departements,
    maxAgeMonths: null,
    activeOnly: true,
    maxResults: IMPORT_BATCH,
    staffCodes: TARGET_STAFF_CODES,
  });
};

/**
 * Départements « appel d'abord » : après deux appels sans réponse enregistrés, le mail redevient possible.
 * La relance planifiée par l'appel est levée, sinon la séquence se croirait reprise en main.
 */
const releaseCalledLeads = async (db: Db, settings: Row) => {
  const zones = (settings.call_first_departements ?? []) as string[];
  if (!zones.length) return;
  const candidates = must(await db.from("leads").select("*").eq("user_id", settings.user_id).eq("autopilot_state", "no_email")
    .eq("email_status", "valid").not("email", "is", null).in("status", [...OPEN_STATUSES, "contacted"]).limit(100)) as Row[];
  for (const lead of candidates) {
    const departement = departementOf(lead);
    if (!departement || !zones.includes(departement)) continue;
    if (await unansweredFor(db, lead.id) < REQUIRED_UNANSWERED_CALLS) continue;
    // Une action saisie par Pablo n'est jamais écrasée : le mail attend qu'il la termine.
    if (callFirstRelease(lead) === "keep") continue;
    const clearing = Boolean(lead.next_action_at);
    await updateLead(db, lead.id, { autopilot_state: null, next_action_at: null, next_action: null, ...(lead.status === "contacted" ? { status: "actionable" } : {}) });
    if (clearing) {
      must(await db.from("lead_activities").insert({ lead_id: lead.id, user_id: lead.user_id, author_id: null, kind: "note", outcome: null, body: `Pilote : deux appels sans réponse, le « Rappeler » automatique est levé et le mail redevient possible.` }).select("id"));
    }
  }
};

/** Un lead prêt à recevoir son premier mail, ou null si rien d'exploitable dans le temps imparti. */
const nextProspect = async (db: Db, settings: Row, now: Date): Promise<Row | null> => {
  const deadline = Date.now() + WORK_BUDGET_MS;
  await releaseCalledLeads(db, settings);
  await refillPool(db, settings);

  const monthStart = `${parisDay(now).slice(0, 7)}-01T00:00:00Z`;
  const { count: lookups, error } = await db.from("leads").select("id", { count: "exact" }).limit(1)
    .eq("user_id", settings.user_id).gte("digital_checked_at", monthStart);
  if (error) throw error;
  let placesLeft = PLACES_MONTHLY_CAP - (lookups ?? 0);

  while (Date.now() < deadline) {
    const screening = { exclusions: await loadExclusions(db, settings.user_id), allowedNaf: (settings.naf ?? []) as string[], callFirstDepartements: (settings.call_first_departements ?? []) as string[] };
    const [found] = must(await db.from("leads").select("*")
      .eq("user_id", settings.user_id).is("autopilot_state", null).in("status", OPEN_STATUSES)
      .in("campaign_status", ["not_started", "ready", "failed"]).is("next_action_at", null)
      .order("email", { ascending: true, nullsFirst: false }).order("contact_qualification_score", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: true }).limit(1)) as Row[];
    if (!found) return null;
    let lead = found;

    const siblings = await siblingsOf(db, lead);
    const engaged = siblings.some((row) => ["active", "hold", "done"].includes(row.autopilot_state) || !OPEN_STATUSES.includes(row.status));
    if (engaged || qualifyCompany({ ...lead, telephone: "connu" }).score < MIN_COMPANY_SCORE) {
      await updateLead(db, lead.id, { autopilot_state: "skipped" });
      continue;
    }
    // Exclusion et métier avant tout appel payant (Google Places).
    const early = screenProspect(lead, { ...screening, unanswered: 0 });
    if (early.action === "skip" || early.action === "review") {
      await updateLead(db, lead.id, { autopilot_state: early.action === "review" ? "review" : "skipped" });
      continue;
    }

    if (!lead.email && !lead.digital_checked_at) {
      // Sans quota Google, le lead reste intact pour le mois prochain.
      if (placesLeft <= 0) throw new Error("Quota Google Places du mois atteint. Les relances continuent, les nouveaux contacts reprennent le mois prochain");
      placesLeft -= 1;
      lead = await callFunction("enrich-digital", lead.id);
    }
    if (lead.email ? lead.email_status !== "valid" : lead.email_status === "unchecked") lead = await callFunction("find-email", lead.id);
    // DNS injoignable : on n'écarte pas le lead, on arrête là et on réessaie au passage suivant.
    if (lead.email && lead.email_status === "unchecked") return null;

    const company = qualifyCompany(lead);
    const contact = qualifyContact(lead);
    await updateLead(db, lead.id, {
      company_qualification_status: "qualified",
      company_qualification_score: company.score,
      company_qualification_reason: company.reason,
      company_qualified_at: now.toISOString(),
      contact_qualification_status: "qualified",
      contact_qualification_score: contact.score,
      contact_qualification_role: contact.role,
      contact_qualification_reason: contact.reason,
      contact_qualified_at: now.toISOString(),
    });
    lead.company_qualification_score = company.score;

    // Un seul contact par entreprise. Si celui-ci n'a pas d'email valable, un autre qui en a un garde sa chance.
    const usable = Boolean(lead.email) && lead.email_status === "valid";
    const others = siblings.filter((row) => row.autopilot_state === null && (usable || !row.email)).map((row) => row.id);
    if (others.length) {
      must(await db.from("leads").update({ autopilot_state: "skipped" }).in("id", others).select("id"));
    }

    if (!usable) {
      await updateLead(db, lead.id, { autopilot_state: "no_email" });
      continue;
    }
    const email = lead.email.trim().toLowerCase();
    const suppressed = must(await db.from("outreach_suppressions").select("email").eq("user_id", settings.user_id).eq("email", email)) as Row[];
    const already = must(await db.from("outreach_messages").select("id").eq("user_id", settings.user_id).eq("to_email", email).limit(1)) as Row[];
    if (suppressed.length || already.length) {
      await updateLead(db, lead.id, { autopilot_state: "skipped" });
      continue;
    }
    // Contrôle complet juste avant l'envoi, avec le téléphone et le site trouvés entre-temps, et les exclusions du moment.
    const final = screenProspect(lead, { ...screening, exclusions: await loadExclusions(db, settings.user_id), unanswered: await unansweredFor(db, lead.id) });
    if (final.action === "skip") {
      await updateLead(db, lead.id, { autopilot_state: "skipped" });
      continue;
    }
    if (final.action === "review") {
      await updateLead(db, lead.id, { autopilot_state: "review" });
      continue;
    }
    if (final.action === "call") {
      // Le prospect passe dans les appels conseillés du prochain bilan.
      await updateLead(db, lead.id, { autopilot_state: "no_email" });
      continue;
    }
    return { ...lead, email };
  }
  return null;
};

// --- Actions -----------------------------------------------------------------------------------

const claimMessage = async (db: Db, id: string, now: Date) =>
  (must(await db.from("outreach_messages").update({ status: "sending", claimed_at: now.toISOString() }).eq("id", id).eq("status", "draft").select("*")) as Row[])[0] ?? null;

const toSend = (message: Row, first?: Row) => ({
  send: {
    message_id: message.id,
    gmail: buildGmailSend({ to: message.to_email, subject: message.subject, body: message.body, threadId: first?.gmail_thread_id, inReplyTo: first ? first.rfc_message_id ?? "inconnu" : null }),
  },
});

const finishSequence = async (db: Db, lead: Row, campaignStatus?: string) => {
  must(await db.from("outreach_messages").update({ status: "cancelled" }).eq("lead_id", lead.id).eq("status", "draft").select("id"));
  await updateLead(db, lead.id, { autopilot_state: "done", autopilot_next_at: null, ...(campaignStatus ? { campaign_status: campaignStatus } : {}) });
};

const nextFollowUp = async (db: Db, userId: string, now: Date) => {
  for (let guard = 0; guard < 20; guard += 1) {
    const exclusions = await loadExclusions(db, userId);
    const [lead] = must(await db.from("leads").select("*").eq("user_id", userId).eq("autopilot_state", "active")
      .lte("autopilot_next_at", now.toISOString()).order("autopilot_next_at").limit(1)) as Row[];
    if (!lead) return null;
    const messages = must(await db.from("outreach_messages").select("*").eq("lead_id", lead.id).order("step")) as Row[];
    const first = messages.find((message) => message.step === 1 && message.status === "sent");
    const next = messages.find((message) => message.status === "draft");
    // Pablo a repris la main, ou il n'y a plus rien à envoyer.
    if (CLOSED_STATUSES.includes(lead.status) || lead.status === "interested" || lead.next_action_at) {
      await finishSequence(db, lead, "stopped");
      continue;
    }
    if (!first || !next) {
      await finishSequence(db, lead, "completed");
      continue;
    }
    // Entreprise exclue depuis le premier mail : la séquence s'arrête avant cet envoi.
    if (sequenceStopReason(lead, exclusions)) {
      await finishSequence(db, lead, "stopped");
      continue;
    }
    const claimed = await claimMessage(db, next.id, now);
    await updateLead(db, lead.id, { autopilot_next_at: null });
    if (claimed) return toSend(claimed, first);
  }
  return null;
};

const startSequence = async (db: Db, lead: Row, now: Date) => {
  const draft = await writeDraft(lead);
  // La rédaction prend du temps : l'exclusion est relue juste avant d'écrire en base et d'envoyer.
  if (matchExclusion(lead, await loadExclusions(db, lead.user_id))) {
    await updateLead(db, lead.id, { autopilot_state: "skipped" });
    return { send: null, reason: "Entreprise exclue" };
  }
  const bodies = [draft.body, draft.followup1, draft.followup2];
  const rows = bodies.map((text, index) => ({
    user_id: lead.user_id,
    lead_id: lead.id,
    step: index + 1,
    to_email: lead.email,
    subject: draft.subject.trim(),
    body: composeEmail(index + 1, text, lead),
  }));
  const inserted = must(await db.from("outreach_messages").insert(rows).select("*")) as Row[];
  await updateLead(db, lead.id, {
    autopilot_state: "active",
    autopilot_next_at: null,
    campaign_status: "queued",
    campaign_started_at: now.toISOString(),
    campaign_last_event_at: now.toISOString(),
    campaign_error: null,
    angle_approche: draft.subject.trim(),
    email_prospection: rows[0].body,
    script_appel: draft.call,
    pitch_generated_at: now.toISOString(),
  });
  const claimed = await claimMessage(db, inserted.find((row) => row.step === 1)!.id, now);
  return claimed ? toSend(claimed) : { send: null };
};

const tick = async (db: Db, settings: Row, now: Date) => {
  if (!settings.enabled) return { send: null, reason: "Pilote à l'arrêt" };
  if (settings.paused_reason) return { send: null, reason: settings.paused_reason };
  if (!inSendWindow(now)) return { send: null, reason: "Hors des heures d'envoi" };
  if (!settings.last_inbound_check_at || now.getTime() - Date.parse(settings.last_inbound_check_at) > INBOUND_FRESHNESS_MS) {
    return { send: null, reason: "Réponses non relevées depuis 45 minutes" };
  }
  const locked = must(await db.from("autopilot_settings").update({ locked_until: new Date(now.getTime() + 4 * 60_000).toISOString(), last_tick_at: now.toISOString() })
    .eq("user_id", settings.user_id).lt("locked_until", now.toISOString()).select("user_id")) as Row[];
  if (!locked.length) return { send: null, reason: "Passage précédent en cours" };

  try {
    const dayStart = parisDayStart(now).toISOString();
    const today = must(await db.from("outreach_messages").select("step").eq("user_id", settings.user_id).gte("claimed_at", dayStart)) as Row[];
    if (today.length >= DAILY_TOTAL_CAP) return { send: null, reason: "Plafond du jour atteint" };

    const followUp = await nextFollowUp(db, settings.user_id, now);
    if (followUp) return followUp;

    const [first] = must(await db.from("outreach_messages").select("sent_at").eq("user_id", settings.user_id).not("sent_at", "is", null).order("sent_at").limit(1)) as Row[];
    if (today.filter((row) => row.step === 1).length >= dailyNewLimit(settings.daily_new, first?.sent_at ?? null, now)) {
      return { send: null, reason: "Nouveaux contacts du jour déjà écrits" };
    }
    const lead = await nextProspect(db, settings, now);
    const result = lead ? await startSequence(db, lead, now) : { send: null, reason: "Aucun prospect prêt à ce passage" };
    if (settings.last_error) await updateSettings(db, settings.user_id, { last_error: null });
    return result;
  } catch (error) {
    await updateSettings(db, settings.user_id, { last_error: messageOf(error) });
    return { send: null, reason: messageOf(error) };
  } finally {
    await updateSettings(db, settings.user_id, { locked_until: new Date(0).toISOString() });
  }
};

const loadMessage = async (db: Db, userId: string, id: unknown) => {
  const [message] = must(await db.from("outreach_messages").select("*, leads(*)").eq("user_id", userId).eq("id", String(id))) as Row[];
  if (!message) throw new Error("Message inconnu");
  return message;
};

const markSent = async (db: Db, userId: string, body: Row, now: Date) => {
  const message = await loadMessage(db, userId, body.message_id);
  if (message.status === "sent") return { ok: true };
  const lead = message.leads;
  must(await db.from("outreach_messages").update({
    status: "sent",
    sent_at: now.toISOString(),
    gmail_message_id: body.gmail_id ?? null,
    gmail_thread_id: body.gmail_thread_id ?? null,
    rfc_message_id: body.rfc_message_id ?? null,
    error: null,
  }).eq("id", message.id).select("id"));
  await updateLead(db, lead.id, {
    campaign_status: ["sent", "follow_up_1", "follow_up_2"][message.step - 1],
    campaign_last_event_at: now.toISOString(),
    // Sans fil Gmail, une réponse serait invisible : on ne relance pas.
    autopilot_next_at: body.gmail_thread_id ? addBusinessDays(now, DELAY_AFTER_STEP[message.step]).toISOString() : null,
    ...(OPEN_STATUSES.includes(lead.status) ? { status: "contacted" } : {}),
  });
  await logActivity(db, lead, `${message.step === 1 ? "Premier mail" : `Relance ${message.step - 1}`} : ${message.subject}\n\n${message.body}`);
  return { ok: true };
};

const markFailed = async (db: Db, userId: string, body: Row) => {
  const message = await loadMessage(db, userId, body.message_id);
  if (message.status !== "sending") return { ok: true };
  const status = Number(body.http_status) || 0;
  const error = `Gmail ${status || "sans réponse"} : ${String(body.error ?? "").slice(0, 200)}`;
  // Gmail a refusé sans envoyer : le message repartira. Sinon on ne sait pas, donc on ne renvoie jamais.
  const refused = [401, 403, 429].includes(status) || (!status && /invalid_grant|unauthori[sz]ed|authorization|credential/i.test(String(body.error ?? "")));
  must(await db.from("outreach_messages").update(refused ? { status: "draft", claimed_at: null, error } : { status: "failed", error }).eq("id", message.id).select("id"));
  if (refused && message.step === 1) {
    must(await db.from("outreach_messages").delete().eq("lead_id", message.lead_id).select("id"));
    await updateLead(db, message.lead_id, { autopilot_state: null, campaign_status: "ready" });
  } else if (refused) {
    await updateLead(db, message.lead_id, { autopilot_next_at: new Date().toISOString() });
  } else {
    await updateLead(db, message.lead_id, { campaign_error: error });
    await finishSequence(db, { id: message.lead_id }, "failed");
  }
  if (status === 400) return { ok: true };
  await updateSettings(db, userId, { paused_reason: error });
  return { ok: true, notify: `⚠️ Scovi est en pause. ${error}\n\nLe plus probable : la connexion Gmail dans n8n est à refaire. Ensuite, relance le pilote dans Scovi, Réglages.` };
};

/** Reçoit les identifiants des messages récents, rend ceux qui répondent à un de nos fils. */
const matchInbound = async (db: Db, userId: string, body: Row, now: Date) => {
  const messages = (Array.isArray(body.messages) ? body.messages : []).filter((message: Row) => message?.id && message?.threadId).slice(0, 500) as Array<{ id: string; threadId: string }>;
  const matched: string[] = [];
  for (let index = 0; index < messages.length; index += 100) {
    const batch = messages.slice(index, index + 100);
    const ours = must(await db.from("outreach_messages").select("lead_id, gmail_thread_id").eq("user_id", userId).in("gmail_thread_id", batch.map((message) => message.threadId))) as Row[];
    if (!ours.length) continue;
    const seen = new Set([
      ...(must(await db.from("outreach_replies").select("gmail_message_id").in("gmail_message_id", batch.map((message) => message.id))) as Row[]).map((row) => row.gmail_message_id),
      ...(must(await db.from("outreach_messages").select("gmail_message_id").eq("user_id", userId).in("gmail_message_id", batch.map((message) => message.id))) as Row[]).map((row) => row.gmail_message_id),
    ]);
    const leadByThread = new Map(ours.map((row) => [row.gmail_thread_id, row.lead_id]));
    const fresh = batch.filter((message) => leadByThread.has(message.threadId) && !seen.has(message.id));
    if (!fresh.length) continue;
    matched.push(...fresh.map((message) => message.id));
    // La séquence s'arrête dès qu'une réponse existe, avant même sa lecture.
    must(await db.from("leads").update({ autopilot_state: "hold" }).in("id", [...new Set(fresh.map((message) => leadByThread.get(message.threadId)))]).eq("autopilot_state", "active").select("id"));
  }
  await updateSettings(db, userId, { last_inbound_check_at: now.toISOString() });
  return { ids: matched };
};

const handleInbound = async (db: Db, userId: string, body: Row, now: Date) => {
  const reply = parseGmailMessage(body.message ?? {});
  if (!reply.id || !reply.threadId) throw new Error("Message Gmail invalide");
  if (body.message?.labelIds?.includes("SENT")) return { notify: null };
  const seen = must(await db.from("outreach_replies").select("gmail_message_id").eq("gmail_message_id", reply.id)) as Row[];
  if (seen.length) return { notify: null };
  const [sent] = must(await db.from("outreach_messages").select("*, leads(*)").eq("user_id", userId).eq("gmail_thread_id", reply.threadId).order("step", { ascending: false }).limit(1)) as Row[];
  if (!sent) return { notify: null };
  const lead = sent.leads as Row;

  let kind: ReplyKind = obviousReplyKind(reply) ?? "unknown";
  let details: { summary?: string; advice?: string; answer?: string } = {};
  if (kind === "unknown") {
    try {
      const result = extractJson(await callClaude([{ type: "text", text: buildReplyPrompt(lead.nom_commercial || lead.raison_sociale || "", sent.body, reply.text, reply.documents.length > 0) }], 700));
      kind = toReplyKind(result.kind);
      details = { summary: String(result.summary ?? ""), advice: String(result.advice ?? ""), answer: String(result.answer ?? "") };
    } catch (error) {
      console.error("classification", messageOf(error)); // la réponse part quand même en notification
    }
    // Il a envoyé son document : c'est ce qu'on lui demandait, même si le texte est vide. Un refus ou une absence restent ce qu'ils sont.
    if (reply.documents.length && (kind === "unknown" || kind === "question")) kind = "interested";
  }

  const stamp = { campaign_last_event_at: now.toISOString() };
  if (kind === "auto_reply") {
    const pending = must(await db.from("outreach_messages").select("id").eq("lead_id", lead.id).eq("status", "draft")) as Row[];
    await updateLead(db, lead.id, pending.length ? { autopilot_state: "active", autopilot_next_at: addBusinessDays(now, 7).toISOString() } : { autopilot_state: "done", autopilot_next_at: null });
  } else {
    await finishSequence(db, lead);
    const email = sent.to_email.trim().toLowerCase();
    if (kind === "bounce" || kind === "unsubscribe") {
      must(await db.from("outreach_suppressions").upsert({ user_id: userId, email, reason: kind }, { onConflict: "user_id,email", ignoreDuplicates: true }).select("email"));
    }
    const changes: Record<Exclude<ReplyKind, "auto_reply">, Row> = {
      // Adresse morte mais entreprise réelle : elle reste appelable.
      bounce: { ...stamp, campaign_status: "failed", campaign_error: "Adresse refusée par le serveur", email_status: "bounced", autopilot_state: "no_email", ...(lead.status === "contacted" ? { status: "actionable" } : {}) },
      unsubscribe: { ...stamp, campaign_status: "stopped", status: "lost", next_action_at: null, next_action: null },
      not_interested: { ...stamp, campaign_status: "replied", campaign_replied_at: now.toISOString(), status: "lost", next_action_at: null, next_action: null },
      interested: { ...stamp, campaign_status: "replied", campaign_replied_at: now.toISOString(), status: "interested", next_action_at: parisDay(now), next_action: reply.documents.length ? "Refaire son document dans KarayCRM" : lead.telephone ? "Appeler" : "Répondre" },
      question: { ...stamp, campaign_status: "replied", campaign_replied_at: now.toISOString(), next_action_at: parisDay(now), next_action: "Répondre" },
      unknown: { ...stamp, campaign_status: "replied", campaign_replied_at: now.toISOString(), next_action_at: parisDay(now), next_action: "Lire la réponse" },
    };
    await updateLead(db, lead.id, changes[kind]);
  }
  await logActivity(db, lead, `Réponse reçue : ${reply.text || reply.subject}${reply.documents.length ? `\n\nPièces jointes : ${reply.documents.join(", ")}` : ""}`, kind === "interested" ? "interested" : kind === "not_interested" || kind === "unsubscribe" ? "not_interested" : null);
  must(await db.from("outreach_replies").insert({ gmail_message_id: reply.id, user_id: userId, lead_id: lead.id, kind, summary: details.summary ?? null, body: reply.text }).select("gmail_message_id"));
  return { notify: replyNotification(lead, { kind, text: reply.text || reply.subject, documents: reply.documents, ...details }) };
};

const pickCalls = async (db: Db, userId: string, now: Date): Promise<Row[]> => {
  const rows = must(await db.from("leads").select("*").eq("user_id", userId).in("autopilot_state", ["done", "no_email"])
    .in("status", [...OPEN_STATUSES, "contacted"]).neq("campaign_status", "replied").not("telephone", "is", null).is("call_recommended_at", null)
    // Les leads « appel d'abord » (no_email avec un email valable) suffisent à partir du seuil du pilote.
    .or(`company_qualification_score.gte.${CALL_SCORE - 0.001},and(autopilot_state.eq.no_email,email_status.eq.valid,email.not.is.null,company_qualification_score.gte.${MIN_COMPANY_SCORE - 0.001})`).order("gbp_review_count", { ascending: false, nullsFirst: false }).limit(MAX_CALLS_PER_DIGEST)) as Row[];
  const calls: Row[] = [];
  const exclusions = await loadExclusions(db, userId);
  for (const lead of rows) {
    if (matchExclusion(lead, exclusions)) {
      await updateLead(db, lead.id, { autopilot_state: "skipped" });
      continue;
    }
    const call = lead.pitch_generated_at ? lead.script_appel : (await writeDraft(lead)).call;
    await updateLead(db, lead.id, { call_recommended_at: now.toISOString(), ...(lead.pitch_generated_at ? {} : { script_appel: call, pitch_generated_at: now.toISOString() }) });
    calls.push({ ...lead, script_appel: call });
  }
  return calls;
};

const digest = async (db: Db, settings: Row, now: Date) => {
  if (!settings.enabled) return { texts: [] };
  const since = settings.last_digest_at ?? new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const sent = must(await db.from("outreach_messages").select("step, leads(*)").eq("user_id", settings.user_id).gte("sent_at", since).order("sent_at")) as Row[];
  const replies = must(await db.from("outreach_replies").select("kind, summary, leads(*)").eq("user_id", settings.user_id).gte("created_at", since).order("created_at")) as Row[];
  const stuck = must(await db.from("outreach_messages").select("id").eq("user_id", settings.user_id).eq("status", "sending")
    .gte("claimed_at", since).lt("claimed_at", new Date(now.getTime() - 3_600_000).toISOString())) as Row[];
  let calls: Row[] = [];
  let problem: string | null = settings.paused_reason ? `En pause : ${settings.paused_reason}` : settings.last_error;
  try {
    calls = await pickCalls(db, settings.user_id, now);
  } catch (error) {
    problem ??= `Appels non préparés : ${messageOf(error)}`;
  }
  const texts = buildDigest({
    sent: sent.filter((row) => row.step === 1).map((row) => row.leads),
    followedUp: sent.filter((row) => row.step > 1).map((row) => row.leads),
    replies: replies.map((row) => ({ lead: row.leads, kind: row.kind, summary: row.summary })),
    calls,
    unconfirmed: stuck.length,
    problem,
  });
  await updateSettings(db, settings.user_id, { last_digest_at: now.toISOString() });
  return { texts };
};

/** Exemple rédigé pour l'écran de réglages. Rien n'est envoyé ni enregistré. */
const preview = async (db: Db, userId: string) => {
  const rows = must(await db.from("leads").select("*").eq("user_id", userId).in("status", OPEN_STATUSES)
    .or("site_web.not.is.null,website_url.not.is.null").limit(100)) as Row[];
  if (!rows.length) throw new Error("Aucun lead avec un site pour faire un exemple");
  const lead = rows[Math.floor(Math.random() * rows.length)];
  const draft = await writeDraft(lead);
  return {
    company: lead.nom_commercial || lead.raison_sociale,
    subject: draft.subject,
    personalized: Boolean(draft.evidence),
    messages: [draft.body, draft.followup1, draft.followup2].map((text, index) => composeEmail(index + 1, text, lead)),
    call: draft.call,
  };
};

const sameSecret = (left: string, right: string) => {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ (b[index % (b.length || 1)] ?? 0);
  return difference === 0;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const db = adminClient(fetchWithJwtRetry());
  const now = new Date();
  try {
    const body = (await req.json()) as Row;
    if (body.action === "preview") return json(await preview(db, (await authenticatedAccount(req, db)).accountOwnerId));

    // n8n : secret obligatoire, refus si le secret n'est pas configuré.
    const secret = Deno.env.get("AUTOPILOT_SECRET") ?? "";
    if (secret.length < 20 || !sameSecret(req.headers.get("x-autopilot-secret") ?? "", secret)) return json({ error: "Unauthorized" }, 401);

    const [settings] = must(await db.from("autopilot_settings").select("*").order("enabled", { ascending: false }).order("created_at").limit(1)) as Row[];
    if (!settings) return json({ error: "Aucun réglage du pilote" }, 409);
    const userId = settings.user_id as string;

    if (body.action === "tick") return json(await tick(db, settings, now));
    if (body.action === "sent") return json(await markSent(db, userId, body, now));
    if (body.action === "failed") return json(await markFailed(db, userId, body));
    if (body.action === "match") return json(await matchInbound(db, userId, body, now));
    if (body.action === "inbound") return json(await handleInbound(db, userId, body, now));
    if (body.action === "digest") return json(await digest(db, settings, now));
    return json({ error: "Action inconnue" }, 400);
  } catch (error) {
    console.error("autopilot", messageOf(error));
    return json({ error: messageOf(error) }, error instanceof AuthenticationError ? 401 : 500);
  }
});
