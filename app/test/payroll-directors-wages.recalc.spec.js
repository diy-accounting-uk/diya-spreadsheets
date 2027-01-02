// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-directors-wages.recalc.spec.js — the directors' wages of a Company
// package, on payslips and typed in the accounts, against the book read from it.

import { describe, it, expect } from "vitest";
import { HUB_WORKBOOK } from "../lib/workbook-recalc.js";
import { TIMEOUT, PAYSLIPS, person, BEN, pay, payNamed, readFromTyped } from "./helpers/payroll-typed.js";
import { RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";

describe.runIf(RUN_PRODUCTS.includes("ltd"))("the directors' wages of a Company package", () => {
  const DIRECTOR = person(1, "Dee Director", { isDirector: true });

  it(
    "leave out a director paid weekly, as the accounts do",
    async () => {
      const { workbook, ours } = await readFromTyped("ltd", "director-weekly", {
        employees: [{ ...DIRECTOR, payFrequency: "weekly" }, BEN],
        writes: { [PAYSLIPS]: { Apr: { ...pay(11, 800), ...pay(21, 820), ...payNamed(52, "Ben Sample", 1500) }, Jun: pay(31, 900) } },
      });
      expect(workbook).toMatchObject({ employeesWages: 4020, directorsWages: 0 });
      expect(ours).toEqual(workbook);
    },
    TIMEOUT,
  );

  it(
    "name the weekly pay of a director paid monthly",
    async () => {
      const { workbook, ours, named } = await readFromTyped("ltd", "director-on-weekly-rows", {
        employees: [DIRECTOR, BEN],
        writes: { [PAYSLIPS]: { Apr: { ...pay(11, 800), M11: 800, R11: 680 } } },
      });
      expect(workbook).toMatchObject({ employeesWages: 800, directorsWages: 0 });
      expect(ours).toEqual({ ...workbook, employeesWages: 0, directorsWages: 800 });
      expect(named("lines[payroll].diya-gl:grossPay")).toEqual([
        { at: "Apr!11", code: "director-paid-weekly", name: "Dee Director", amount: 800, difference: 0 },
      ]);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("directors' wages typed above the payslips of a Company package", () => {
  it(
    "leave the employees their own payslips, and name the figure below nil",
    async () => {
      const typed = { C17: 1100, D17: 110, E17: 55, H17: 137.5 };
      const { workbook, ours, named } = await readFromTyped("ltd", "typed-directors", {
        employees: [person(1, "Dee Director", { isDirector: true }), { ...BEN, payFrequency: "weekly" }],
        writes: { [PAYSLIPS]: { Apr: { ...pay(12, 400), ...pay(22, 400) } }, [HUB_WORKBOOK]: { WagesInterface: typed } },
      });
      expect(workbook).toMatchObject({ employeesWages: -300, directorsWages: 1100 });
      expect(ours).toMatchObject({ employeesWages: 800, directorsWages: 1100, employersNI: 237.5, profit: 87862.5 });
      expect(named("lines[payroll].diya-gl:grossPay")).toEqual([
        { at: "WagesInterface!4", code: "wages-below-nil", month: "2025-04", inWorkbook: -300, inBook: 800, difference: 1100 },
      ]);
    },
    TIMEOUT,
  );
});

describe.runIf(RUN_PRODUCTS.includes("ltd"))("directors' wages typed in a Company's accounts with no payslips", () => {
  it(
    "name the employees' wages that they leave below nil",
    async () => {
      const { workbook, ours, named } = await readFromTyped("ltd", "directors-typed-alone", {
        employees: [person(1, "Dee Director", { isDirector: true }), BEN],
        writes: { [HUB_WORKBOOK]: { WagesInterface: { C17: 1000, D17: -400, E17: 50, H17: 125 } } },
      });
      expect([workbook.employeesWages, ours.employeesWages, ours.directorsWages]).toEqual([-1000, 0, 1000]);
      expect(named("lines[payroll].diya-gl:grossPay")).toEqual([
        { at: "WagesInterface!4", code: "wages-below-nil", month: "2025-04", inWorkbook: -1000, inBook: 0, difference: 1000 },
      ]);
    },
    TIMEOUT,
  );
});
