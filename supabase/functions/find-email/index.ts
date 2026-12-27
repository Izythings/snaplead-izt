import {
  adminClient,
  authenticatedAccount,
  AuthenticationError,
  isServiceRoleRequest,
} from "../_shared/api.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { crawlPages, PAGE_TIMEOUT_MS } from "../_shared/crawl.ts";
import {
  emailDomain,
  extractEmails,
  isValidSyntax,
  pickProEmail,
  statusFromChecks,
  websiteDomain,
  type EmailStatus,
} from "../_shared/email-discovery.ts";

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
  const visited = await crawlPages(websiteUrl);
  // Ordre de crawl = priorité de pages (home puis contact / mentions) : on garde la première page qui donne un email pro.
  for (const page of visited) {
    const email = pickProEmail(extractEmails(page.html), websiteUrl, { existingEmail });
    if (email) return { email, sourceUrl: page.url };
  }
  return null;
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
