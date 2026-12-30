// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// An asset brought forward with no written down tax value left, sold in the
// year. In a pool of its own, for private use, the whole of its sale value is
// a balancing charge less the private use share. The written down value cell
// shows a space for such an asset, and the sale formulas read it as nil. In
// the main pool of the Basic Sole Trader and Taxi Driver sheets its sale value
// comes off the pool, with the sale values of the pool's other assets.
// Recalculated in LibreOffice on the three sole trader templates.
//
// Requires: LibreOffice installed (brew install --cask libreoffice).

import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

import { hasLibreOffice, runSpreadsheet, toExcelSerial } from "../lib/spreadsheet-runner.js";

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "templates");
const describeCalc = hasLibreOffice() ? describe : describe.skip;
const SOLD = toExcelSerial(2025, 9, 1);

// Each template's columns, and three rows that take an asset owned before the
// year: a plain one, one with a private use share, and one with value left.
// The plain one and the one with value left are in the main pool: £1,000 of
// value and two sales of £500, so a pool that takes both sales has nothing left.
const SCHEDULES = {
  "Basic Sole Trader": {
    file: "bst/bst-excel.xlsx",
    sheet: "Fixed Assets",
    columns: { cost: "E", taxValue: "I", privateUse: "G", soldOn: "O", soldFor: "P", allowance: "Q", charge: "R" },
    expected: { plainCharge: 0, withValueAllowance: 0, totalAllowance: 0, totalCharge: 400 },
    rows: { plain: 14, privateUse: 45, withValue: 15 },
  },
  "Taxi Driver": {
    file: "taxi/taxi-excel.xlsx",
    sheet: "Fixed Assets",
    columns: { cost: "D", taxValue: "H", privateUse: "F", soldOn: "M", soldFor: "N", allowance: "P", charge: "Q" },
    expected: { plainCharge: 0, withValueAllowance: 0, totalAllowance: 0, totalCharge: 400 },
    rows: { plain: 7, privateUse: 8, withValue: 9 },
  },
  "Self Employed": {
    file: "se/Fixedassets.xlsx",
    sheet: "Schedule",
    columns: { cost: "E", taxValue: "O", privateUse: "M", soldOn: "U", soldFor: "V", allowance: "Y", charge: "Z" },
    expected: { plainCharge: 500, withValueAllowance: 1000 - 180 - 500, totalAllowance: 1000 - 180 - 500, totalCharge: 900 },
    rows: { plain: 26, privateUse: 39, withValue: 30 },
  },
};

describeCalc.each(Object.entries(SCHEDULES))(
  "the %s fixed asset sheet, recalculated by LibreOffice",
  (_name, { file, sheet, columns, rows, expected }) => {
    let read;

    beforeAll(async () => {
      const writes = {};
      for (const [kind, row] of Object.entries(rows)) {
        writes[`${columns.cost}${row}`] = 2000;
        writes[`${columns.taxValue}${row}`] = kind === "withValue" ? 1000 : 0;
        if (kind === "privateUse") writes[`${columns.privateUse}${row}`] = 0.2;
        writes[`${columns.soldOn}${row}`] = SOLD;
        writes[`${columns.soldFor}${row}`] = 500;
      }
      const cells = Object.values(rows).flatMap((row) => [`${columns.allowance}${row}`, `${columns.charge}${row}`]);
      const template = readFileSync(resolve(TEMPLATES, file));
      const results = await runSpreadsheet(
        template,
        { [sheet]: writes },
        { [sheet]: [...cells, `${columns.allowance}1`, `${columns.charge}1`] },
      );
      read = (column, row) => results[sheet][`${columns[column]}${row}`];
    }, 300000);

    const amount = (column, row) => Number(String(read(column, row) ?? "").trim());

    it("charges the business share of the whole sale value when an asset with a tax value of 0 has private use", () => {
      expect(amount("charge", rows.privateUse)).toBeCloseTo(400, 6);
      expect(amount("allowance", rows.privateUse)).toBe(0);
    });

    it("takes the sale of an asset with a tax value of 0 in the main pool", () => {
      expect(amount("charge", rows.plain)).toBeCloseTo(expected.plainCharge, 6);
      expect(amount("allowance", rows.plain)).toBe(0);
    });

    it("takes the sale of an asset with value left in the main pool, and the sheet's totals add up", () => {
      expect(amount("allowance", rows.withValue)).toBeCloseTo(expected.withValueAllowance, 6);
      expect(amount("allowance", 1)).toBeCloseTo(expected.totalAllowance, 6);
      expect(amount("charge", 1)).toBeCloseTo(expected.totalCharge, 6);
    });
  },
);
