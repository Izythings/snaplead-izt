import type { DataGateway, LeadDetailData, LogActivityInput, WebhookConfigInput, WebhookSettingsData } from "../../application/ports/dataGateway";
import { CaptureUploadError } from "../../application/services/importCapture";
import type { AutopilotChanges, AutopilotPreview, AutopilotSettings, AutopilotState, OutreachExclusion, OutreachExclusionInput } from "../../domain/leads/autopilot";
import type { DirectoryImportReport, DirectoryImportRequest } from "../../domain/leads/directoryImport";
import { mergeReimportedLead } from "../../domain/leads/reimport";
import type { AccountAccess, Capture, Lead, LeadActivity, LeadWithCapture, Plan, WebhookConfig, WebhookLog } from "../../domain/shared/types";
import { supabase } from "./client";

const LEAD_WITH_CAPTURE_SELECT = "*, captures(*)";

export const getCurrentAccountOwnerId = async () => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw userError ?? new Error("Authentication required");

  const { data, error } = await supabase.rpc("current_account_owner_id");
  if (error) throw error;
  if (!data) throw new Error("Shared account not initialized");
  return data as string;
};

export const fetchCaptures = async () => {
  const { data, error } = await supabase.from("captures").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as Capture[];
};

export const fetchLeads = async (onlyPhoto = false) => {
  let query = supabase.from("leads").select(LEAD_WITH_CAPTURE_SELECT).order("created_at", { ascending: false });
  if (onlyPhoto) query = query.eq("is_from_photo", true);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as LeadWithCapture[];
};

export const fetchLatestPlan = async () => {
  const { data, error } = await supabase.from("plans").select("*").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data as Plan | null;
};

export const fetchLeadDetail = async (leadId: string): Promise<LeadDetailData> => {
  const [{ data: lead, error: leadError }, { data: confreres, error: confreresError }] = await Promise.all([
    supabase.from("leads").select(LEAD_WITH_CAPTURE_SELECT).eq("id", leadId).single(),
    supabase.from("leads").select(LEAD_WITH_CAPTURE_SELECT).eq("parent_lead_id", leadId).order("created_at"),
  ]);
  if (leadError) throw leadError;
  if (confreresError) throw confreresError;

  let contacts: LeadWithCapture[] = [];
  if (lead.source_external_id) {
    const { data, error } = await supabase
      .from("leads")
      .select(LEAD_WITH_CAPTURE_SELECT)
      .eq("source_external_id", lead.source_external_id)
      .order("created_at");
    if (error) throw error;
    contacts = ((data ?? []) as LeadWithCapture[]).filter((contact) =>
      Boolean(contact.contact_first_name || contact.contact_last_name || contact.contact_job_title || contact.email || contact.telephone)
    );
  } else if (lead.contact_first_name || lead.contact_last_name || lead.email) {
    contacts = [lead as LeadWithCapture];
  }

  return {
    lead: lead as LeadWithCapture | null,
    confreres: (confreres ?? []) as LeadWithCapture[],
    contacts,
  };
};

export const updateLead = async (leadId: string, payload: Partial<Lead>) => {
  const { error } = await supabase.from("leads").update(payload).eq("id", leadId);
  if (error) throw error;
};

export const createLead = async (payload: Partial<Lead>) => {
  const user_id = await getCurrentAccountOwnerId();
  const { data, error } = await supabase.from("leads").insert({ ...payload, user_id }).select("id").single();
  if (error) throw error;
  return data as { id: string };
};

export const fetchActivities = async (leadId: string) => {
  const { data, error } = await supabase.from("lead_activities").select("*").eq("lead_id", leadId).order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as LeadActivity[];
};

export const logActivity = async (input: LogActivityInput) => {
  const { error } = await supabase.rpc("log_lead_activity", {
    p_lead_id: input.leadId,
    p_kind: input.kind,
    p_outcome: input.outcome,
    p_body: input.body,
    p_status: input.status,
    p_next_action_at: input.nextActionAt,
    p_next_action: input.nextAction,
  });
  if (error) throw error;
};

export type ImportLeadsResult = {
  /** Leads créés par ce réimport. */
  imported: number;
  /** Leads existants pour lesquels au moins un champ d'identité vide a été complété. */
  updated: number;
  /** Lignes sans effet : lead existant sans champ à compléter, doublon dans le fichier, ou course avec un autre import. */
  skipped: number;
};

const IMPORT_LOOKUP_CHUNK_SIZE = 200;
const IMPORT_INSERT_CHUNK_SIZE = 500;
const IMPORT_UPDATE_CONCURRENCY = 20;

const chunkArray = <T,>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
};

/**
 * Réimport idempotent : un lead existant (même user_id + import_key) n'est jamais écrasé.
 * Seuls les champs d'identité vides côté base sont complétés (cf. mergeReimportedLead).
 * Statut, campagne, qualification et contenus commerciaux restent intacts.
 */
