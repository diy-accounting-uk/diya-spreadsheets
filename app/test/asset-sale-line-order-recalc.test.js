// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// asset-sale-line-order-recalc.test.js — a Self Employed and a Company book
// whose asset sales name no asset, with the lines in order of date and with
// them turned round. The workbook, recalculated by LibreOffice, puts each sale
// on the asset that the engine puts it on, whichever way the lines come.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { beforeAll, describe, expect, it } from "vitest";
import { accountOfLongCode } from "../lib/account-codes.js";
import { deriveCompanyTax, deriveItsaAnnualSubmission } from "../lib/derivations/index.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { differences, failing, pageOf, workbookOf } from "./helpers/recalculated-book.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;

const line = (entryNumber, sourceJournalID, accountMainID, amount, postingDate, more) => ({
  entryNumber,
  sourceJournalID,
  postingDate,
  accountMainID,
  amount,
  documentType: "invoice",
  documentReference: entryNumber,
  detailComment: "Example",
  taxCode: "S",
  taxRate: 0.2,
  ...more,
});

const held = (assetID, description, cost, taxWrittenDownValue) => ({
  assetID,
  class: "plantMachinery",
  description,
  cost,
  accumulatedDepreciation: 1000,
  taxWrittenDownValue,
});

function newBook(product, fixedAssets = []) {
  const book = buildNewBook({ product, businessName: "Turner and Sons", yearEnd: "2026-03-31", vatRegistered: true });
  book.entityInformation["diya-gl:vatNumber"] = "123456789";
  if (fixedAssets.length > 0) book.fixedAssets = fixedAssets;
  book.accounts.sales["fixed-asset-sales"] ??= { accountMainDescription: "Fixed asset disposals" };
  return book;
}

const accountsOf = (product) => (longCode) => accountOfLongCode(product, longCode);
const se = accountsOf("se");
const ltd = accountsOf("ltd");

const BOOKS = {
  se: {
    // The press is the one asset that the sale in August can be, and the
    // lathe, bought after it, the one left for the sale in November.
    book: newBook("se", [held("A-1", "Press", 5000, 3000)]),
    lines: [
      line("S-1", "sales", se("sales-product-a"), 60000, "2025-05-01"),
      line("S-2", "sales", se("sales-product-a"), 2400, "2025-05-01"),
      line("S-3", "sales", se("fixed-asset-sales"), 1200, "2025-08-09"),
      line("S-4", "sales", se("fixed-asset-sales"), 9600, "2025-11-20"),
      line("P-1", "purchases", se("fixed-asset-purchases"), 10800, "2025-09-01"),
    ],
    filed: (book, lines) => deriveItsaAnnualSubmission(book, lines),
  },
  ltd: {
    // The second purchase is after the sale, so the first is the one that it can be.
    book: newBook("ltd"),
    lines: [
      line("S-1", "sales", ltd("sales-product-a"), 60000, "2025-05-01"),
      line("S-2", "sales", ltd("sales-product-a"), 2400, "2025-05-01"),
      line("S-3", "sales", ltd("fixed-asset-sales"), 957.38, "2025-08-09"),
      line("P-1", "purchases", ltd("fixed-asset-purchases"), 924.17, "2025-06-30"),
      line("P-2", "purchases", ltd("fixed-asset-purchases"), 318.08, "2025-09-26"),
    ],
    filed: (book, lines) => deriveCompanyTax(book, lines),
  },
};

const scheduleOf = ({ writes }) => writes["Fixedassets.xlsx"].Schedule;

describe.each(Object.keys(BOOKS))("the %s workbook of a book whose lines are turned round", (product) => {
  const { book, lines } = BOOKS[product];

  it("has each asset and each sale on the same row", async () => {
    const [inOrder, turnedRound] = await Promise.all([pageOf({ book, lines }), pageOf({ book, lines: lines.toReversed() })]);
    expect(scheduleOf(turnedRound.inputs)).toEqual(scheduleOf(inOrder.inputs));
    expect(Object.keys(scheduleOf(inOrder.inputs)).filter((cell) => cell.startsWith("V"))).not.toEqual([]);
  });

  it("prices the sample invoice at the same sale", async () => {
    const [inOrder, turnedRound] = await Promise.all([pageOf({ book, lines }), pageOf({ book, lines: lines.toReversed() })]);
    const priceOf = ({ inputs }) => Object.values(inputs.writes["Salesinvoice.xlsx"]["Product Details"]);
    expect(priceOf(inOrder)).toEqual([60000]);
    expect(priceOf(turnedRound)).toEqual([60000]);
  });
});

describeCalc.each(Object.keys(BOOKS))("a %s book with an asset sale that names no asset, recalculated by LibreOffice", (product) => {
  const { book, lines, filed } = BOOKS[product];
  let inOrder;
  let turnedRound;

  beforeAll(async () => {
    const recalculated = async (some) => {
      const page = await pageOf({ book, lines: some });
      return { page, workbook: await workbookOf(page.inputs) };
    };
    [inOrder, turnedRound] = await Promise.all([recalculated(lines), recalculated(lines.toReversed())]);
  }, 240000);

  it("has the same figures in the workbook and the report, whichever way the lines come", () => {
    for (const { page, workbook } of [inOrder, turnedRound]) {
      expect(differences(page.cells, workbook)).toEqual([]);
      expect(failing(workbook, page.inputs)).toEqual([]);
    }
    expect(differences(inOrder.workbook, turnedRound.workbook)).toEqual([]);
  });

  it("files the same figures whichever way the lines come", async () => {
    expect(await filed(book, lines.toReversed())).toEqual(await filed(book, lines));
  });
});
