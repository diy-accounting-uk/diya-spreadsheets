// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// date-cells.test.js — a date cell (t="d") holds its day as ISO 8601 text. Every
// reader of a cell takes it as the serial of that day, as a program that marks
// the same date as a number writes it.

import { describe, it, expect } from "vitest";
import { createContext, runInContext } from "node:vm";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import JSZip from "jszip";
import { refreshZipCachedValues } from "../lib/cached-values.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { sheetCells } from "../lib/workbook-recalc.js";
import { workbookSetFromWorkbook } from "../lib/workbook-set.js";
import { buildSheetMap, readCellValue } from "../lib/xlsx-parts.js";

const NINTH_OF_JUNE_2025 = 45817;
const dateCell = (text) => `<row r="5"><c r="A5" s="3" t="d"><v>${text}</v></c><c r="B5"><v>7</v></c></row>`;

describe("a date cell", () => {
  it.each([["2025-06-09"], ["2025-06-09T00:00:00"], ["2025-06-09T14:30:00.000Z"]])("reads as its day: %s", (text) => {
    expect(readCellValue(dateCell(text), "A5")).toBe(NINTH_OF_JUNE_2025);
  });

  it.each([["next June"], ["2026-02-31"], ["2025-02-29"], ["2026-13-01"], ["2026-04-31T00:00:00"], ["2026-06-00"]])(
    "reads as its own text where that names no day: %s",
    (text) => {
      expect(readCellValue(dateCell(text), "A5")).toBe(text);
    },
  );

  it("reads 29 February of a leap year as its day", () => {
    expect(readCellValue(dateCell("2024-02-29"), "A5")).toBe(45351);
  });
});

describe("a workbook with a date cell", () => {
  const directory = resolve(process.cwd(), "examples/bst-latest");
  const [name] = readdirSync(directory).filter((file) => file.endsWith(".xlsx"));

  async function withDateCell(text = "2025-06-09") {
    const written = await applyCellWrites(
      readFileSync(resolve(directory, name)),
      { PurchasesJun: { A250: NINTH_OF_JUNE_2025, B250: "Example Seller", E250: "o", G250: 12 } },
      { refreshFormulaResults: false },
    );
    const zip = await JSZip.loadAsync(written);
    const path = (await buildSheetMap(zip)).get("PurchasesJun");
    const xml = await zip.file(path).async("string");
    const cell = /<c r="A250"([^>]*)><v>45817<\/v><\/c>/;
    expect(xml).toMatch(cell);
    zip.file(path, xml.replace(cell, `<c r="A250"$1 t="d"><v>${text}</v></c>`));
    return zip.generateAsync({ type: "nodebuffer" });
  }

  it("has no day on the books page where its text names none", async () => {
    const page = createContext({ window: {} });
    runInContext(readFileSync(resolve(process.cwd(), "web/diya-gl.co.uk/public/xlsx-cells.js"), "utf8"), page);
    const set = page.window.DiyaGlXlsxCells.withCellReaders(await workbookSetFromWorkbook(name, await withDateCell("2026-02-31")));
    expect(await set.readCell(name, "PurchasesJun", "A250")).toBe("2026-02-31");
  }, 60000);

  it("has the same day for the recalculation check, the books page and a formula that reads it", async () => {
    const bytes = await withDateCell();
    expect((await sheetCells(bytes)).get("PurchasesJun!A250").value).toBe(NINTH_OF_JUNE_2025);

    const page = createContext({ window: {} });
    runInContext(readFileSync(resolve(process.cwd(), "web/diya-gl.co.uk/public/xlsx-cells.js"), "utf8"), page);
    const set = page.window.DiyaGlXlsxCells.withCellReaders(await workbookSetFromWorkbook(name, bytes));
    expect(await set.readCell(name, "PurchasesJun", "A250")).toBe(NINTH_OF_JUNE_2025);
    expect(await set.readCell(name, "PurchasesJun", "G250")).toBe(12);

    const zip = await JSZip.loadAsync(bytes);
    const path = (await buildSheetMap(zip)).get("PurchasesJun");
    const xml = await zip.file(path).async("string");
    zip.file(path, xml.replace(/<c r="B250"[^>]*>(?:(?!<\/c>)[\s\S])*<\/c>/, '<c r="B250"><f>A250+1</f><v>0</v></c>'));
    await refreshZipCachedValues(zip);
    expect(readCellValue(await zip.file(path).async("string"), "B250")).toBe(NINTH_OF_JUNE_2025 + 1);
  }, 60000);
});
