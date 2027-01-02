// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/diya-gl-held-back-book.browser.test.js
//
// A book of a later version on the page. One with a field that the page does
// not know opens as any other, and the saved file has the field. One that
// needs what the page cannot work out shows its lines, gives no figure, and
// is saved as it came.

import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { loadDiyaGlData, parseDiyaGlData } from "../../app/lib/diya-gl-loader.js";
import { readBookSource, writeBookJson } from "../../app/lib/diya-gl-interchange.js";
import { startEmbeddedServer } from "./serve.js";
import { signInToSubmit } from "./submit-session.js";
import { downloadFromBookTab } from "./diya-gl-views.js";

const ROOT = process.cwd();
const DIR = path.join(ROOT, "examples/precision-code-ltd/bst");
const { book, lines } = parseDiyaGlData(
  fs.readFileSync(path.join(DIR, "book.toml"), "utf-8"),
  fs.readFileSync(path.join(DIR, "lines.jsonl"), "utf-8"),
);
const WORDS = "These records use the tide at the quay, which this page cannot work out yet. Reload the page. Your records are not changed.";

let server;
test.beforeAll(async () => {
  server = await startEmbeddedServer();
});
test.afterAll(() => server.close());
test.beforeEach(({ context }) => signInToSubmit(context));

async function open(page, held, heldLines = lines, product = "bst") {
  await page.goto(`${server.accountingUrl}/${product}.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.DiyaGlPage && window.DiyaGlPage.manifest);
  await page
    .locator('.empty-state input[type="file"]')
    .first()
    .setInputFiles({ name: "book.json", mimeType: "application/json", buffer: Buffer.from(writeBookJson(held, heldLines)) });
}

const readDownload = async (download) =>
  readBookSource(new Uint8Array(fs.readFileSync(await download.path())), download.suggestedFilename());

test("a book with a field that the page does not know opens, and the saved file has the field", async ({ page }) => {
  await open(page, { ...book, entityInformation: { ...book.entityInformation, "diya-gl:mascot": "otter" } });
  await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
  const note = page.locator("#unknown-fields-note");
  await expect(note).toContainText(
    "This page does not know these fields, and no figure uses them. The book keeps them: entityInformation.diya-gl:mascot.",
  );
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `unknown-field-${width}.png`) });
  }
  expect((await new AxeBuilder({ page }).include("#unknown-fields-note").analyze()).violations).toEqual([]);
  await note.getByRole("button", { name: "Close this note" }).click();
  await expect(note).toHaveCount(0);
  const saved = await readDownload(await downloadFromBookTab(page, "DIYA-GL book (.zip)"));
  expect(saved.book.entityInformation["diya-gl:mascot"]).toBe("otter");
  expect(saved.unknown).toEqual(["entityInformation.diya-gl:mascot"]);
});

test("the lines of a held back Company book say which side of the journal each is on", async ({ page }) => {
  const company = loadDiyaGlData(path.join(ROOT, "examples/brickwork-pro-payroll/ltd"));
  const held = { ...company.book, documentInfo: { ...company.book.documentInfo, "diya-gl:needs": { quaysideTide: "the tide" } } };
  await open(page, held, company.lines, "ltd");
  const rows = page.locator("#held-back-lines tbody tr");
  await expect(rows).toHaveCount(company.lines.length, { timeout: 30_000 });
  await expect(rows.filter({ hasText: "Stock" }).filter({ hasText: "Opening balances" }).locator("td").nth(4)).toHaveText("Debit");
  await expect(rows.filter({ hasText: "Retained earnings" }).locator("td").nth(4)).toHaveText("Credit");
  await expect(rows.filter({ hasText: "sales" }).first().locator("td").nth(4)).toHaveText("");
  for (const row of [rows.first(), rows.last()]) {
    await expect(row.locator("td").first()).toHaveText(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    await expect(row.locator("td").last()).toHaveText(/^-?£[\d,]+\.\d\d$/);
  }
  const [list, choices] = await Promise.all([
    page.locator(".held-back-scroll").boundingBox(),
    page.locator(".start-choices").boundingBox(),
  ]);
  expect(choices.y - (list.y + list.height)).toBeGreaterThanOrEqual(12);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SHOTS_TO) await page.screenshot({ path: path.join(process.env.SHOTS_TO, `held-back-${width}.png`) });
  }
});

test("a book whose fields the page knows has no note of them", async ({ page }) => {
  await open(page, book);
  await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
  await expect(page.locator("#unknown-fields-note")).toHaveCount(0);
});

test("a book that needs what the page cannot work out shows its lines and no figure, and is saved with the need", async ({ page }) => {
  const needs = { quaysideTide: "the tide at the quay" };
  await open(page, { ...book, documentInfo: { ...book.documentInfo, "diya-gl:needs": needs } });
  await expect(page.locator("#empty-state-message")).toHaveText(WORDS, { timeout: 30_000 });
  await expect(page.locator("#held-back-lines tbody tr")).toHaveCount(lines.length);
  await expect(page.locator(".year-table-scroll, .month-cards")).toHaveCount(0);

  const downloading = page.waitForEvent("download");
  await page.locator("#held-back-save").click();
  const saved = await readDownload(await downloading);
  expect(saved.book.documentInfo["diya-gl:needs"]).toEqual(needs);
  expect(saved.lines).toHaveLength(lines.length);
});
