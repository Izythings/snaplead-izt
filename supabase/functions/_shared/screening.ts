// Tri des prospects avant tout envoi : entreprises exclues, métier cible, appel d'abord.
// Module pur (aucun global Deno, aucun réseau), testé sous Node.

export const fold = (value: string | null | undefined) =>
  (value ?? "").replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/æ/g, "ae").replace(/Æ/g, "AE").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export type Exclusion = { label: string; siren?: string | null; telephone?: string | null };

export type ScreenedLead = {
  nom_commercial?: string | null;
  raison_sociale?: string | null;
  siren?: string | null;
  telephone?: string | null;
  code_naf?: string | null;
  libelle_naf?: string | null;
  activite?: string | null;
  departement?: string | null;
  adresse?: string | null;
  adresse_siege?: string | null;
  is_from_photo?: boolean | null;
  autopilot_confirmed?: boolean | null;
};

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D+/g, "");

export const normalizeSiren = (value: string | null | undefined) => {
  const found = digits(value);
  return found.length === 9 ? found : found.length === 14 ? found.slice(0, 9) : null;
};

/** Les 9 derniers chiffres : « +33 6 12 34 56 78 » et « 06 12 34 56 78 » sont le même numéro. */
export const normalizePhone = (value: string | null | undefined) => {
  const found = digits(value);
  return found.length >= 9 ? found.slice(-9) : null;
};

/** Le nom exclu se retrouve en mots entiers, dans l'ordre, à l'intérieur du nom de l'entreprise. */
const containsWords = (name: string, wanted: string) => {
  const haystack = name.split(" ").filter(Boolean);
  const needle = wanted.split(" ").filter(Boolean);
  if (!needle.length || needle.length > haystack.length) return false;
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (needle.every((word, offset) => haystack[start + offset] === word)) return true;
  }
  return false;
};

/** L'exclusion qui correspond à cette entreprise, ou null. SIREN ou téléphone identique, ou nom en mots entiers. */
export const matchExclusion = <T extends Exclusion>(lead: ScreenedLead, exclusions: T[]): T | null => {
  const siren = normalizeSiren(lead.siren);
  const phone = normalizePhone(lead.telephone);
  const names = [fold(lead.nom_commercial), fold(lead.raison_sociale)].filter(Boolean);
  for (const exclusion of exclusions) {
    if (siren && normalizeSiren(exclusion.siren) === siren) return exclusion;
    if (phone && normalizePhone(exclusion.telephone) === phone) return exclusion;
    const wanted = fold(exclusion.label);
    if (wanted && names.some((name) => containsWords(name, wanted))) return exclusion;
  }
  return null;
};

/** Une séquence en cours s'arrête dès que l'entreprise devient exclue, avant chaque relance. */
export const sequenceStopReason = (lead: ScreenedLead, exclusions: Exclusion[]) => (matchExclusion(lead, exclusions) ? "entreprise exclue" : null);

// --- Métier ------------------------------------------------------------------------------------