export const importLeads = async (payload: Array<Partial<Lead> & { import_key: string }>): Promise<ImportLeadsResult> => {
  if (payload.length === 0) return { imported: 0, updated: 0, skipped: 0 };

  const userId = await getCurrentAccountOwnerId();
  const uniqueByKey = new Map(payload.map((lead) => [lead.import_key, lead] as const));
  const keys = Array.from(uniqueByKey.keys());

  const existingByKey = new Map<string, Lead>();
  for (const keyChunk of chunkArray(keys, IMPORT_LOOKUP_CHUNK_SIZE)) {
    const { data, error } = await supabase
      .from("leads")
      .select("*")
      .eq("user_id", userId)
      .in("import_key", keyChunk);
    if (error) throw error;
    for (const row of (data ?? []) as Lead[]) {
      if (row.import_key) existingByKey.set(row.import_key, row);
    }
  }

  const toInsert: Array<Partial<Lead> & { import_key: string; user_id: string }> = [];
  const toUpdate: Array<{ id: string; patch: Partial<Lead> }> = [];
  for (const [key, lead] of uniqueByKey) {
    const existing = existingByKey.get(key);
    if (!existing) {
      toInsert.push({ ...lead, user_id: userId });
      continue;
    }
    const patch = mergeReimportedLead(existing, lead);
    if (Object.keys(patch).length > 0) toUpdate.push({ id: existing.id, patch });
  }

  let imported = 0;
  for (const rows of chunkArray(toInsert, IMPORT_INSERT_CHUNK_SIZE)) {
    // ignoreDuplicates : ON CONFLICT DO NOTHING, pour rester idempotent si un autre import a créé la ligne entre-temps.
    const { data, error } = await supabase
      .from("leads")
      .upsert(rows, { onConflict: "user_id,import_key", ignoreDuplicates: true })
      .select("id");
    if (error) throw error;
    imported += data?.length ?? 0;
  }

  let updated = 0;
  for (const batch of chunkArray(toUpdate, IMPORT_UPDATE_CONCURRENCY)) {
    const results = await Promise.all(batch.map(({ id, patch }) => supabase.from("leads").update(patch).eq("id", id)));
    const failed = results.find((result) => result.error);
    if (failed?.error) throw failed.error;
    updated += batch.length;
  }

  return { imported, updated, skipped: payload.length - imported - updated };
};

export const markLeadPushed = async (leadId: string) => updateLead(leadId, { pushed_at: new Date().toISOString() });

export const invokeWebhookPush = async (body: Record<string, unknown>) => {
  const { data, error } = await supabase.functions.invoke("webhook-push", { body });
  if (error) throw error;
  return data;
};

export const invokeSearchConfreres = async (leadId: string) => {
  const { data, error } = await supabase.functions.invoke("search-confreres", { body: { lead_id: leadId } });
  if (error) throw error;
  return data as { created?: number };
};

export const invokeQualifyLeads = async (leadIds: string[], scope: "lead" | "contacts" | "both") => {
  const { data, error } = await supabase.functions.invoke("qualify-leads", { body: { lead_ids: leadIds, scope } });
  if (error) throw error;
  return data as { qualified?: number };
};

export const invokeFindEmail = async (leadId: string) => {
  const { data, error } = await supabase.functions.invoke("find-email", { body: { lead_id: leadId } });
  if (error) throw error;
  return (data as { lead: Lead }).lead;
};

export const invokeImportDirectory = async (request: DirectoryImportRequest) => {
  const { data, error } = await supabase.functions.invoke("import-directory", {
    body: {
      naf: request.naf,
      departements: request.departements,
      max_age_months: request.maxAgeMonths,
      active_only: request.activeOnly,
      max_results: request.maxResults,
    },
  });
  if (error) {
    // supabase-js masque le corps des réponses non 2xx : on tente d'en extraire le message de la fonction.
    const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(body?.error ?? error.message);
  }
  return data as DirectoryImportReport;
};

export const fetchAutopilot = async (): Promise<AutopilotState> => {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const count = async (table: string, column: string, steps?: number[]) => {
    let query = supabase.from(table).select("*", { count: "exact", head: true }).gte(column, since);
    if (steps) query = query.in("step", steps);
    const { count: total, error } = await query;
    if (error) throw error;
    return total ?? 0;
  };
  const [{ data, error }, { data: exclusions, error: exclusionError }, written, followedUp, replies] = await Promise.all([
    supabase.from("autopilot_settings").select("*").limit(1).single(),
    supabase.from("outreach_exclusions").select("*").order("created_at", { ascending: false }),
    count("outreach_messages", "sent_at", [1]),
    count("outreach_messages", "sent_at", [2, 3]),
    count("outreach_replies", "created_at"),
  ]);
  if (error) throw error;
  if (exclusionError) throw exclusionError;
  return { settings: data as AutopilotSettings, week: { written, followedUp, replies }, exclusions: (exclusions ?? []) as OutreachExclusion[] };
};

