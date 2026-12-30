// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// taxi-asset-sale-recalc.test.js — the capital allowances the Taxi Driver
// workbook claims in the year an asset is sold: boxes 23 to 26 of its SE Short
// sheet and the sold asset's own row, recalculated by LibreOffice.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "smol-toml";
import { generateSpreadsheet } from "../lib/generator.js";
import { hasLibreOffice, runSpreadsheet, toExcelSerial } from "../lib/spreadsheet-runner.js";
import { SALE_CASES, firstRowOf, saleCaseWrites } from "./helpers/asset-sale-cases.js";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const describeCalc = hasLibreOffice() ? describe : describe.skip;
const DATES = {
  heldSince: toExcelSerial(2024, 6, 1),
  boughtOn: toExcelSerial(2026, 6, 1),
  soldOn: toExcelSerial(2026, 9, 1),
  tradeEndedOn: toExcelSerial(2026, 12, 31),
};

const LAYOUT = {
  columns: { date: "A", cost: "D", valueBefore: "H", share: "F", pool: "R", soldOn: "M", soldFor: "N" },
  rows: { held: [7, 8, 9], heldCar: [18, 19], bought: [36], boughtCar: [47] },
};
// The writing down allowance, the value carried, and the allowance and charge on the sale.
const ROW_FIGURES = ["J", "K", "P", "Q"];

const number = (value) => (typeof value === "number" ? value : 0);
const shown = (value) => (typeof value === "number" ? Math.round(value * 100) / 100 : String(value ?? "").trim());

describeCalc("the Taxi Driver workbook's allowances in the year of a sale, recalculated by LibreOffice", () => {
  let template;

  beforeAll(async () => {
    const taxData = parseTOML(readFileSync(resolve(APP, "data", "se-2026-2027.toml"), "utf8"));
    const meta = parseTOML(readFileSync(resolve(APP, "templates", "taxi", "meta.toml"), "utf8"));
    template = await generateSpreadsheet(readFileSync(resolve(APP, "templates", "taxi", "taxi-excel.xlsx")), taxData, meta.sheets);
  }, 120000);

  it.each(SALE_CASES)("$name", { timeout: 120000 }, async (saleCase) => {
    const { shows, law, differs, box23 = 0 } = saleCase;
    const cells = saleCase.row ? ROW_FIGURES.map((column) => `${column}${firstRowOf(saleCase, LAYOUT)}`) : [];
    const results = await runSpreadsheet(template, saleCaseWrites(saleCase, LAYOUT, DATES), {
      "SE Short": ["D80", "O80", "D85", "O85"],
      ...(cells.length > 0 ? { "Fixed Assets": cells } : {}),
    });
    const { D80, O80, D85, O85 } = results["SE Short"];
    expect([D80, O80, D85, O85].map(shown)).toEqual([box23, shows.box25, shows.box24, shows.box26]);
    if (saleCase.row) expect(cells.map((cell) => shown(results["Fixed Assets"][cell]))).toEqual(saleCase.row);

    const claimed = { allowance: shown(number(O80) + number(D85)), charge: shown(number(O85)) };
    if (differs) expect(claimed, differs).not.toEqual(law);
    else expect(claimed).toEqual(law);
  });
});