export const normalizeNaf = (value: string | null | undefined) => (value ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");

/** Métiers explicites. « maintenance », « installation » et « travaux » seuls ne suffisent pas. */
const EXPLICIT_TRADE = /(^| )(clim\w*|froid\w*|frigo\w*|plomb\w*|chauffag\w*|electri\w*|pompes? a chaleur)( |$)/;

export const hasExplicitTrade = (...texts: Array<string | null | undefined>) => EXPLICIT_TRADE.test(fold(texts.filter(Boolean).join(" ")));

export type TradeVerdict = "ok" | "off_target" | "review";

/**
 * ok : le pilote peut écrire. off_target : hors métier, on n'y touche pas.
 * review : l'entreprise trouvée a un autre NAF alors que la photo montre un métier cible, Pablo tranche.
 * Une fiche confirmée à la main passe.
 */
export const screenTrade = (lead: ScreenedLead, allowedNaf: string[]): TradeVerdict => {
  if (lead.autopilot_confirmed) return "ok";
  const code = normalizeNaf(lead.code_naf);
  if (code) {
    if (allowedNaf.some((allowed) => normalizeNaf(allowed) === code)) return "ok";
    return lead.is_from_photo && hasExplicitTrade(lead.activite) ? "review" : "off_target";
  }
  return hasExplicitTrade(lead.activite, lead.libelle_naf) ? "ok" : "off_target";
};

// --- Appel d'abord -----------------------------------------------------------------------------

/** « 75 », « 2A », « 971 ». Retombe sur le code postal de l'adresse. */
export const departementOf = (lead: ScreenedLead): string | null => {
  const direct = (lead.departement ?? "").trim().toUpperCase();
  if (/^\d$/.test(direct)) return `0${direct}`;
  if (/^(\d{2,3}|2[AB])$/.test(direct)) return direct;
  const postal = `${lead.adresse_siege ?? ""} ${lead.adresse ?? ""}`.match(/(?<!\d)(\d{5})(?!\d)/)?.[1];
  if (!postal) return null;
  return postal.startsWith("97") ? postal.slice(0, 3) : postal.slice(0, 2);
};

export const REQUIRED_UNANSWERED_CALLS = 2;

/** Action posée par l'issue « pas de réponse » dans l'interface (voir outcomeRules). Toute autre saisie est celle de Pablo. */
export const AUTO_CALL_BACK_ACTION = "Rappeler";

/**
 * Libération d'un lead « appel d'abord » après deux appels sans réponse.
 * release : aucune action, ou seulement le « Rappeler » automatique, qu'on peut lever.
 * keep : Pablo a planifié autre chose, on n'y touche pas et le mail attend.
 */
export const callFirstRelease = (lead: { next_action_at?: string | null; next_action?: string | null }): "release" | "keep" =>
  !lead.next_action_at || (lead.next_action ?? "").trim() === AUTO_CALL_BACK_ACTION ? "release" : "keep";

export const unansweredCalls = (activities: Array<{ kind: string; outcome: string | null }>) =>
  activities.filter((activity) => activity.kind === "call" && activity.outcome === "no_answer").length;

/** « call » : pas de mail automatique, le prospect va dans les appels conseillés. */
export const screenCallFirst = (lead: ScreenedLead, callFirstDepartements: string[], unanswered: number): "mail" | "call" => {
  const departement = departementOf(lead);
  if (!departement || !callFirstDepartements.includes(departement)) return "mail";
  if (!lead.telephone || !normalizePhone(lead.telephone)) return "mail";
  return unanswered >= REQUIRED_UNANSWERED_CALLS ? "mail" : "call";
};

export type ScreenContext = { exclusions: Exclusion[]; allowedNaf: string[]; callFirstDepartements: string[]; unanswered: number };
export type ScreenResult = { action: "send" | "call" | "review" | "skip"; reason: string | null };

/** Avant le premier mail : exclusion, puis métier, puis appel d'abord. */
export const screenProspect = (lead: ScreenedLead, context: ScreenContext): ScreenResult => {
  const excluded = matchExclusion(lead, context.exclusions);
  if (excluded) return { action: "skip", reason: "entreprise exclue" };
  const trade = screenTrade(lead, context.allowedNaf);
  if (trade === "off_target") return { action: "skip", reason: "hors métier cible" };
  if (trade === "review") return { action: "review", reason: "NAF différent du métier vu sur la photo" };
  if (screenCallFirst(lead, context.callFirstDepartements, context.unanswered) === "call") return { action: "call", reason: "appel d'abord" };
  return { action: "send", reason: null };
};

// --- Photo sans nom lisible --------------------------------------------------------------------

export const hasCompanyName = (name: unknown): name is string => typeof name === "string" && fold(name).length >= 2;

/** Une recherche sans critère renvoie n'importe quelle entreprise : elle est refusée. */
export const hasSearchCriteria = (params: Record<string, string | number | null | undefined>) =>
  Object.entries(params).some(([name, value]) => name !== "api_token" && value !== null && value !== undefined && String(value).trim() !== "");

/** Lance la recherche seulement s'il y a un critère. Sinon null, sans réseau. */
export const runWithCriteria = async <T>(params: Record<string, string | number | null | undefined>, run: () => Promise<T>): Promise<T | null> =>
  hasSearchCriteria(params) ? run() : null;

export type CompanyLookupDeps = {
  searchSirene: (name: string, city?: string | null) => Promise<any>;
  findCachedLead: (siren: string) => Promise<any>;
  searchPappers: (params: Record<string, string | number | null | undefined>) => Promise<any>;
  getPappersCompany: (siren?: string | null) => Promise<any>;
};

/** Recherche de l'entreprise vue sur la photo. Sans nom lu, aucun appel : la fiche reste à compléter à la main. */
export const lookupCompany = async (extracted: { nom_commercial?: unknown; ville?: string | null }, deps: CompanyLookupDeps) => {
  if (!hasCompanyName(extracted.nom_commercial)) return { named: false, sirene: null, cached: null, pappers: null };
  const name = extracted.nom_commercial;
  const sirene = await deps.searchSirene(name, extracted.ville);
  const siren = sirene?.uniteLegale?.siren ?? sirene?.siren;
  const cached = siren ? await deps.findCachedLead(siren) : null;
  const pappersSearch = cached ? null : await deps.searchPappers({ q: name, code_postal: null });
  const pappersSiren = cached?.siren ?? pappersSearch?.resultats?.[0]?.siren ?? siren;
  const pappers = cached ?? await deps.getPappersCompany(pappersSiren);
  return { named: true, sirene, cached, pappers };
};
