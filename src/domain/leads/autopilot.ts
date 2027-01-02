// Pilote automatique vu de l'interface. Domaine pur, sans I/O.
export type AutopilotSettings = {
  user_id: string;
  enabled: boolean;
  naf: string[];
  departements: string[];
  call_first_departements: string[];
  daily_new: number;
  paused_reason: string | null;
  last_inbound_check_at: string | null;
  last_tick_at: string | null;
  last_error: string | null;
};

export type AutopilotWeek = { written: number; followedUp: number; replies: number };
export type AutopilotChanges = Partial<Pick<AutopilotSettings, "enabled" | "naf" | "departements" | "call_first_departements" | "daily_new" | "paused_reason">>;
export type AutopilotPreview = { company: string; subject: string; personalized: boolean; messages: string[]; call: string };

export type OutreachExclusion = { id: string; label: string; siren: string | null; telephone: string | null; reason: string | null; created_at: string };
export type OutreachExclusionInput = { label: string; siren?: string | null; telephone?: string | null; reason?: string | null };
export type AutopilotState = { settings: AutopilotSettings; week: AutopilotWeek; exclusions: OutreachExclusion[] };

export const autopilotTrades = [
  { code: "43.22B", label: "Clim, froid, chauffage" },
  { code: "43.22A", label: "Plomberie" },
  { code: "43.21A", label: "Électricité" },
];

export const parseDepartements = (value: string): string[] | null => {
  const items = value.toUpperCase().split(/[\s,;]+/).filter(Boolean).map((item) => (/^\d$/.test(item) ? `0${item}` : item));
  if (!items.length || items.some((item) => !/^(0[1-9]|[1-8]\d|9[0-5]|2[AB]|97[1-46])$/.test(item) || item === "20")) return null;
  return [...new Set(items)];
};

/** Comme parseDepartements, mais une saisie vide est permise : aucun département. */
export const parseOptionalDepartements = (value: string): string[] | null => (value.trim() ? parseDepartements(value) : []);

/** Saisie d'une exclusion : un libellé, un SIREN (9 chiffres) et un téléphone facultatifs. null si invalide. */
export const parseExclusion = (input: { label: string; siren: string; telephone: string; reason: string }): OutreachExclusionInput | null => {
  const label = input.label.trim().replace(/\s+/g, " ");
  const siren = input.siren.replace(/\s+/g, "");
  const telephone = input.telephone.trim();
  // « ?? » ou « & » se réduisent à rien une fois accents et ponctuation retirés : ils ne correspondraient jamais.
  if (!label || label.length > 120 || !/[a-z0-9]/.test(label.replace(/œ/gi, "oe").replace(/æ/gi, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase())) return null;
  if (siren && !/^\d{9}$/.test(siren)) return null;
  if (telephone && telephone.replace(/\D+/g, "").length < 9) return null;
  return { label, siren: siren || null, telephone: telephone || null, reason: input.reason.trim().slice(0, 300) || null };
};

/** n8n relève les réponses toutes les 10 minutes de 7 h à 21 h : au-delà d'un week-end sans nouvelle, il est débranché. */
export const autopilotStatus = (settings: AutopilotSettings, now: Date): { tone: "on" | "off" | "warning"; label: string } => {
  if (!settings.enabled) return { tone: "off", label: "À l'arrêt" };
  if (settings.paused_reason) return { tone: "warning", label: `En pause : ${settings.paused_reason}` };
  const last = settings.last_inbound_check_at ? Date.parse(settings.last_inbound_check_at) : 0;
  if (now.getTime() - last > 12 * 3_600_000) return { tone: "warning", label: "n8n ne répond pas : rien ne part" };
  if (settings.last_error) return { tone: "warning", label: `En marche, avec un souci : ${settings.last_error}` };
  return { tone: "on", label: "En marche" };
};
