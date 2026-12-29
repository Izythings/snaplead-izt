import assert from "node:assert/strict";
import test from "node:test";
import { fetchWithJwtRetry } from "../../supabase/functions/autopilot/jwt-retry.ts";

const table = "https://example.supabase.co/rest/v1/leads";
const futureJwt = { code: "PGRST303", message: "JWT issued at future" };

test("rejoue uniquement la requête PostgREST refusée et s'arrête dès le succès", async () => {
  const delays: number[] = [];
  const bodies: string[] = [];
  const body = JSON.stringify({ status: "contacted" });
  const request = fetchWithJwtRetry(async (input, init) => {
    const attempt = new Request(input, init);
    assert.equal(attempt.method, "PATCH");
    bodies.push(await attempt.text());
    return bodies.length === 1 ? Response.json(futureJwt, { status: 401 }) : Response.json({ ok: true });
  }, async (ms) => { delays.push(ms); });

  const response = await request(table, { method: "PATCH", body });
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(bodies, [body, body]);
  assert.deepEqual(delays, [1_000]);
});

test("limite l'attente cumulée à dix secondes puis restitue la dernière erreur", async () => {
  const delays: number[] = [];
  let attempts = 0;
  const request = fetchWithJwtRetry(async () => {
    attempts++;
    return Response.json({ ...futureJwt, attempt: attempts }, { status: 500 });
  }, async (ms) => { delays.push(ms); });

  const response = await request(table);
  assert.deepEqual(delays, [1_000, 2_000, 3_000, 4_000]);
  assert.equal(attempts, 5);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { ...futureJwt, attempt: 5 });
});

test("ne rejoue ni un envoi, ni un appel de fonction, ni une autre erreur", async () => {
  for (const [url, error] of [
    ["https://gmail.googleapis.com/gmail/v1/users/me/messages/send", futureJwt],
    ["https://example.supabase.co/functions/v1/find-email", futureJwt],
    [table, { ...futureJwt, message: "JWT expired" }],
    [table, { ...futureJwt, code: "PGRST301" }],
  ] as const) {
    const request = fetchWithJwtRetry(
      async () => Response.json(error, { status: 401 }),
      async () => assert.fail("attente inattendue"),
    );
    const response = await request(url, { method: "POST" });
    assert.deepEqual(await response.json(), error);
  }
});

test("propage une panne réseau sans réessayer et préserve les erreurs non JSON", async () => {
  let attempts = 0;
  const request = fetchWithJwtRetry(async () => {
    attempts++;
    if (attempts === 1) throw new TypeError("fetch failed");
    return new Response("Bad gateway", { status: 502 });
  }, async () => assert.fail("attente inattendue"));

  await assert.rejects(request(table), /fetch failed/);
  assert.equal(await (await request(table)).text(), "Bad gateway");
  assert.equal(attempts, 2);
});
