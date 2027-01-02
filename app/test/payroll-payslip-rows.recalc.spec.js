// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-payslip-rows.recalc.spec.js — the payslip rows that a person types
// in a package give the same wages, profit and PAYE in the workbook and in the
// book read from it.

import { it, expect } from "vitest";
import { TIMEOUT, PAYSLIPS, ANN, ANN_WEEKLY, BEN, pay, payNamed, readFromTyped, describeWithPayroll } from "./helpers/payroll-typed.js";

describeWithPayroll(
  (product) => `a payslip row of a ${product} package`,
  (product) => {
    it(
      "with no pay gives its tax, its National Insurance and its loan",
      async () => {
        const april = { ...pay(11, 400), N21: 30, O21: 6, P21: 4, ...payNamed(52, "Ben Sample", 1500) };
        const { workbook, ours } = await readFromTyped(product, "no-pay", {
          employees: [ANN_WEEKLY, BEN],
          writes: { [PAYSLIPS]: { Apr: april } },
        });
        expect(workbook.payeSchedule).toBe(562.5);
        expect(ours).toEqual(workbook);
      },
      TIMEOUT,
    );

    it(
      "gives back tax on a weekly row with no pay, beside the month's payslip of the same employee",
      async () => {
        const { workbook, ours, payroll } = await readFromTyped(product, "weekly-refund", {
          employees: [ANN, BEN],
          writes: { [PAYSLIPS]: { Apr: { N11: -260, ...payNamed(51, "Ann Example", 1000) } } },
        });
        expect(workbook.payeSchedule).toBe(100 + 50 + 125 - 260);
        expect(ours).toEqual(workbook);
        const paid = payroll.map((line) => [line.detailComment, line.amount, line["diya-gl:incomeTax"], line["diya-gl:netPay"]]);
        expect(paid).toEqual([
          ["Ann Example", 1000, 100, 850],
          ["Ann Example", 0, -260, 260],
        ]);
      },
      TIMEOUT,
    );
  },
);

describeWithPayroll(
  (product) => `the statutory pay of one employee and month in a ${product} package`,
  (product) => {
    it(
      "is recovered by its own kind where a week pays one and the month's row another",
      async () => {
        const week = { ...pay(11, 100), H11: 100, G11: "SSP", M11: 200, R11: 185 };
        const month = { ...payNamed(51, "Ann Example", 500), H51: 300, G51: "SMP" };
        const { workbook, ours } = await readFromTyped(product, "week-and-month", {
          employees: [ANN, BEN],
          writes: { [PAYSLIPS]: { Apr: { ...week, ...month } } },
        });
        expect(workbook.profit).toBe(89201);
        expect(ours).toEqual(workbook);
      },
      TIMEOUT,
    );

    it(
      "stays two figures where two weeks pay two kinds",
      async () => {
        const sick = { ...pay(11, 100), H11: 100, G11: "SSP" };
        const maternity = { H21: 180, G21: "SMP", N21: 5, O21: 4, T21: 9 };
        const { workbook, ours, payroll } = await readFromTyped(product, "two-kinds", {
          employees: [ANN_WEEKLY, BEN],
          writes: { [PAYSLIPS]: { Apr: { ...sick, ...maternity } } },
        });
        expect(workbook.profit).toBe(89764.1);
        expect(ours).toEqual(workbook);
        expect(payroll.map((line) => [line.detailComment, line.amount])).toEqual([
          ["Ann Example", 200],
          ["Ann Example", 180],
        ]);
        expect(payroll.map((line) => [line["diya-gl:statutorySickPay"], line["diya-gl:statutoryMaternityPay"]])).toEqual([
          [100, undefined],
          [undefined, 180],
        ]);
      },
      TIMEOUT,
    );
  },
);
