// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// payroll-points.js — an example package with a kind of statutory pay that the
// sheet does not know in April, and the wages of May typed in the accounts.

import { applyCellWrites } from "../../lib/spreadsheet-runner.js";
import { exampleFiles } from "./typed-over-accounts.js";

const WAGES_SHEET = { se: "Wagesinterface", ltd: "WagesInterface" };
const HUB = "Financialaccounts.xlsx";
const PAYSLIPS = "Payslips.xlsx";

/** @param {"se"|"ltd"} product */
export async function withPayrollPoints(product) {
  const files = exampleFiles(product);
  return {
    ...files,
    [PAYSLIPS]: await applyCellWrites(files[PAYSLIPS], { Apr: { G51: "SMP ", H51: 100 } }),
    [HUB]: await applyCellWrites(files[HUB], { [WAGES_SHEET[product]]: { C5: 1000, D5: 100, E5: 50, H5: 125 } }),
  };
}
