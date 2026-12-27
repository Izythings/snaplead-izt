import { expect, test } from "@playwright/test";

test("dashboard authenticated shell renders core navigation", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Tableau de bord" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nouvelle capture" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Ouvrir le CRM" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan d'appel" }).first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Captures", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("Leads terrain", { exact: true })).toBeVisible();
  await expect(page.getByRole("main").getByText("Leads chauds", { exact: true })).toBeVisible();
});

test("crm page exposes lead filters and internal actions", async ({ page }) => {
  await page.goto("/leads");

  await expect(page.getByRole("heading", { name: "Leads" })).toBeVisible();
  await expect(page.getByPlaceholder("Entreprise, contact, email…")).toBeVisible();
  await expect(page.locator("select").first()).toBeVisible();
  await expect(page.getByText("Lignes filtrées")).toBeVisible();
  await expect(page.getByText("Entreprises", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Code NAF" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Qualification" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Campagne" })).toBeVisible();
  await expect(page.locator(".snap-panel").filter({ hasText: "Score moyen" }).first()).toBeVisible();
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

test("import page exposes batch photo workflow", async ({ page }) => {
  await page.goto("/import");

  await expect(page.getByRole("heading", { name: "Captures et fichiers de leads" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Importer des leads CSV" })).toBeVisible();
  await expect(page.getByText("Prendre ou déposer des photos")).toBeVisible();
  await expect(page.getByText("Multi-photo, EXIF GPS et date extraits avant compression et upload.")).toBeVisible();
  await expect(page.getByText("Prendre une photo", { exact: true })).toBeVisible();
  await expect(page.getByText("Parcourir les photos", { exact: true })).toBeVisible();

  const galleryInput = page.getByLabel("Parcourir les photos terrain");
  await expect(galleryInput).toHaveAttribute("multiple", "");
  await expect(galleryInput).not.toHaveAttribute("capture");
  await expect(page.getByLabel("Prendre une photo terrain")).toHaveAttribute("capture", "environment");

  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByText("Parcourir les photos", { exact: true }).click();
  const chooser = await chooserPromise;
  expect(chooser.isMultiple()).toBe(true);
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

  await expect(page.getByRole("heading", { name: "Compte partagé et intégrations" })).toBeVisible();
  await page.getByRole("button", { name: "Make" }).click();
  await expect(page.getByPlaceholder("URL webhook")).toHaveValue("https://hook.eu1.make.com/...");
  await page.getByRole("button", { name: "Zapier" }).click();
  await expect(page.getByPlaceholder("URL webhook")).toHaveValue("https://hooks.zapier.com/hooks/catch/...");
});

test("core routes do not overflow the viewport horizontally", async ({ page }) => {
  for (const route of ["/", "/import", "/captures", "/leads", "/plan"]) {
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
