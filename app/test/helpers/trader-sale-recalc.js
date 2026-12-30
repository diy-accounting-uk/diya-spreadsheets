// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// trader-sale-recalc.js — holds the calculator and the checks of a Basic Sole
// Trader or Taxi Driver book that sells assets to its workbook, recalculated by
// LibreOffice.

import { it, expect, beforeAll } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { generateSpreadsheet } from "../../lib/generator.js";
import { runSpreadsheet, toExcelSerial } from "../../lib/spreadsheet-runner.js";
import { diyaGlToScenario } from "../../lib/diya-gl-loader.js";
import { calculateFromDiyaGl } from "../../lib/diya-gl-calculator.js";
import { validateBook } from "../../lib/diya-gl-schema.js";
import { calculateExpectedTax } from "../../lib/tax/income-tax.js";
import { productModule } from "../../lib/products.js";
import { traderBook } from "./ended-trade-book.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TAX_DATA = parseTOML(readFileSync(resolve(APP, "data", "se-2026-2027.toml"), "utf8"));
const SHEETS = {
  bst: ["Fixed Assets", "Profit & Loss Acc", "SE Short", "Income Tax"],
  taxi: ["Fixed Assets", "Profit & Loss Acc", "SE Short", "Draft Tax calculation"],
};
const SCHEDULE_CHECKS = {
  bst: { L1: "writing down allowance", M1: "written down value", Q1: "allowance on sale", R1: "balancing charge" },
  taxi: { J1: "writing down allowance", K1: "written-down value", P1: "allowance on sale", Q1: "balancing charge" },
};
const EACH_SCHEDULE_CHECK = /^Fixed Assets: (writing down allowance|written.down value|allowance on sale|balancing charge)/;

const penny = (value) => Math.round((typeof value === "number" ? value : 0) * 100) / 100;

/**
 * One test for each case, in the describe block that calls it.
 * @param {"bst"|"taxi"} product
 * @param {Array} cases - asset-sale-cases.js's shape; a case with shows has its boxes held to them
 * @param {string} [finalTradingDate]
 */
export function itMatchesItsWorkbook(product, cases, finalTradingDate) {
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

  it.each(cases)("$name", { timeout: 120000 }, async ({ assets, shows }) => {
    const { book, lines } = traderBook(product, assets, finalTradingDate);
    expect(validateBook(book).errors).toEqual([]);
    const scenario = diyaGlToScenario(book, lines, product);
    const page = calculateFromDiyaGl(book, lines, product, TAX_DATA, scenario);
    const reads = standardReads();
    reads["Business Details"].push("N21");
    const workbook = await runSpreadsheet(template, cellWrites(scenario, 2026), reads);

    if (finalTradingDate) expect(workbook["Business Details"].N21).toBe(toExcelSerial(...finalTradingDate.split("-").map(Number)));
    for (const sheet of SHEETS[product]) {
      for (const [cell, value] of Object.entries(page[sheet])) {
        if (typeof value === "number") expect(penny(workbook[sheet][cell]), `${sheet}!${cell}`).toBeCloseTo(penny(value), 2);
      }
    }
    if (shows) expect(["O80", "D85", "O85"].map((cell) => penny(page["SE Short"][cell]))).toEqual([shows.box25, shows.box24, shows.box26]);
    expect(failing(workbook, scenario)).toEqual([]);
    expect(failing(page, scenario)).toEqual([]);

    if (!assets.some(({ soldFor, land }) => soldFor !== undefined && !land)) return;
    for (const [cell, name] of Object.entries(SCHEDULE_CHECKS[product])) {
      const altered = structuredClone(workbook);
      altered["Fixed Assets"][cell] = penny(altered["Fixed Assets"][cell]) + 5;
      expect(failing(altered, scenario).filter((check) => EACH_SCHEDULE_CHECK.test(check))).toEqual([expect.stringContaining(name)]);
    }
  });
}
