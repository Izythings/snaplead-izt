// Accès réseau et base de l'import annuaire, partagé par `import-directory` et `autopilot`.
import type { adminClient } from "./api.ts";
import {
  buildSearchParams,
  DIRECTORY_API_URL,
  runDirectoryImport,
  type DirectoryPage,
  type DirectoryRequest,
  type LeadRow,
} from "./directory.ts";

// API publique gratuite, sans clé. Aucun secret requis.
const MAX_RETRIES = 3;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const fetchDirectoryPage = async (request: DirectoryRequest, page: number): Promise<DirectoryPage> => {
  const url = `${DIRECTORY_API_URL}?${buildSearchParams(request, page)}`;
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, { headers: { accept: "application/json" } });
    if (response.ok) {
      const data = await response.json();
      return {
        results: Array.isArray(data.results) ? data.results : [],
        totalResults: typeof data.total_results === "number" ? data.total_results : null,
        totalPages: typeof data.total_pages === "number" ? data.total_pages : null,
      };
    }
    // 429 : limite de débit atteinte, on respecte Retry-After. 5xx : on retente avec un délai croissant.
    if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES) {
      const retryAfter = Number(response.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : 1000 * (attempt + 1));
      continue;
    }
    throw new Error(`Annuaire des entreprises : HTTP ${response.status}`);
  }
};

export const importDirectory = (supabase: ReturnType<typeof adminClient>, accountOwnerId: string, request: DirectoryRequest) =>
  runDirectoryImport(request, {
    fetchPage: (page) => fetchDirectoryPage(request, page),
    sleep,
    findExistingSirens: async (sirens) => {
      const { data, error } = await supabase.from("leads").select("siren").eq("user_id", accountOwnerId).in("siren", sirens);
      if (error) throw error;
      return new Set((data ?? []).map((row: { siren: string }) => row.siren));
    },
    // ignoreDuplicates => ON CONFLICT DO NOTHING : une ligne existante (qualification, campagne…) n'est jamais modifiée.
    insertRows: async (rows: LeadRow[]) => {
      const { data, error } = await supabase
        .from("leads")
        .upsert(rows.map((row) => ({ ...row, user_id: accountOwnerId })), { onConflict: "user_id,import_key", ignoreDuplicates: true })
        .select("import_key");
      if (error) throw error;
      return (data ?? []).map((row: { import_key: string }) => row.import_key);
    },
  });
