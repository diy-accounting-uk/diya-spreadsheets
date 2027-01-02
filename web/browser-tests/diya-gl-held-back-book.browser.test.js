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
import { parseDiyaGlData } from "../../app/lib/diya-gl-loader.js";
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

async function open(page, held) {
  await page.goto(`${server.accountingUrl}/bst.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.DiyaGlPage && window.DiyaGlPage.manifest);
  await page
    .locator('.empty-state input[type="file"]')
    .first()
    .setInputFiles({ name: "book.json", mimeType: "application/json", buffer: Buffer.from(writeBookJson(held, lines)) });
}

const readDownload = async (download) =>
  readBookSource(new Uint8Array(fs.readFileSync(await download.path())), download.suggestedFilename());

test("a book with a field that the page does not know opens, and the saved file has the field", async ({ page }) => {
  await open(page, { ...book, entityInformation: { ...book.entityInformation, "diya-gl:mascot": "otter" } });
  await expect(page.locator(".year-table-scroll, .month-cards").first()).toBeAttached({ timeout: 30_000 });
  const saved = await readDownload(await downloadFromBookTab(page, "DIYA-GL book (.zip)"));
  expect(saved.book.entityInformation["diya-gl:mascot"]).toBe("otter");
  expect(saved.unknown).toEqual(["entityInformation.diya-gl:mascot"]);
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
