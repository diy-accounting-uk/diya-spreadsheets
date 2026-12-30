// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// A refund typed on a bank sheet as a figure below nil, under each code of
// each block of each bank and cash sheet. LibreOffice recalculates the
// workbook, and the imported book gives the same balances, profit and balance
// sheet as the workbook. Written out again, each refund is where it was typed.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve, dirname } from "path";
import { fileURLToPath } from "url";

import { diyaGlToScenario, loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { bankLedgerBalance } from "../lib/diya-gl-reconcile.js";
import { validateLines } from "../lib/diya-gl-schema.js";
import { stampV5 } from "../lib/diya-gl-v5.js";
import { BANK_ACCOUNT_FILES as LTD_FILES, BANK_LAYOUTS as LTD_LAYOUTS } from "../lib/ltd-layout.js";
import { postingsOf } from "../lib/posting-rules.js";
import { productModule } from "../lib/products.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { workbookSetFromDirectory } from "../lib/workbook-set.js";
import { extractBook, extractLines } from "../lib/xlsx-exporter.js";
import { BANK_ACCOUNT_FILES as SE_FILES, BANK_LAYOUTS as SE_LAYOUTS } from "../products/se/layout.js";
import { differences, failing, pageOf, workbookOf } from "./helpers/recalculated-book.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const describeCalc = hasLibreOffice() ? describe : describe.skip;
const FIRST_ROW = 6;
const REFUND_TAB = "Jul";
const REFUND_DAY = 46213; // 10 July 2026
const YEAR_END = "2027-03-31";

const PRODUCTS = [
  ["Self Employed", "se", "l2", SE_FILES, SE_LAYOUTS],
  ["Company", "ltd", "l5", LTD_FILES, LTD_LAYOUTS],
];

const refundsOf = (files, layouts) => {
  const refunds = [];
  for (const [account, file] of Object.entries(files)) {
    for (const block of ["receipt", "payment"]) {
      for (const code of layouts[file][`${block}Codes`]) {
        const amount = Math.round(1000 + 100 * Math.sqrt(refunds.length + 2) * 37) / 100;
        refunds.push({ account, file, block, code, amount, name: `${block} ${code}` });
      }
    }
  }
  return refunds;
};

const rowsHeld = (sheet, column) =>
  Object.keys(sheet)
    .filter((cell) => cell.replace(/\d+$/, "") === column && Number(cell.slice(column.length)) >= FIRST_ROW)
    .map((cell) => Number(cell.slice(column.length)));

// Types each refund on the first empty row of its block.
function typeRefunds(writes, refunds, layouts) {
  for (const { file, block, code, amount, name } of refunds) {
    const columns = layouts[file][block];
    const sheet = ((writes[file] ??= {})[REFUND_TAB] ??= {});
    const row = Math.max(FIRST_ROW - 1, ...rowsHeld(sheet, columns.amount)) + 1;
    sheet[`${columns.date}${row}`] = REFUND_DAY;
    sheet[`${columns.source}${row}`] = name;
    sheet[`${columns.code}${row}`] = code;
    sheet[`${columns.amount}${row}`] = -amount;
  }
}

describeCalc.each(PRODUCTS)("a %s workbook with a refund typed under every bank code", (_name, product, step, files, layouts) => {
  const refunds = refundsOf(files, layouts);
  let savedTo;
  let workbook;
  let imported;

  beforeAll(async () => {
    savedTo = mkdtempSync(join(tmpdir(), "bank-refund-import-"));
    const { inputs } = await pageOf(loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", step)));
    typeRefunds(inputs.writes, refunds, layouts);
    workbook = await workbookOf(inputs, savedTo);
    const set = await workbookSetFromDirectory(savedTo);
    const lines = await extractLines(set, product);
    imported = { lines, book: await extractBook(set, product, lines, productModule(product).CELL_MAP) };
  }, 600000);

  afterAll(() => rmSync(savedTo, { recursive: true, force: true }));

  it("imports each refund at its size on the other side, and passes the schema", () => {
    const linesRead = imported.lines
      .filter((line) => line.sourceJournalID === "bank" && /^(receipt|payment) [A-Z]+$/.test(line.detailComment))
      .map((line) => [line["diya-gl:bankAccountID"], line.detailComment, line["diya-gl:bankCode"], line.debitCreditCode, line.amount]);
    expect(linesRead).toEqual(
      refunds.map(({ account, name, code, block, amount }) => [account, name, code, block === "receipt" ? "C" : "D", amount]),
    );
    expect(validateLines(imported.lines, stampV5(imported.book))).toMatchObject({ valid: true });
  });

  it("closes each account at the workbook's balance", () => {
    for (const [account, file] of Object.entries(files)) {
      expect(bankLedgerBalance(imported.book, imported.lines, account, YEAR_END), file).toBeCloseTo(workbook[`${file}!Mar`].A2, 2);
    }
  });

  it("gives every figure that the workbook gives, the profit and the balance sheet among them", async () => {
    const { inputs, cells } = await pageOf(imported);
    expect(differences(cells, workbook)).toEqual([]);
    expect(failing(cells, inputs)).toEqual(failing(workbook, inputs));
  });
});

describe.each(PRODUCTS)("a refund in a %s book, written to its workbook", (_name, product, step, files, layouts) => {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", "cheese-shop", step));
  const others = lines.filter((line) => line.sourceJournalID !== "bank");
  const oneSided = refundsOf(files, layouts).filter(({ file, block, code }) => {
    const opposite = block === "receipt" ? "paymentCodes" : "receiptCodes";
    return ![...layouts[file][opposite]].includes(code);
  });
  // Both Self Employed sheets take every payment to HMRC under one code, so a
  // refund given back under RV is a payment under RP.
  const staysInItsBlock = oneSided.filter(({ code }) => !(product === "se" && code === "RV"));

  it.each(staysInItsBlock.map((refund) => [refund.file, refund.block, refund.code, refund]))(
    "%s: a %s under %s, which the other block does not analyse, goes back below nil",
    (file, block, code, { account, amount }) => {
      const refund = {
        "entryNumber": "REFUND",
        "sourceJournalID": "bank",
        "postingDate": "2026-07-10",
        "accountMainID": account,
        "debitCreditCode": block === "receipt" ? "C" : "D",
        amount,
        "documentType": "bank-statement",
        "documentReference": "REFUND",
        "detailComment": "Refund",
        "taxCode": "OS",
        "taxRate": 0,
        "diya-gl:bankCode": code,
        "diya-gl:bankAccountID": account,
      };
      const sheet = productModule(product).cellWrites(diyaGlToScenario(book, [...others, refund], product), 2026, 3)[file][REFUND_TAB];
      const columns = layouts[file][block];
      expect([sheet[`${columns.code}${FIRST_ROW}`], sheet[`${columns.amount}${FIRST_ROW}`]]).toEqual([code, -amount]);
    },
  );

  if (product === "ltd") {
    it.each(oneSided.map((refund) => [refund.file, refund.block, refund.code, refund]))(
      "%s: a %s under %s given back posts to the accounts of the first one, the other way round",
      (_file, block, code, { account, amount }) => {
        const entry = (debitCreditCode) => ({
          "entryNumber": "ENTRY",
          "sourceJournalID": "bank",
          "postingDate": "2026-07-10",
          "accountMainID": account,
          debitCreditCode,
          amount,
          "diya-gl:bankCode": code,
          "diya-gl:bankAccountID": account,
        });
        const [own, back] = block === "receipt" ? ["D", "C"] : ["C", "D"];
        const turned = postingsOf(book, entry(own)).map(({ debit, credit, ...posting }) => ({ ...posting, debit: credit, credit: debit }));
        expect(postingsOf(book, entry(back))).toEqual(turned);
      },
    );
  }

  it("covers the codes that one block alone analyses", () => {
    expect([...new Set(oneSided.map(({ code }) => code))].sort()).toEqual(
      product === "se" ? ["B", "J", "K", "RP", "RV", "W"] : ["B", "CR", "DR", "DV", "J", "K", "PN", "RC", "RP", "RT", "RV", "W"],
    );
  });
});
