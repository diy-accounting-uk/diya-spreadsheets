// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// final-trading-date-recalc.test.js — a Basic Sole Trader or Taxi Driver book
// that states its final date of trading gives the figures its workbook gives,
// recalculated by LibreOffice, for assets sold above and below their value and
// assets kept. The Self Employed book's are in se-asset-sale-pools-recalc.test.js.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { generateSpreadsheet } from "../lib/generator.js";
import { hasLibreOffice, runSpreadsheet, toExcelSerial } from "../lib/spreadsheet-runner.js";
import { diyaGlToScenario } from "../lib/diya-gl-loader.js";
import { calculateFromDiyaGl } from "../lib/diya-gl-calculator.js";
import { validateBook } from "../lib/diya-gl-schema.js";
import { calculateExpectedTax } from "../lib/tax/income-tax.js";
import { productModule } from "../lib/products.js";
import { SALE_CASES } from "./helpers/asset-sale-cases.js";
import { traderBook } from "./helpers/ended-trade-book.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const describeCalc = hasLibreOffice() ? describe : describe.skip;
const TAX_DATA = parseTOML(readFileSync(resolve(APP, "data", "se-2026-2027.toml"), "utf8"));
const ENDED_ON = "2026-12-31";

const CASES = [
  ...SALE_CASES.filter(
    ({ ended, assets }) => ended || assets.some(({ special, row, soldFor }) => special || (row === "bought" && soldFor)),
  ),
  {
    name: "a van bought for £6,000 and sold for £2,000 with 25% private use",
    assets: [{ row: "bought", van: true, value: 6000, soldFor: 2000, share: 0.25 }],
  },
  { name: "a van held at £3,000 and sold for £1,000", assets: [{ row: "heldCar", van: true, value: 3000, soldFor: 1000 }] },
  { name: "a van held at £3,000 and sold for £4,500", assets: [{ row: "heldCar", van: true, value: 3000, soldFor: 4500 }] },
];
const LAND = {
  name: "land sold",
  assets: [
    { row: "held", land: true, value: 5000, soldFor: 7000 },
    { row: "held", value: 900 },
  ],
};

const SHEETS = { bst: ["Fixed Assets", "Profit & Loss Acc", "SE Short", "Income Tax"] };
SHEETS.taxi = ["Fixed Assets", "Profit & Loss Acc", "SE Short", "Draft Tax calculation"];
const SALE_CHECKS = {
  bst: { Q1: "Fixed Assets: allowance on sale", R1: "Fixed Assets: balancing charge" },
  taxi: { P1: "Fixed Assets: allowance on sale", Q1: "Fixed Assets: balancing charge" },
};

const penny = (value) => Math.round((typeof value === "number" ? value : 0) * 100) / 100;

describeCalc.each(["bst", "taxi"])("a %s book with a final date of trading, recalculated by LibreOffice", (product) => {
  const { cellWrites, standardReads, checkCompliance } = productModule(product);
  let template;

  beforeAll(async () => {
    const dir = resolve(APP, "templates", product);
    const { sheets } = parseTOML(readFileSync(resolve(dir, "meta.toml"), "utf8"));
    template = await generateSpreadsheet(readFileSync(resolve(dir, `${product}-excel.xlsx`)), TAX_DATA, sheets);
  }, 120000);

  const failing = (cells, scenario) =>
    checkCompliance(cells, { ...scenario, ...scenario.expected }, TAX_DATA, calculateExpectedTax)
      .filter(({ pass }) => !pass)
      .map(({ name }) => name);

  it.each([...CASES, ...(product === "bst" ? [LAND] : [])])("$name", { timeout: 120000 }, async ({ assets, ended, shows }) => {
    const { book, lines } = traderBook(product, assets, ENDED_ON);
    expect(validateBook(book).errors).toEqual([]);
    const scenario = diyaGlToScenario(book, lines, product);
    const page = calculateFromDiyaGl(book, lines, product, TAX_DATA, scenario);
    const reads = standardReads();
    reads["Business Details"].push("N21");
    const workbook = await runSpreadsheet(template, cellWrites(scenario, 2026), reads);

    expect(workbook["Business Details"].N21).toBe(toExcelSerial(2026, 12, 31));
    for (const sheet of SHEETS[product]) {
      for (const [cell, value] of Object.entries(page[sheet])) {
        if (typeof value === "number") expect(penny(workbook[sheet][cell]), `${sheet}!${cell}`).toBeCloseTo(penny(value), 2);
      }
    }
    if (ended) expect(["O80", "D85", "O85"].map((cell) => penny(page["SE Short"][cell]))).toEqual([shows.box25, shows.box24, shows.box26]);
    expect(failing(workbook, scenario)).toEqual([]);
    expect(failing(page, scenario)).toEqual([]);

    if (!assets.some(({ soldFor, land }) => soldFor !== undefined && !land)) return;
    for (const [cell, name] of Object.entries(SALE_CHECKS[product])) {
      const altered = structuredClone(workbook);
      altered["Fixed Assets"][cell] = penny(altered["Fixed Assets"][cell]) + 5;
      expect(failing(altered, scenario).filter((check) => /on sale|balancing charge/.test(check))).toEqual([expect.stringContaining(name)]);
    }
  });
});
