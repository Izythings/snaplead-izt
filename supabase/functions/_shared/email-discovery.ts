// Découverte d'email pro depuis le site officiel (DEV-31). Domaine pur, sans I/O :
// fetch, DNS et base de données vivent dans l'Edge Function find-email.

export type EmailStatus = "unchecked" | "valid" | "invalid_syntax" | "no_mx" | "not_found";

const EMAIL_RE = /[a-z0-9][a-z0-9._%+-]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}/gi;
const SYNTAX_RE = /^[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;

const FILE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|avif|ico|bmp|css|js|mjs|json|woff2?|ttf|eot|map|pdf|mp4|webm)$/i;
const BLOCKED_LOCAL_PARTS = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|webmaster|abuse|privacy|dpo|bounce|bounces|unsubscribe)$/;
const BLOCKED_DOMAINS = [
  "example.com", "example.org", "example.net", "domain.com", "email.com", "test.com", "votredomaine.fr", "votresite.fr",
  "sentry.io", "sentry-next.wixpress.com", "wixpress.com", "wix.com", "wixsite.com", "squarespace.com",
  "weebly.com", "godaddy.com", "ovh.com", "ovh.net", "jimdo.com", "webador.fr", "shopify.com", "wordpress.com",
  "wordpress.org", "w3.org", "schema.org", "google.com", "facebook.com", "gstatic.com",
];

export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.fr", "yahoo.com", "hotmail.fr", "hotmail.com", "outlook.fr", "outlook.com",
  "live.fr", "live.com", "msn.com", "orange.fr", "wanadoo.fr", "free.fr", "sfr.fr", "neuf.fr", "laposte.net",
  "bbox.fr", "icloud.com", "me.com", "aol.com", "gmx.fr", "gmx.com", "protonmail.com", "proton.me", "numericable.fr",
]);

const GENERIC_LOCAL_PARTS = [
  "contact", "info", "infos", "information", "informations", "devis", "accueil", "commercial", "secretariat",
  "administration", "admin", "compta", "comptabilite", "bonjour", "hello", "service", "sav", "agence", "reception",
];
const DIRECTION_LOCAL_PARTS = ["direction", "gerant", "gerante", "dirigeant", "pdg", "ceo", "president", "directeur", "directrice"];

const decodeEntities = (input: string) =>
  input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&commat;|&#64;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&amp;/gi, "&");

const deobfuscate = (input: string) =>
  input
    .replace(/\s*[\[(]\s*(?:at|arobase|@)\s*[\])]\s*/gi, "@")
    .replace(/\s*[\[(]\s*(?:dot|point)\s*[\])]\s*/gi, ".")
    .replace(/\s+\{at\}\s+|\{at\}/gi, "@");

const safeDecodeURI = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const normalizeEmail = (value: string) => value.trim().toLowerCase().replace(/^mailto:/, "").replace(/[.,;:]+$/, "");

export const isValidSyntax = (email: string | null | undefined): boolean => {
  if (!email) return false;
  const value = email.trim();
  if (value.length > 254 || value.includes("..")) return false;
  const [local] = value.split("@");
  if (!local || local.endsWith(".")) return false;
  return SYNTAX_RE.test(value);
};

export const emailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

const isRejectedCandidate = (email: string) => {
  if (!isValidSyntax(email)) return true;
  const local = email.slice(0, email.indexOf("@"));
  const domain = emailDomain(email);
  if (FILE_EXTENSIONS.test(email) || FILE_EXTENSIONS.test(domain)) return true; // x@2x.png
  if (BLOCKED_LOCAL_PARTS.test(local)) return true;
  if (/^[0-9a-f]{16,}$/.test(local)) return true; // hash de tracking
  return BLOCKED_DOMAINS.some((blocked) => domain === blocked || domain.endsWith(`.${blocked}`));
};

