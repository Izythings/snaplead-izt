import type { AutopilotChanges, AutopilotPreview, AutopilotState, OutreachExclusionInput } from "../../domain/leads/autopilot";
import type { DirectoryImportReport, DirectoryImportRequest } from "../../domain/leads/directoryImport";
import type { AccountAccess, ActivityKind, ActivityOutcome, Capture, Lead, LeadActivity, LeadStatus, LeadWithCapture, Plan, WebhookConfig, WebhookLog, WebhookTrigger } from "../../domain/shared/types";

export type LogActivityInput = {
  leadId: string;
  kind: ActivityKind;
  outcome: ActivityOutcome | null;
  body: string;
  /** null : statut inchangé. */
  status: LeadStatus | null;
  /** Remplace toujours la prochaine action. null l'efface. */
  nextActionAt: string | null;
  nextAction: string;
};

export type LeadDetailData = {
  lead: LeadWithCapture | null;
  confreres: LeadWithCapture[];
  contacts: LeadWithCapture[];
};

export type WebhookSettingsData = {
  configs: WebhookConfig[];
  logs: WebhookLog[];
};

export type CaptureUploadInput = {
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
};

export type WebhookConfigInput = {
  name: string;
  url: string;
  headers: Record<string, string>;
  trigger_on: WebhookTrigger;
  field_mapping: Record<string, string>;
};

export type DataGateway = {
  fetchCaptures(): Promise<Capture[]>;
  fetchLeads(onlyPhoto?: boolean): Promise<LeadWithCapture[]>;
  fetchLatestPlan(): Promise<Plan | null>;
  fetchLeadDetail(leadId: string): Promise<LeadDetailData>;
  createLead(payload: Partial<Lead>): Promise<{ id: string }>;
  fetchActivities(leadId: string): Promise<LeadActivity[]>;
  logActivity(input: LogActivityInput): Promise<void>;
  updateLead(leadId: string, payload: Partial<Lead>): Promise<void>;
  importLeads(payload: Array<Partial<Lead> & { import_key: string }>): Promise<{ imported: number; updated: number; skipped: number }>;
  markLeadPushed(leadId: string): Promise<void>;
  invokeWebhookPush(body: Record<string, unknown>): Promise<unknown>;
  invokeSearchConfreres(leadId: string): Promise<{ created?: number }>;
  invokeQualifyLeads(leadIds: string[], scope: "lead" | "contacts" | "both"): Promise<{ qualified?: number }>;
  invokeFindEmail(leadId: string): Promise<Lead>;
  invokeImportDirectory(request: DirectoryImportRequest): Promise<DirectoryImportReport>;
  fetchAutopilot(): Promise<AutopilotState>;
  updateAutopilot(userId: string, changes: AutopilotChanges): Promise<void>;
  addOutreachExclusion(input: OutreachExclusionInput): Promise<void>;
  removeOutreachExclusion(id: string): Promise<void>;
  previewAutopilot(): Promise<AutopilotPreview>;
  invokeGeneratePlan(): Promise<unknown>;
  uploadCapturePhoto(photo: CaptureUploadInput): Promise<{ id: string }>;
  processCapture(captureId: string): Promise<void>;
  fetchWebhookSettings(): Promise<WebhookSettingsData>;
  createWebhookConfig(payload: WebhookConfigInput): Promise<void>;
  deleteWebhookConfig(id: string): Promise<void>;
  testWebhookConfig(configId: string): Promise<unknown>;
  fetchAccountAccess(): Promise<AccountAccess>;
  inviteAccountMember(email: string): Promise<{ status: "pending" | "accepted"; email: string }>;
  removeAccountMember(userId: string): Promise<void>;
  revokeAccountInvite(inviteId: string): Promise<void>;
};
