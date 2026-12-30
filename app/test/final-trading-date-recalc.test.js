// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// final-trading-date-recalc.test.js — a Basic Sole Trader or Taxi Driver book
// that states its final date of trading gives the figures its workbook gives,
// recalculated by LibreOffice, for assets sold above and below their value and
// assets kept. The Self Employed book's are in se-asset-sale-pools-recalc.test.js.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { describe } from "vitest";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { LAND_CASE, SALE_CASES, VAN_CASES } from "./helpers/asset-sale-cases.js";
import { itMatchesItsWorkbook } from "./helpers/trader-sale-recalc.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;

// A case of a trade that goes on is held here to the workbook alone: its boxes are not those of an ended trade.
const CASES = [
  ...SALE_CASES.filter(({ ended }) => ended),
  ...SALE_CASES.filter(
    ({ ended, assets }) => !ended && assets.some(({ special, row, soldFor }) => special || (row === "bought" && soldFor)),
  ).map(({ name, assets }) => ({ name, assets })),
  ...VAN_CASES,
];

describeCalc.each(["bst", "taxi"])("a %s book with a final date of trading, recalculated by LibreOffice", (product) => {
  itMatchesItsWorkbook(product, [...CASES, ...(product === "bst" ? [LAND_CASE] : [])], "2026-12-31");
});
