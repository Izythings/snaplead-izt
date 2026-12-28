import { adminClient, authenticatedAccount, AuthenticationError } from "../_shared/api.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { importDirectory } from "../_shared/directory-import.ts";
import { parseDirectoryRequest, type DirectoryRequest } from "../_shared/directory.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const supabase = adminClient();
  try {
    const { accountOwnerId } = await authenticatedAccount(req, supabase);

    let request: DirectoryRequest;
    try {
      request = parseDirectoryRequest(await req.json());
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 400);
    }

    const report = await importDirectory(supabase, accountOwnerId, request);

    return json(report);
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : String(error) },
      error instanceof AuthenticationError ? 401 : 500,
    );
  }
});
