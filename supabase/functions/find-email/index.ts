import {
  adminClient,
  authenticatedAccount,
  AuthenticationError,
  isServiceRoleRequest,
} from "../_shared/api.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import {
  emailDomain,
  extractEmails,
  findCandidatePages,
  isDisallowedByRobots,
  isValidSyntax,
  pickProEmail,
  statusFromChecks,
  websiteDomain,
  type EmailStatus,
} from "../_shared/email-discovery.ts";

const USER_AGENT = "ScoviBot/1.0 (+https://karaycrm.fr; recherche d'un contact professionnel public)";
const PAGE_TIMEOUT_MS = 8000;
const MAX_PAGE_BYTES = 500 * 1024;
const MAX_EXTRA_PAGES = 3;

const normalizeWebsite = (value: string) => (/^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`);

const readLimited = async (response: Response): Promise<string> => {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_PAGE_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.length;
  }
  await reader.cancel().catch(() => undefined);
  const merged = new Uint8Array(Math.min(total, MAX_PAGE_BYTES));
  let offset = 0;
  for (const chunk of chunks) {
    const slice = chunk.subarray(0, merged.length - offset);
    merged.set(slice, offset);
    offset += slice.length;
    if (offset >= merged.length) break;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
};

const fetchText = async (url: string, accept = "text/html,application/xhtml+xml"): Promise<{ text: string; finalUrl: string } | null> => {
  try {
    const response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept },
      redirect: "follow",
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const type = response.headers.get("content-type") ?? "";
    if (type && !/text\/|html|xml/i.test(type)) return null;
    return { text: await readLimited(response), finalUrl: response.url || url };
  } catch {
    return null;
  }
};

const robotsAllows = async (origin: string, path: string, cache: Map<string, string>) => {
  if (!cache.has(origin)) {
    const robots = await fetchText(`${origin}/robots.txt`, "text/plain");
    cache.set(origin, robots?.text ?? "");
  }
  return !isDisallowedByRobots(cache.get(origin) ?? "", path || "/");
};

/** MX via DNS-over-HTTPS. true/false si la réponse est exploitable, null si le DNS est injoignable. */
const hasMxRecord = async (domain: string): Promise<boolean | null> => {
  try {
    const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data.Status === 3) return false; // NXDOMAIN
    if (data.Status !== 0) return null;
    const mx = (data.Answer ?? []).filter((record: { type: number; data?: string }) => record.type === 15 && record.data && record.data.trim() !== "." && record.data.trim() !== "0 .");
    return mx.length > 0;
  } catch {
    return null;
  }
};

const verify = async (email: string): Promise<EmailStatus> => {
  if (!isValidSyntax(email)) return "invalid_syntax";
  return statusFromChecks(email, await hasMxRecord(emailDomain(email)));
};

const crawlSite = async (websiteUrl: string, existingEmail: string | null) => {
  const home = normalizeWebsite(websiteUrl);
  let homeUrl: URL;
  try {
    homeUrl = new URL(home);
  } catch {
    return null;
  }
  const robotsCache = new Map<string, string>();
  const visited: Array<{ url: string; html: string }> = [];

  if (await robotsAllows(homeUrl.origin, homeUrl.pathname, robotsCache)) {
    const page = await fetchText(homeUrl.href);
    if (page) visited.push({ url: page.finalUrl, html: page.text });
  }
  if (visited.length === 0) return null;

  const candidates = findCandidatePages(visited[0].html, visited[0].url, MAX_EXTRA_PAGES);
  for (const candidate of candidates) {
    const url = new URL(candidate);
    if (!(await robotsAllows(url.origin, url.pathname, robotsCache))) continue;
    const page = await fetchText(url.href);
    if (page) visited.push({ url: page.finalUrl, html: page.text });
  }

  // Ordre de crawl = priorité de pages (home puis contact / mentions) : on garde la première page qui donne un email pro.
  for (const page of visited) {
    const email = pickProEmail(extractEmails(page.html), websiteUrl, { existingEmail });
    if (email) return { email, sourceUrl: page.url };
  }
  const all = visited.flatMap((page) => extractEmails(page.html));
  const email = pickProEmail(all, websiteUrl, { existingEmail });
  return email ? { email, sourceUrl: visited[0].url } : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const supabase = adminClient();

  try {
    const accountOwnerId = isServiceRoleRequest(req)
      ? null
      : (await authenticatedAccount(req, supabase)).accountOwnerId;
    const body = await req.json();
    if (!body.lead_id) return json({ error: "lead_id is required" }, 400);

    let leadQuery = supabase.from("leads").select("*").eq("id", body.lead_id);
    if (accountOwnerId) leadQuery = leadQuery.eq("user_id", accountOwnerId);
    const { data: lead, error: leadError } = await leadQuery.single();
    if (leadError) throw leadError;

    const now = new Date().toISOString();
    let update: Record<string, unknown>;

    if (lead.email) {
      // Email déjà présent : jamais d'écrasement, on vérifie seulement.
      update = { email_status: await verify(lead.email), email_checked_at: now };
    } else {
      const website = lead.website_url || lead.site_web;
      const found = website && websiteDomain(website) ? await crawlSite(website, null) : null;
      if (found) {
        update = {
          email: found.email,
          email_source: "website",
          email_source_url: found.sourceUrl,
          email_status: await verify(found.email),
          email_checked_at: now,
        };
      } else {
        update = { email_status: "not_found", email_checked_at: now };
      }
    }

    const { data: updated, error: updateError } = await supabase
      .from("leads")
      .update(update)
      .eq("id", lead.id)
      .select("*")
      .single();
    if (updateError) throw updateError;

    return json({ lead: updated });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json({ error: message }, error instanceof AuthenticationError ? 401 : 500);
  }
});
