import { expect, test } from "@playwright/test";

test("home shows the agenda shell and no photo entry point", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Aujourd'hui", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Nouveau lead" }).filter({ visible: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Captures" })).toHaveCount(0);
  await page.goto("/captures");
  await expect(page.getByRole("heading", { name: "Aujourd'hui", level: 1 })).toBeVisible();
});

test("crm page exposes lead filters and internal actions", async ({ page }) => {
  await page.goto("/leads");

  await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();
  await expect(page.getByPlaceholder("Entreprise, contact, note…")).toBeVisible();
  await expect(page.getByText(/0 ligne · 0 entreprise/)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Campagne" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Code NAF" })).toHaveCount(0);
  await page.getByRole("button", { name: "Filtres" }).click();
  await expect(page.getByRole("combobox", { name: "Code NAF" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Qualification" })).toBeVisible();
  const scoreHeader = page.getByRole("button", { name: /Trier par Score/ });
  if (await scoreHeader.isVisible()) {
    await scoreHeader.click();
    await expect(page).toHaveURL(/sort=score-asc/);
    await scoreHeader.click();
    await expect(page).toHaveURL(/sort=score-desc/);
  }

  const firstRowCheckbox = page.getByRole("checkbox", { name: /^Sélectionner (?!les résultats)/ }).first();
  if (await firstRowCheckbox.isVisible()) {
    await firstRowCheckbox.check();
    await expect(page.getByRole("button", { name: "Qualifier" })).toBeVisible();
    await page.getByRole("button", { name: "Qualifier" }).click();
    await expect(page.getByRole("button", { name: "Leads uniquement" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Contacts uniquement" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Leads et contacts" })).toBeVisible();
  }
});

test("import page offers CSV and directory, not photos", async ({ page }) => {
  await page.goto("/import");

  await expect(page.getByRole("heading", { name: "Importer des leads", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Importer des leads CSV" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Importer depuis l'annuaire" })).toBeVisible();
  await expect(page.getByText("Prendre ou déposer des photos")).toHaveCount(0);
});

test("mobile navigation stays visible without scrolling", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("mobile"), "Mobile-only behavior");
  await page.goto("/");

  const dock = page.getByRole("navigation", { name: "Navigation principale" });
  await expect(dock).toBeVisible();
  const box = await dock.boundingBox();
  const viewport = page.viewportSize();

  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height);
});

test("lead CSV pair is merged and deduplicated before import", async ({ page }) => {
  await page.goto("/import");

  const csvInputs = page.locator('input[type="file"][accept*=".csv"]');
  await csvInputs.nth(0).setInputFiles("Documents/leads_1780840344527.csv");
  await csvInputs.nth(1).setInputFiles("Documents/contacts_1780840350344.csv");

  await expect(page.getByText("10 lead(s) détecté(s)")).toBeVisible();
  await expect(page.getByText("6 avec email, prêts pour campagne")).toBeVisible();
  await expect(page.getByRole("button", { name: "Importer les leads" })).toBeEnabled();
});

test("import page accepts JPEG and HEIC captures", async ({ page }) => {
  test.skip(true, "Photos masquées : PHOTO_CAPTURE_ENABLED = false");
  await page.route("https://api-adresse.data.gouv.fr/**", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        features: [{
          properties: {
            city: "Paris",
            context: "75, Paris, Île-de-France",
            label: "Paris",
          },
        }],
      }),
    });
  });
  await page.goto("/import");

  await page.getByLabel("Parcourir les photos terrain").setInputFiles([
    "e2e/fixtures/capture-sample.jpg",
    "e2e/fixtures/capture-sample.heic",
  ]);

  const jpeg = page.locator("article").filter({ hasText: "capture-sample.jpg" });
  await expect(jpeg).toContainText("Paris");
  await expect(jpeg).toContainText("48.85667, 2.35222");
  await expect(jpeg).toContainText("2026");

  const heic = page.locator("article").filter({ hasText: "capture-sample.heic" });
  await expect(heic).toContainText("GPS absent");
  await expect(heic).toContainText("Date absente");
});

