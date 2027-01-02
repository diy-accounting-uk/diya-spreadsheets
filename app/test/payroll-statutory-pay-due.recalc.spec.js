// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-statutory-pay-due.recalc.spec.js — the PAYE that is due with statutory
// pay, in the PAYE schedule of a package and in the book read from it.

import { it, expect } from "vitest";
import { TIMEOUT, PAYSLIPS, ANN, BEN, pay, payNamed, readFromTyped, describeWithPayroll, ownDue } from "./helpers/payroll-typed.js";

const HMRC_MONTHS = ["2025-04", "2025-05", "2025-06"];

describeWithPayroll(
  (product) => `the PAYE that is due with statutory pay in a ${product} package`,
  (product) => {
    const maternity = (row, kind = "SMP") => ({
      ...payNamed(row, "Ann Example", 800, { tax: 80, ni: 40, employerNI: 100 }),
      [`H${row}`]: 700,
      [`G${row}`]: kind,
    });
    const later = (row) => payNamed(row, "Ann Example", 1000);

    it.each([
      ["at 92%", "N", { reclaimed: 644 }, { reclaimed: 1288 }, -424],
      ["at the small employer's 108.5%", "Y", { reclaimed: 700, compensation: 59.5 }, { reclaimed: 1400, compensation: 119 }, -539.5],
    ])(
      "is the schedule's, with the recovery %s in a summary",
      async (_rate, relief, toApril, toJune, april) => {
        const { schedule, paye, payeAgain, book } = await readFromTyped(product, `due-with-smp-${relief}`, {
          employees: [ANN, BEN],
          writes: { [PAYSLIPS]: { Employee: { M11: relief }, Apr: maternity(51), May: later(51), Jun: maternity(61) } },
        });
        expect(schedule.slice(0, 3)).toEqual([april, 275, april]);
        expect(ownDue(paye)).toEqual(Object.fromEntries(HMRC_MONTHS.map((month, index) => [month, schedule[index]])));
        expect(paye.creditsLeft).toEqual([{ taxYear: "2025-26", amount: -schedule.slice(0, 3).reduce((sum, due) => sum + due, 0) }]);
        expect(payeAgain).toEqual(paye);
        const ofRelief = relief === "Y" ? { smallEmployersRelief: true } : {};
        expect(book.employerPaymentSummaries).toEqual([
          { taxYear: "2025-26", taxMonth: 1, statutoryPayRecovered: { smp: toApril }, ...ofRelief },
          { taxYear: "2025-26", taxMonth: 3, statutoryPayRecovered: { smp: toJune }, ...ofRelief },
        ]);
      },
      TIMEOUT,
    );

    it.each([
      ["smp", -424, []],
      ["SMP ", 220, [{ at: "Apr!51", code: "statutory-pay-kind", typed: "SMP ", amount: 700, difference: 0 }]],
    ])(
      'reads a kind typed as "%s" as the sheet does',
      async (kind, due, reasons) => {
        const { workbook, ours, schedule, paye, named } = await readFromTyped(product, `kind-${kind.trim()}-${kind.length}`, {
          employees: [ANN, BEN],
          writes: { [PAYSLIPS]: { Apr: maternity(51, kind) } },
        });
        expect(schedule[0]).toBe(due);
        expect(ownDue(paye)).toEqual({ "2025-04": due });
        expect(ours).toEqual(workbook);
        expect(named("employerPaymentSummaries[].statutoryPayRecovered")).toEqual(reasons);
      },
      TIMEOUT,
    );
  },
);
