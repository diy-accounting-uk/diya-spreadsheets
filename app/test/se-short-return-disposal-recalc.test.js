// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// se-short-return-disposal-recalc.test.js — neither a loss nor a profit on
// the sale of an asset is in the expenses of the short return: boxes 11 to 19
// come to box 20, on the page and in the workbook, whichever way the sale went
// and when nothing was sold.
//
// Requires: LibreOffice installed (brew install --cask libreoffice).

import { describe, it, expect } from "vitest";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { differences, failing, pageOf, workbookOf } from "./helpers/recalculated-book.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;
const EXAMPLES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "examples");
const ADVANCED = loadDiyaGlData(resolve(EXAMPLES, "precision-code-ltd", "advanced"));

const isAssetSale = (line) => line.accountMainID === "fixed-asset-sales";
const vanSoldFor = (amount) => ({
  ...ADVANCED,
  lines: ADVANCED.lines.map((line) => (isAssetSale(line) ? { ...line, amount } : line)),
});

// The van stands at 12,672 after the year's depreciation, and each price is
// stated with its VAT.
const SALES = [
  ["the van sold at a loss", vanSoldFor(15000), 172],
  ["the van sold at a profit", vanSoldFor(18000), -2328],
  ["no asset sold", { ...ADVANCED, lines: ADVANCED.lines.filter((line) => !isAssetSale(line)) }, 0],
];

const EXPENSE_BOXES = ["D46", "D51", "D55", "D60", "D64", "O46", "O51", "O55", "O60"];
const BOX_20_CHECK = "SA103S box 20 total allowable expenses (O64) = boxes 11 to 19";

function expectBoxesToAgree(cells, lossOnDisposal) {
  const pl = cells["Profit & Loss Account"];
  const short = cells["SE Short"];
  const full = cells["SE Full"];
  expect(pl.B33).toBeCloseTo(lossOnDisposal, 6);
  expect(short.O60).toBeCloseTo(pl.B27 + pl.B29 + pl.B32 - full.O94 - full.O106 - full.O118, 6);
  expect(EXPENSE_BOXES.reduce((total, box) => total + short[box], 0)).toBeCloseTo(short.O64, 6);
}

describe.each(SALES)("the short return's expenses with %s", (_name, records, lossOnDisposal) => {
  it("add up to box 20 on the page, with every check passed", async () => {
    const { inputs, cells } = await pageOf(records);
    expectBoxesToAgree(cells, lossOnDisposal);
    expect(failing(cells, inputs)).toEqual([]);
  });
});

describe("the check of box 20", () => {
  it("fails alone when box 19 is wrong", async () => {
    const { inputs, cells } = await pageOf(ADVANCED);
    const wrong = { ...cells, "SE Short": { ...cells["SE Short"], O60: cells["SE Short"].O60 + 172 } };
    expect(failing(wrong, inputs)).toEqual([BOX_20_CHECK]);
  });

  it("is not raised where the turnover leaves boxes 11 to 19 blank", async () => {
    const { inputs, cells } = await pageOf(loadDiyaGlData(resolve(EXAMPLES, "brickwork-pro", "se-nonvat")));
    const wrong = { ...cells, "SE Short": { ...cells["SE Short"], O60: 172 } };
    expect(failing(wrong, inputs)).toEqual([]);
  });
});

describeCalc.each(SALES)("the workbook's short return with %s", (_name, records, lossOnDisposal) => {
  it("shows the page's figures, and its expenses add up to box 20", async () => {
    const { inputs, cells } = await pageOf(records);
    const workbook = await workbookOf(inputs);
    expectBoxesToAgree(workbook, lossOnDisposal);
    expect(differences(cells, workbook)).toEqual([]);
    expect(failing(workbook, inputs)).toEqual([]);
  }, 600_000);
});
