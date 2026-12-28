// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// special-rate-car-words.test.js — the article on where a car goes and the
// guides' rate table name the cells that each workbook reads for the special
// rate: the column of the row that takes the S, and the cell of the rate.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildSheetMap, readCellValue } from "../lib/xlsx-parts.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PUBLIC = resolve(ROOT, "web", "spreadsheets.diyaccounting.co.uk", "public");
const read = (path) => readFileSync(resolve(PUBLIC, path), "utf8").replace(/\s+/g, " ");
const ARTICLE = "articles/where-does-a-car-go-in-the-fixed-assets-workbook";

async function sheetOf(file, name) {
  const zip = await JSZip.loadAsync(readFileSync(resolve(ROOT, "app", "templates", file)));
  return zip.file((await buildSheetMap(zip)).get(name)).async("string");
}

// The first Cars row for a car bought in the year, and its writing down allowance cell.
const PACKAGES = [
  ["Company Accounts", "ltd/Fixedassets.xlsx", "Schedule", "R97", "AJ"],
  ["Self Employed", "se/Fixedassets.xlsx", "Schedule", "S97", "AB"],
  ["Basic Sole Trader", "bst/bst-excel.xlsx", "Fixed Assets", "L97", "S"],
  ["Taxi Driver", "taxi/taxi-excel.xlsx", "Fixed Assets", "J47", "R"],
];

describe.each(PACKAGES)("the special rate marker of %s", (title, file, sheet, cell, column) => {
  it("is in the column that the article names", async () => {
    const xml = await sheetOf(file, sheet);
    const formula = xml.match(new RegExp(`<c r="${cell}"[^>]*><f>([^<]*)</f>`))[1].replaceAll("&quot;", '"');
    expect(formula).toContain(`${column}${cell.replace(/\D/g, "")}="S"`);
    const words = `${title}: column ${column} of the ${sheet}`;
    expect(read(`${ARTICLE}.md`)).toContain(`- ${words}`);
    expect(read(`${ARTICLE}.html`)).toContain(`<li>${words}`);
  });
});

describe("the rate table of a sole trader's guide", () => {
  it.each([
    ["bst", "bst/bst-excel.xlsx"],
    ["taxi", "taxi/taxi-excel.xlsx"],
    ["se", "se/Financialaccounts.xlsx"],
  ])("names the cell that holds the special rate in the %s workbook", async (page, file) => {
    expect(readCellValue(await sheetOf(file, "Admin"), "G6")).toBe(0.06);
    expect(read(`guides/${page}.html`)).toContain("<code>Admin!G4</code>, <code>Admin!G5</code>, <code>Admin!G6</code>)</caption>");
  });
});