test("plan page exposes generation and csv actions", async ({ page }) => {
  await page.goto("/plan");

  await expect(page.getByRole("heading", { name: "Plan d'appel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Générer" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Push all" })).toHaveCount(0);
});

test("settings page can prefill webhook presets", async ({ page }) => {
  await page.goto("/settings");

  await expect(page.getByRole("heading", { name: "Pilote, accès et intégrations" })).toBeVisible();
  await page.getByRole("button", { name: "Make" }).click();
  await expect(page.getByPlaceholder("URL webhook")).toHaveValue("https://hook.eu1.make.com/...");
  await page.getByRole("button", { name: "Zapier" }).click();
  await expect(page.getByPlaceholder("URL webhook")).toHaveValue("https://hooks.zapier.com/hooks/catch/...");
});

test("core routes do not overflow the viewport horizontally", async ({ page }) => {
  for (const route of ["/", "/import", "/leads", "/plan"]) {
    await page.goto(route);
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(dimensions.content, `${route} should fit the viewport`).toBeLessThanOrEqual(dimensions.viewport);
  }
});

test("bulk email check verifies emails and searches each company site once", async ({ page }) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  const base = { created_at: "2026-12-01T10:00:00Z", status: "identified", campaign_status: "not_started", company_qualification_status: "pending", company_qualification_score: null, email_status: "unchecked", email: null, site_web: null };
  const leads = [
    { ...base, id: "a", nom_commercial: "Alpha Froid", email: "contact@alpha.test" },
    { ...base, id: "b", nom_commercial: "Beta Elec", contact_first_name: "Un", site_web: "beta.test", source_external_id: "beta" },
    { ...base, id: "c", nom_commercial: "Beta Elec", contact_first_name: "Deux", site_web: "beta.test", source_external_id: "beta" },
    { ...base, id: "d", nom_commercial: "Delta Plomberie" },
  ];
  const checked: string[] = [];
  await page.route("**/rest/v1/leads*", (route) => route.fulfill({ headers: cors, json: leads }));
  await page.route("**/functions/v1/find-email", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: cors });
    const { lead_id } = route.request().postDataJSON();
    checked.push(lead_id);
    return route.fulfill({ headers: cors, json: { lead: { id: lead_id, email_status: lead_id === "a" ? "no_mx" : "valid" } } });
  });

  await page.goto("/leads");
  await page.getByRole("checkbox", { name: "Sélectionner les résultats filtrés" }).filter({ visible: true }).check();
  await page.getByRole("button", { name: "Vérifier emails (2)" }).click();
  await expect(page.getByText("Emails : 1 trouvé(s) · 1 valide(s) · 1 invalide(s)", { exact: true })).toBeVisible();
  expect(checked.sort()).toEqual(["a", "b"]);
});

const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const agendaLead = (id: string, overrides: Record<string, unknown>) => ({
  id, created_at: "2026-12-01T10:00:00Z", status: "contacted", campaign_status: "not_started", company_qualification_status: "pending", company_qualification_score: null,
  contact_qualification_status: "pending", contact_qualification_score: null, confidence_score: null, email_status: "unchecked", email: null, telephone: "0590000000", next_action_at: null, next_action: null, notes: null, ...overrides,
});

