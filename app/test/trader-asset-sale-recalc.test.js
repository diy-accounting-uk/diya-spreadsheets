// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// trader-asset-sale-recalc.test.js — a Basic Sole Trader or Taxi Driver book
// that sells an asset in a year of a trade that goes on gives the figures its
// workbook gives, recalculated by LibreOffice, for each kind of sale.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { describe } from "vitest";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { LAND_CASE, SALE_CASES, VAN_CASES } from "./helpers/asset-sale-cases.js";
import { itMatchesItsWorkbook } from "./helpers/trader-sale-recalc.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;
const CASES = [...SALE_CASES.filter(({ ended }) => !ended), ...VAN_CASES];

describeCalc.each(["bst", "taxi"])("a %s book that sells an asset, recalculated by LibreOffice", (product) => {
  itMatchesItsWorkbook(product, [...CASES, ...(product === "bst" ? [LAND_CASE] : [])]);
});
