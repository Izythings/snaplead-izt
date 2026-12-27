import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractEmails,
  findCandidatePages,
  isDisallowedByRobots,
  isEmailCampaignEligible,
  isValidSyntax,
  pickProEmail,
  statusFromChecks,
} from "../../supabase/functions/_shared/email-discovery.ts";

test("extraction mailto et texte brut, minuscules et dédoublonnage", () => {
  const html = `<a href="mailto:Contact@Plomberie-Dupont.fr?subject=Devis">Écrire</a><p>contact@plomberie-dupont.fr ou Jean.Dupont@plomberie-dupont.fr</p>`;
  assert.deepEqual(extractEmails(html).sort(), ["contact@plomberie-dupont.fr", "jean.dupont@plomberie-dupont.fr"]);
});

test("extraction des obfuscations courantes", () => {
  assert.deepEqual(extractEmails("<p>info&#64;clim-sud.fr</p>"), ["info@clim-sud.fr"]);
  assert.deepEqual(extractEmails("<p>devis [at] clim-sud [dot] fr</p>"), ["devis@clim-sud.fr"]);
  assert.deepEqual(extractEmails("<p>direction (at) clim-sud.fr</p>"), ["direction@clim-sud.fr"]);
  assert.deepEqual(extractEmails(`<a href="mailto:&#99;ontact&#64;clim-sud.fr">x</a>`), ["contact@clim-sud.fr"]);
});

test("rejet des images, noreply et hébergeurs", () => {
  const html = `<img src="logo@2x.png"> x@2x.png noreply@clim-sud.fr no-reply@clim-sud.fr abc@sentry.io user@example.com 0123456789abcdef0123@wixpress.com`;
  assert.deepEqual(extractEmails(html), []);
});

test("pickProEmail : rejet hors domaine et boîtes gratuites", () => {
  assert.equal(pickProEmail(["jean@gmail.com", "x@autre-site.fr"], "https://www.clim-sud.fr"), null);
  assert.equal(pickProEmail(["info@clim-sud.fr"], "clim-sud.fr"), "info@clim-sud.fr");
  assert.equal(pickProEmail(["info@mail.clim-sud.fr"], "https://clim-sud.fr/contact"), "info@mail.clim-sud.fr");
  assert.equal(pickProEmail(["info@evilclim-sud.fr"], "https://clim-sud.fr"), null);
});

test("pickProEmail : gmail accepté seulement s'il est identique à l'email déjà saisi", () => {
  assert.equal(pickProEmail(["jean@gmail.com"], "https://clim-sud.fr", { existingEmail: "Jean@gmail.com" }), "jean@gmail.com");
});

test("pickProEmail : priorité contact@ > nominatif/direction > devis/info > autres", () => {
  const site = "https://clim-sud.fr";
  assert.equal(pickProEmail(["info@clim-sud.fr", "devis@clim-sud.fr", "contact@clim-sud.fr", "jean.dupont@clim-sud.fr"], site), "contact@clim-sud.fr");
  assert.equal(pickProEmail(["info@clim-sud.fr", "jean.dupont@clim-sud.fr", "zz@clim-sud.fr"], site), "jean.dupont@clim-sud.fr");
  assert.equal(pickProEmail(["zz@clim-sud.fr", "devis@clim-sud.fr"], site), "devis@clim-sud.fr");
  assert.equal(pickProEmail(["compta@clim-sud.fr", "pierre@clim-sud.fr", "info@clim-sud.fr"], site), "info@clim-sud.fr");
});

test("syntaxe", () => {
  for (const bad of ["", "abc", "a@b", "a@@b.fr", "a b@c.fr", "a..b@c.fr", "@c.fr", "a@c.f"]) {
    assert.equal(isValidSyntax(bad), false, bad);
  }
  for (const good of ["contact@clim-sud.fr", "j.dupont+devis@sub.clim-sud.fr"]) assert.equal(isValidSyntax(good), true, good);
});

test("statut selon MX et éligibilité campagne", () => {
  assert.equal(statusFromChecks("a@clim-sud.fr", true), "valid");
  assert.equal(statusFromChecks("a@clim-sud.fr", false), "no_mx");
  assert.equal(statusFromChecks("a@clim-sud.fr", null), "unchecked");
  assert.equal(statusFromChecks("pas un email", true), "invalid_syntax");
  assert.equal(isEmailCampaignEligible("valid"), true);
  assert.equal(isEmailCampaignEligible("unchecked"), true);
  for (const status of ["no_mx", "invalid_syntax", "not_found"]) assert.equal(isEmailCampaignEligible(status), false);
});

test("pages candidates : contact, mentions légales, à propos, même domaine, max 3", () => {
  const html = `<a href="/contact">c</a><a href="/mentions-legales">m</a><a href="https://clim-sud.fr/a-propos">a</a><a href="/nos-realisations">x</a><a href="https://facebook.com/contact">f</a><a href="/contact-pro">c2</a>`;
  assert.deepEqual(findCandidatePages(html, "https://clim-sud.fr/"), ["https://clim-sud.fr/contact", "https://clim-sud.fr/contact-pro", "https://clim-sud.fr/mentions-legales"]);
});

test("robots.txt", () => {
  const robots = "User-agent: *\nDisallow: /contact\nAllow: /contact/ok\n";
  assert.equal(isDisallowedByRobots(robots, "/contact"), true);
  assert.equal(isDisallowedByRobots(robots, "/contact/ok"), false);
  assert.equal(isDisallowedByRobots(robots, "/mentions"), false);
  assert.equal(isDisallowedByRobots("User-agent: Googlebot\nDisallow: /", "/"), false);
});
