// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// A book whose accounts open overdrawn, written to its package, recalculated
// by LibreOffice and imported again: each account opens on the same line and
// closes at the same balance, and the imported book passes its schemas.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve, dirname } from "path";
import { fileURLToPath } from "url";

import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { bankLedgerBalance } from "../lib/diya-gl-reconcile.js";
import { validateBook, validateLines } from "../lib/diya-gl-schema.js";
import { stampV5 } from "../lib/diya-gl-v5.js";
import { isOpeningBankLine } from "../lib/opening-bank-line.js";
import { productModule } from "../lib/products.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { workbookSetFromDirectory } from "../lib/workbook-set.js";
import { extractBook, extractLines } from "../lib/xlsx-exporter.js";
import { pageOf, workbookOf } from "./helpers/recalculated-book.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const describeCalc = hasLibreOffice() ? describe : describe.skip;
const YEAR_END = "2027-03-31";

function bankLine(entryNumber, postingDate, debitCreditCode, code, amount, account) {
  return {
    entryNumber,
    "sourceJournalID": "bank",
    postingDate,
    "accountMainID": account,
    debitCreditCode,
    amount,
    "documentType": "bank-statement",
    "documentReference": entryNumber,
    "detailComment": entryNumber,
    "taxCode": "OS",
    "taxRate": 0,
    "diya-gl:bankCode": code,
    "diya-gl:bankAccountID": account,
  };
}

describeCalc.each([
  ["Self Employed", "se", "l2", { "current-account": 500, "cash-account": 340.25 }],
  ["Company", "ltd", "l5", { "current-account": 500, "savings-account": 410.1, "credit-card-account": 620.75, "cash-account": 340.25 }],
])("a %s book whose accounts open overdrawn", (_name, product, step, overdrafts) => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", step));
  const accounts = Object.keys(overdrafts);
  const written = [
    ...lines.filter((line) => line.sourceJournalID !== "bank"),
    ...accounts.flatMap((account, index) => [
      bankLine(`OVERDRAWN-${index}`, "2026-04-01", "C", "BC", overdrafts[account], account),
      bankLine(`RECEIPT-${index}`, "2026-05-05", "D", "DR", 200, account),
    ]),
  ];
  let savedTo;
  let imported;

  beforeAll(async () => {
    savedTo = mkdtempSync(join(tmpdir(), "overdrawn-import-"));
    const { inputs } = await pageOf({ book, lines: written });
    await workbookOf(inputs, savedTo);
    const set = await workbookSetFromDirectory(savedTo);
    const importedLines = await extractLines(set, product);
    imported = { lines: importedLines, book: await extractBook(set, product, importedLines, productModule(product).CELL_MAP) };
  }, 600000);

  afterAll(() => rmSync(savedTo, { recursive: true, force: true }));

  it("comes back with the same opening line on each account", () => {
    const openingLines = (from) =>
      from.lines
        .filter((line) => isOpeningBankLine(from.book, line))
        .map((line) => [line.accountMainID, line["diya-gl:bankAccountID"], line.postingDate, line.debitCreditCode, line.amount]);
    expect(openingLines(imported).sort()).toEqual(openingLines({ book, lines: written }).sort());
    expect(openingLines(imported)).toHaveLength(accounts.length);
  });

  it("closes each account at the same balance", () => {
    for (const account of accounts) {
      const closing = bankLedgerBalance(imported.book, imported.lines, account, YEAR_END);
      expect(closing, account).toBe(bankLedgerBalance(book, written, account, YEAR_END));
      expect(closing, account).toBeCloseTo(200 - overdrafts[account], 2);
    }
  });

  it("passes the schemas", () => {
    const stamped = stampV5(imported.book);
    expect(validateBook(stamped)).toMatchObject({ valid: true });
    expect(validateLines(imported.lines, stamped)).toMatchObject({ valid: true });
  });
});
