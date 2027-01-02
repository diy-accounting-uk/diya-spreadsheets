// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// moved-payslips.test.js — a month tab of a package has one date for all its
// payslips. Each payslip that the date puts in another tax month is named
// when the package is saved, with the PAYE that moves.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { writeBookJson } from "../lib/diya-gl-interchange.js";
import { buildNewBook } from "../lib/diya-gl-new-book.js";
import { TOOLS, createSession, loadIntoSession } from "../lib/mcp/diya-gl-tools.js";
import { payslipTabMonth, payslipsInAnotherTaxMonth } from "../lib/product-sheets/payslips.js";
import { savePackageZip } from "../lib/product-workbook.js";
import { differingHtml, differingInWords } from "../../web/diya-gl.co.uk/public/save.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TIMEOUT = 60000;
const payslip = (entryNumber, postingDate, more) => ({
  entryNumber,
  "sourceJournalID": "payroll",
  postingDate,
  "accountMainID": "casual-wages",
  "amount": 300,
  "detailComment": "Ann Example",
  "diya-gl:grossPay": 300,
  "diya-gl:incomeTax": 30,
  "diya-gl:employeeNI": 15,
  "diya-gl:employerNI": 37.5,
  "diya-gl:netPay": 255,
  ...more,
});
const employee = {
  employeeID: "E-1",
  name: "Ann Example",
  grossPay: 300,
  payFrequency: "monthly",
  taxCode: "1257L",
  startDate: "2024-04-06",
};
const book = {
  ...buildNewBook({ product: "ltd", businessName: "Example Trading", yearEnd: "2026-03-31", vatRegistered: false }),
  employees: [employee],
};
const EARLY = payslip("P-1", "2025-10-03");
const LATE = payslip("P-2", "2025-10-31");
const MOVED = { entryNumber: "P-1", date: "2025-10-03", paidOn: "2025-10-31", employee: "Ann Example", paye: 82.5 };

const calendarMonth = (day) => day.slice(0, 7);

describe("the month whose tab a payslip is on", () => {
  it.each([
    ["se", "2026-04-05", "2026-04-03", "2026-03"],
    ["se", "2026-04-05", "2026-04-05", "2026-03"],
    ["se", "2026-04-05", "2025-04-30", "2025-04"],
    ["se", "2026-03-31", "2025-04-03", "2025-04"],
    ["ltd", "2027-03-31", "2026-04-03", "2026-04"],
    ["ltd", "2026-04-30", "2026-04-03", "2026-04"],
  ])("is, in a %s book to %s, for %s, %s", (product, bookEnds, day, month) => {
    expect(payslipTabMonth(product, bookEnds, day)).toBe(month);
  });
});

describe("the payslips that a package has in another tax month", () => {
  it("are the ones up to the 5th of a month whose last payslip is after it", () => {
    expect(payslipsInAnotherTaxMonth([LATE, EARLY], calendarMonth)).toMatchObject([MOVED]);
    expect(payslipsInAnotherTaxMonth([EARLY], calendarMonth)).toEqual([]);
    expect(payslipsInAnotherTaxMonth([LATE, payslip("P-3", "2025-10-06")], calendarMonth)).toEqual([]);
    expect(payslipsInAnotherTaxMonth([EARLY, payslip("P-3", "2025-11-28")], calendarMonth)).toEqual([]);
  });

  it("take the loans, the Class 1A and a refund of tax with them", () => {
    const more = { "diya-gl:incomeTax": -100, "diya-gl:studentLoan": 9, "diya-gl:postgraduateLoan": 6, "diya-gl:class1ANI": 2.5 };
    expect(payslipsInAnotherTaxMonth([payslip("P-1", "2025-10-03", more), LATE], calendarMonth)).toMatchObject([{ paye: -30 }]);
  });

  it(
    "are named by the save, the tools and the command, and a payslip that the package leaves out is not",
    async () => {
      const lines = [EARLY, LATE, payslip("P-9", "2025-10-02", { detailComment: "Nobody Here" })];
      const saved = await savePackageZip(book, lines);
      expect(saved.movedPayslips).toMatchObject([MOVED]);
      expect(saved.leftOut).toMatchObject([{ entryNumber: "P-9" }]);

      const session = createSession();
      loadIntoSession(session, book, lines);
      expect((await TOOLS.save_workbook.handler(session, { format: "zip" })).movedPayslips).toMatchObject([MOVED]);

      const dir = mkdtempSync(join(tmpdir(), "moved-payslips-"));
      try {
        writeFileSync(join(dir, "book.json"), writeBookJson(book, lines));
        const args = ["app/bin/write-workbook.js", "--file", join(dir, "book.json"), "--output-dir", join(dir, "out")];
        const printed = execFileSync("/bin/sh", ["-c", '"$0" "$@" 2>&1', process.execPath, ...args], { cwd: ROOT, encoding: "utf8" });
        expect(printed).toContain("P-1, Ann Example, 2025-10-03 is 2025-10-31 in the workbook, with £82.50 of PAYE");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  it("are in the page's words, with the two days and the PAYE", () => {
    const format = { date: (day) => `on ${day}`, money: (amount) => `£${amount.toFixed(2)}` };
    expect(differingInWords({ movedPayslips: [MOVED] })).toBe("One payslip has another date in it.");
    expect(differingInWords({ movedPayslips: [MOVED, MOVED] })).toBe("2 payslips have another date in it.");
    const line = { date: "2025-07-01", account: "subcontractors", amount: 9000, reason: "its VAT leaves box 1" };
    const all = { leftOut: [line], codeLost: [line], movedPayslips: [MOVED] };
    expect(differingInWords(all)).toBe(
      "One line of the book is not in it. One line is in it without its tax code. One payslip has another date in it.",
    );
    expect(differingHtml(all, {}, format).match(/<ul>/g)).toHaveLength(3);
    const html = differingHtml({ movedPayslips: [MOVED] }, {}, format);
    for (const words of ["on 2025-10-03, Ann Example", "£82.50", "on 2025-10-31", "Your book keeps its own date."])
      expect(html).toContain(words);
  });
});
