// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-employment-allowance.recalc.spec.js — the Employment Allowance that a
// Company package uses, against the claim of the book read from it.

import { describe, it, expect } from "vitest";
import { HUB_WORKBOOK } from "../lib/workbook-recalc.js";
import { TIMEOUT, PAYSLIPS, ANN, BEN, payNamed, readFromTyped } from "./helpers/payroll-typed.js";
import { RUN_PRODUCTS } from "./helpers/workbook-recalc-books.js";

describe.runIf(RUN_PRODUCTS.includes("ltd"))("the Employment Allowance of a Company package", () => {
  const SUMMARIES = "employerPaymentSummaries[].employmentAllowance";

  it(
    "has the limit of each tax year, and states none as used before the book",
    async () => {
      const { workbook, ours, book, named } = await readFromTyped("ltd", "allowance-two-limits", {
        yearEnd: "2025-06-30",
        employees: [ANN, BEN],
        writes: {
          [PAYSLIPS]: {
            Jul: payNamed(51, "Ann Example", 45000, { employerNI: 6000 }),
            May: payNamed(51, "Ann Example", 50000, { employerNI: 7000 }),
          },
          [HUB_WORKBOOK]: { WagesInterface: { P4: 5000, P14: 7000 } },
        },
      });
      expect(ours).toEqual(workbook);
      expect(named(SUMMARIES)).toEqual([]);
      expect(book.employerPaymentSummaries).toEqual([
        { taxYear: "2024-25", taxMonth: 4, employmentAllowance: true },
        { taxYear: "2025-26", taxMonth: 2, employmentAllowance: true },
      ]);
    },
    TIMEOUT,
  );

  const twoMonths = (employerNI, allowance) => ({
    employees: [ANN, BEN],
    writes: {
      [PAYSLIPS]: {
        Apr: payNamed(51, "Ann Example", 4000, { employerNI }),
        May: payNamed(51, "Ann Example", 4000, { employerNI }),
      },
      [HUB_WORKBOOK]: { WagesInterface: { P4: allowance[0], P5: allowance[1] } },
    },
  });

  it.each([
    [
      "in whole pounds",
      437.5,
      [437, 437],
      { workbook: 1, ours: 0 },
      [
        [4, "2025-04", 437, 437.5],
        [5, "2025-05", 437, 437.5],
      ],
    ],
    ["in part of a month", 500, [200, 500], { workbook: 300, ours: 500 }, [[4, "2025-04", 200, 0]]],
    ["over its limit", 9000, [9000, 9000], { workbook: 0, ours: 7500 }, [[5, "2025-05", 9000, 1500]]],
  ])(
    "typed %s is claimed as near as a claim can be, and the rest is named",
    async (how, employerNI, allowance, costs, reasons) => {
      const { workbook, ours, named } = await readFromTyped(
        "ltd",
        `allowance-${how.replaceAll(" ", "-")}`,
        twoMonths(employerNI, allowance),
      );
      expect({ workbook: workbook.employersNI, ours: ours.employersNI }).toEqual(costs);
      expect(Math.round((ours.profit - workbook.profit) * 100) / 100).toBe(costs.workbook - costs.ours);
      expect(named(SUMMARIES)).toEqual(
        reasons.map(([row, month, inWorkbook, inBook]) => ({
          at: `WagesInterface!${row}`,
          code: "employment-allowance",
          month,
          inWorkbook,
          inBook,
          difference: Math.round((inBook - inWorkbook) * 100) / 100,
        })),
      );
    },
    TIMEOUT,
  );
});
