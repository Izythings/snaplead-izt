const delaysMs = [1_000, 2_000, 3_000, 4_000];
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// PostgREST refuse le JWT avant d'exécuter la requête, y compris pour une écriture.
// On ne rejoue jamais l'action du pilote qui a déclenché cette requête.
export const fetchWithJwtRetry = (send = fetch, wait = sleep): typeof fetch => async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!url.pathname.startsWith("/rest/v1/")) return send(input, init);

  const request = new Request(input, init);
  for (const delay of delaysMs) {
    const response = await send(request.clone());
    if (response.ok) return response;

    const error = await response.clone().json().catch(() => null);
    if (error?.code !== "PGRST303" || error.message !== "JWT issued at future") return response;
    await wait(delay);
  }
  return send(request);
};