test("logging a call from the agenda sets outcome and next action", async ({ page }) => {
  const leads = [
    agendaLead("late", { nom_commercial: "Froid Retard", next_action_at: day(-2), next_action: "Rappeler" }),
    agendaLead("new", { nom_commercial: "Elec Neuf", status: "actionable" }),
  ];
  let logged: Record<string, unknown> | null = null;
  await page.route("**/rest/v1/leads*", (route) => route.fulfill({ headers: cors, json: leads }));
  await page.route("**/rest/v1/rpc/log_lead_activity", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers: cors });
    logged = route.request().postDataJSON();
    return route.fulfill({ status: 204, headers: cors });
  });

  await page.goto("/");
  await expect(page.getByRole("region", { name: "En retard" })).toContainText("Froid Retard");
  await expect(page.getByRole("region", { name: "À démarrer" })).toContainText("Elec Neuf");
  await page.getByRole("button", { name: "Noter un échange avec Froid Retard" }).click();
  await page.getByRole("button", { name: "Intéressé", exact: true }).click();
  await expect(page.getByLabel("Action à faire")).toHaveValue("Relancer");
  await page.getByRole("textbox", { name: "Note", exact: true }).fill("Utilise Excel");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(logged).toMatchObject({ p_lead_id: "late", p_kind: "call", p_outcome: "interested", p_status: "interested", p_body: "Utilise Excel", p_next_action: "Relancer" });
  expect(logged!.p_next_action_at).not.toBeNull();
});

test("a failed save keeps the dialog open with the reason", async ({ page }) => {
  await page.route("**/rest/v1/leads*", (route) => route.fulfill({ headers: cors, json: [agendaLead("a", { nom_commercial: "Alpha", next_action_at: day(0) })] }));
  await page.route("**/rest/v1/rpc/log_lead_activity", (route) =>
    route.request().method() === "OPTIONS" ? route.fulfill({ headers: cors }) : route.fulfill({ status: 400, headers: cors, json: { message: "Lead introuvable" } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Noter un échange avec Alpha" }).click();
  await page.getByRole("textbox", { name: "Note", exact: true }).fill("Texte à garder");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("alert")).toContainText("Lead introuvable");
  await expect(page.getByRole("textbox", { name: "Note", exact: true })).toHaveValue("Texte à garder");
});

test("autopilot can be tuned, previewed and switched on", async ({ page }) => {
  let settings = { user_id: "u", enabled: false, naf: ["43.22B"], departements: ["75"], daily_new: 10, paused_reason: null, last_inbound_check_at: new Date().toISOString(), last_tick_at: null, last_error: null };
  const updates: Array<Record<string, unknown>> = [];
  const headers = { ...cors, "access-control-expose-headers": "*" };
  await page.route("**/rest/v1/outreach_*", (route) => route.fulfill({ headers: { ...headers, "content-range": "0-0/3" }, json: [] }));
  await page.route("**/rest/v1/autopilot_settings*", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
    if (route.request().method() === "PATCH") {
      updates.push(route.request().postDataJSON());
      settings = { ...settings, ...route.request().postDataJSON() };
      return route.fulfill({ status: 204, headers });
    }
    return route.fulfill({ headers, json: settings });
  });
  await page.route("**/functions/v1/autopilot", (route) => route.request().method() === "OPTIONS" ? route.fulfill({ headers }) : route.fulfill({ headers, json: { company: "Froid Test", subject: "vos chambres froides", personalized: true, messages: ["Un", "Deux", "Trois"], call: "Ouverture" } }));

  await page.goto("/settings");
  const panel = page.getByRole("region", { name: "Pilote automatique" });
  await expect(panel).toContainText("À l'arrêt");
  await panel.getByLabel("Départements").fill("75, Paris");
  await expect(panel.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await panel.getByLabel("Départements").fill("75, 971");
  await panel.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0]).toEqual({ naf: ["43.22B"], departements: ["75", "971"], call_first_departements: [], daily_new: 10 });
  await panel.getByRole("button", { name: "Voir un exemple" }).click();
  await expect(page.getByRole("dialog")).toContainText("Froid Test");
  await page.getByRole("dialog").getByRole("button", { name: "Fermer" }).click();
  await panel.getByRole("button", { name: "Mettre en marche" }).click();
  await expect(panel).toContainText("En marche");
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Pilote automatique" })).toContainText("3 premiers mails, 3 relances, 3 réponses");
});