export const addOutreachExclusion = async (input: OutreachExclusionInput) => {
  const { error } = await supabase.from("outreach_exclusions").insert(input);
  if (error) throw error;
};

export const removeOutreachExclusion = async (id: string) => {
  const { error } = await supabase.from("outreach_exclusions").delete().eq("id", id);
  if (error) throw error;
};

export const updateAutopilot = async (userId: string, changes: AutopilotChanges) => {
  const { error } = await supabase.from("autopilot_settings").update(changes).eq("user_id", userId);
  if (error) throw error;
};

export const previewAutopilot = async () => {
  const { data, error } = await supabase.functions.invoke("autopilot", { body: { action: "preview" } });
  if (error) throw error;
  return data as AutopilotPreview;
};

export const invokeGeneratePlan = async () => {
  const { data, error } = await supabase.functions.invoke("generate-plan");
  if (error) throw error;
  return data;
};

export const uploadCapturePhoto = async (photo: {
  id: string;
  file: File;
  exif: {
    lat: number | null;
    lng: number | null;
    takenAt: string | null;
    city: string | null;
    departement: string | null;
    address: string | null;
  };
}) => {
  const userId = await getCurrentAccountOwnerId();
  const ext = photo.file.name.split(".").pop() || "jpg";
  const path = `${userId}/${Date.now()}-${photo.id}.${ext}`;

  const upload = await supabase.storage.from("captures").upload(path, photo.file, { upsert: false });
  if (upload.error) throw new CaptureUploadError("upload", upload.error.message);

  const { data, error } = await supabase
    .from("captures")
    .insert({
      photo_path: path,
      exif_lat: photo.exif.lat,
      exif_lng: photo.exif.lng,
      exif_taken_at: photo.exif.takenAt,
      exif_city: photo.exif.city,
      exif_departement: photo.exif.departement,
      exif_address: photo.exif.address,
      status: "pending",
      user_id: userId,
    })
    .select("id")
    .single();
  if (error) throw new CaptureUploadError("create", error.message);

  return data as { id: string };
};

export const processCapture = async (captureId: string) => {
  const { error } = await supabase.functions.invoke("process-capture", { body: { capture_id: captureId } });
  if (error) throw error;
};

export const fetchWebhookSettings = async (): Promise<WebhookSettingsData> => {
  const [{ data: configData, error: configError }, { data: logData, error: logError }] = await Promise.all([
    supabase.from("webhook_configs").select("*").order("created_at", { ascending: false }),
    supabase.from("webhook_logs").select("*").order("created_at", { ascending: false }).limit(50),
  ]);
  if (configError) throw configError;
  if (logError) throw logError;
  return {
    configs: (configData ?? []) as WebhookConfig[],
    logs: (logData ?? []) as WebhookLog[],
  };
};

export const createWebhookConfig = async (payload: WebhookConfigInput) => {
  const accountOwnerId = await getCurrentAccountOwnerId();
  const { error } = await supabase.from("webhook_configs").insert({ ...payload, user_id: accountOwnerId });
  if (error) throw error;
};

export const deleteWebhookConfig = async (id: string) => {
  const { error } = await supabase.from("webhook_configs").delete().eq("id", id);
  if (error) throw error;
};

export const testWebhookConfig = async (configId: string) =>
  invokeWebhookPush({ config_id: configId, test: true, trigger: "manual" });

export const fetchAccountAccess = async () => {
  const { data, error } = await supabase.rpc("get_account_access");
  if (error) throw error;
  return data as AccountAccess;
};

export const inviteAccountMember = async (email: string) => {
  const { data, error } = await supabase.rpc("invite_account_member", { invitee_email: email });
  if (error) throw error;
  return data as { status: "pending" | "accepted"; email: string };
};

export const removeAccountMember = async (userId: string) => {
  const { error } = await supabase.rpc("remove_account_member", { target_user_id: userId });
  if (error) throw error;
};

export const revokeAccountInvite = async (inviteId: string) => {
  const { error } = await supabase.rpc("revoke_account_invite", { target_invite_id: inviteId });
  if (error) throw error;
};

export const supabaseDataGateway: DataGateway = {
  fetchCaptures,
  fetchLeads,
  fetchLatestPlan,
  fetchLeadDetail,
  createLead,
  fetchActivities,
  logActivity,
  updateLead,
  importLeads,
  markLeadPushed,
  invokeWebhookPush,
  invokeSearchConfreres,
  invokeQualifyLeads,
  invokeFindEmail,
  invokeImportDirectory,
  fetchAutopilot,
  updateAutopilot,
  addOutreachExclusion,
  removeOutreachExclusion,
  previewAutopilot,
  invokeGeneratePlan,
  uploadCapturePhoto,
  processCapture,
  fetchWebhookSettings,
  createWebhookConfig,
  deleteWebhookConfig,
  testWebhookConfig,
  fetchAccountAccess,
  inviteAccountMember,
  removeAccountMember,
  revokeAccountInvite,
};
