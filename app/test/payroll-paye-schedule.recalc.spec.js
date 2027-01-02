// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-paye-schedule.recalc.spec.js — typed wages that the PAYE schedule of a
// package does not have, and two employees of one name, in the book read from it.

import { it, expect } from "vitest";
import { HUB_WORKBOOK } from "../lib/workbook-recalc.js";
import { TIMEOUT, PAYSLIPS, person, ANN, BEN, pay, payNamed, readFromTyped, describeWithPayroll, ownDue } from "./helpers/payroll-typed.js";

describeWithPayroll(
  (product) => `the PAYE that is due with statutory pay in a ${product} package`,
  (product) => {
    it(
      "names the wages typed in the accounts that the schedule does not have",
      async () => {
        const sheet = product === "ltd" ? "WagesInterface" : "Wagesinterface";
        const { schedule, paye, named } = await readFromTyped(product, "typed-off-schedule", {
          employees: [ANN, BEN],
          writes: { [HUB_WORKBOOK]: { [sheet]: { C4: 1000, D4: 100, E4: 50, H4: 125 } } },
        });
        expect(schedule[0]).toBe(0);
        expect(ownDue(paye)).toEqual({ "2025-04": 275 });
        expect(named("lines[payroll].diya-gl:incomeTax")).toEqual([
          { at: `${sheet}!4`, code: "wages-off-the-schedule", month: "2025-04", inWorkbook: 0, inBook: 275, difference: 275 },
        ]);
      },
      TIMEOUT,
    );

    it(
      "keeps a payslip for each of two employees of one name",
      async () => {
        const { workbook, ours, payroll, payrollAgain } = await readFromTyped(product, "one-name", {
          employees: [ANN, person(2, "Ann Example")],
          writes: { [PAYSLIPS]: { Apr: { ...payNamed(51, "Ann Example", 1000), ...payNamed(52, "Ann Example", 1500) } } },
        });
        expect(ours).toEqual(workbook);
        const paid = (lines) => lines.map((line) => [line["diya-gl:employeeID"], line.amount]);
        expect(paid(payroll)).toEqual([
          ["1", 1000],
          ["2", 1500],
        ]);
        expect(paid(payrollAgain)).toEqual(paid(payroll));
      },
      TIMEOUT,
    );
  },
);
