// Lecture légère d'un site public : accueil et quelques pages utiles, robots.txt respecté.
import { findCandidatePages, isDisallowedByRobots } from "./email-discovery.ts";

const USER_AGENT = "ScoviBot/1.0 (+https://karaycrm.fr; recherche d'un contact professionnel public)";
export const PAGE_TIMEOUT_MS = 8000;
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

/** Accueil puis au plus 3 pages (contact, mentions, à propos). Vide si le site est injoignable ou interdit aux robots. */
export const crawlPages = async (websiteUrl: string): Promise<Array<{ url: string; html: string }>> => {
  let home: URL;
  try {
    home = new URL(normalizeWebsite(websiteUrl));
  } catch {
    return [];
  }
  const robotsCache = new Map<string, string>();
  if (!(await robotsAllows(home.origin, home.pathname, robotsCache))) return [];
  const first = await fetchText(home.href);
  if (!first) return [];

  const visited = [{ url: first.finalUrl, html: first.text }];
  for (const candidate of findCandidatePages(first.text, first.finalUrl, MAX_EXTRA_PAGES)) {
    const url = new URL(candidate);
    if (!(await robotsAllows(url.origin, url.pathname, robotsCache))) continue;
    const page = await fetchText(url.href);
    if (page) visited.push({ url: page.finalUrl, html: page.text });
  }
  return visited;
};