/** Extrait les emails candidats d'un HTML : liens mailto: + regex, avec décodage des obfuscations simples. */
export const extractEmails = (html: string): string[] => {
  if (!html) return [];
  const found = new Set<string>();
  const add = (raw: string) => {
    const email = normalizeEmail(raw);
    if (email && !isRejectedCandidate(email)) found.add(email);
  };

  const decoded = decodeEntities(html);

  for (const match of decoded.matchAll(/mailto:([^"'\s<>]+)/gi)) {
    const target = safeDecodeURI(match[1]).split("?")[0];
    for (const part of target.split(/[,;]/)) add(part);
  }

  const text = deobfuscate(safeDecodeURI(decoded.replace(/<[^>]*>/g, (tag) => (/mailto:/i.test(tag) ? tag : " "))));
  for (const match of text.matchAll(EMAIL_RE)) add(match[0]);

  return [...found];
};

/** Domaine du site (sans www.), ou null si l'URL est inexploitable. */
export const websiteDomain = (websiteUrl: string | null | undefined): string | null => {
  if (!websiteUrl) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(websiteUrl.trim()) ? websiteUrl.trim() : `https://${websiteUrl.trim()}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    return host.includes(".") ? host : null;
  } catch {
    return null;
  }
};

const belongsToDomain = (emailHost: string, siteHost: string) =>
  emailHost === siteHost || emailHost.endsWith(`.${siteHost}`);

const rank = (email: string) => {
  const local = email.slice(0, email.indexOf("@")).replace(/[^a-z]/g, "");
  if (local === "contact") return 0;
  if (DIRECTION_LOCAL_PARTS.includes(local)) return 1;
  if (!GENERIC_LOCAL_PARTS.includes(local) && /[._-]/.test(email.slice(0, email.indexOf("@")))) return 1; // prenom.nom
  if (local === "devis" || local === "info" || local === "infos") return 2;
  if (GENERIC_LOCAL_PARTS.includes(local)) return 3;
  return 4;
};

export type PickOptions = { existingEmail?: string | null };

/**
 * Choisit l'email pro le plus pertinent : domaine du site (ou sous-domaine) uniquement.
 * Les boîtes gratuites (gmail, orange…) sont rejetées sauf si identiques à l'email déjà saisi en capture.
 */
export const pickProEmail = (emails: string[], websiteUrl: string | null | undefined, options: PickOptions = {}): string | null => {
  const siteHost = websiteDomain(websiteUrl);
  const existing = options.existingEmail ? normalizeEmail(options.existingEmail) : null;
  const candidates = [...new Set(emails.map(normalizeEmail))].filter((email) => {
    if (isRejectedCandidate(email)) return false;
    if (existing && email === existing) return true;
    const host = emailDomain(email);
    if (FREE_MAIL_DOMAINS.has(host)) return false;
    return siteHost !== null && belongsToDomain(host, siteHost);
  });
  if (candidates.length === 0) return null;
  return candidates
    .map((email, index) => ({ email, index, rank: rank(email) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)[0].email;
};

/** Liens internes candidats (contact, mentions légales, à propos), au plus `limit`, hors home. */
export const findCandidatePages = (html: string, baseUrl: string, limit = 3): string[] => {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    return [];
  }
  const siteHost = base.hostname.replace(/^www\./, "");
  const scored: Array<{ url: string; score: number }> = [];
  const seen = new Set<string>([base.href.replace(/\/$/, "")]);
  for (const match of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"'#]+)[^"']*["'][^>]*>/gi)) {
    let url: URL;
    try {
      url = new URL(decodeEntities(match[1]).trim(), base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    if (url.hostname.replace(/^www\./, "") !== siteHost) continue;
    if (FILE_EXTENSIONS.test(url.pathname)) continue;
    const path = url.pathname.toLowerCase();
    const score = /contact/.test(path) ? 0 : /mentions?-?legales?|legal/.test(path) ? 1 : /a-propos|about|qui-sommes|societe|entreprise/.test(path) ? 2 : -1;
    if (score < 0) continue;
    url.hash = "";
    const key = url.href.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    scored.push({ url: url.href, score });
  }
  return scored.sort((a, b) => a.score - b.score).slice(0, limit).map((item) => item.url);
};

/** Respect de robots.txt : true si `path` est interdit pour `*` (Disallow le plus long gagne face à Allow). */
export const isDisallowedByRobots = (robotsTxt: string, path: string): boolean => {
  let applies = false;
  let inGroup = false;
  const rules: Array<{ allow: boolean; prefix: string }> = [];
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const sep = line.indexOf(":");
    if (sep < 0) continue;
    const field = line.slice(0, sep).trim().toLowerCase();
    const value = line.slice(sep + 1).trim();
    if (field === "user-agent") {
      if (!inGroup) applies = false;
      inGroup = true;
      if (value === "*") applies = true;
    } else {
      inGroup = false;
      if (!applies || !value) continue;
      if (field === "disallow") rules.push({ allow: false, prefix: value });
      if (field === "allow") rules.push({ allow: true, prefix: value });
    }
  }
  let best: { allow: boolean; prefix: string } | null = null;
  for (const rule of rules) {
    if (path.startsWith(rule.prefix) && (!best || rule.prefix.length > best.prefix.length)) best = rule;
  }
  return best ? !best.allow : false;
};

/** Détermine le statut final selon la syntaxe et la présence d'un enregistrement MX. */
export const statusFromChecks = (email: string, hasMx: boolean | null): EmailStatus => {
  if (!isValidSyntax(email)) return "invalid_syntax";
  if (hasMx === false) return "no_mx";
  return hasMx === true ? "valid" : "unchecked";
};

/** Lead exploitable en campagne : adresse vérifiée, ou pas encore vérifiée (leads existants). */
export const isEmailCampaignEligible = (status: string | null | undefined): boolean =>
  status === "valid" || status === "unchecked" || status === null || status === undefined;
