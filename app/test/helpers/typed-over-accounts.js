// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// typed-over-accounts.js — the example packages as they are, with one cost of
// their accounts typed over, and with a sale added in the sales file after the
// accounts file was last saved.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { applyCellWrites } from "../../lib/spreadsheet-runner.js";

const EXAMPLES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "examples");
const HUB = "Financialaccounts.xlsx";

/** The cost typed over in each product's accounts, and the total that it is part of. */
export const TYPED_COST = {
  bst: { file: "GB_Accounts_Basic_Sole_Trader.xlsx", sheet: "Profit & Loss Acc", cell: "C15", expenses: "C22" },
  taxi: { file: "GB_Accounts_Taxi_Driver.xlsx", sheet: "Profit & Loss Acc", cell: "B16", expenses: "B22" },
  se: { file: HUB, sheet: "Profit & Loss Account", cell: "B25", expenses: "B35" },
  ltd: { file: HUB, sheet: "PubP&L", cell: "E33", expenses: "F44" },
};
export const TYPED_AMOUNT = 9000;

/** An example package's workbooks by file name. */
export function exampleFiles(product) {
  const dir = resolve(EXAMPLES, `${product}-latest`);
  const names = readdirSync(dir).filter((name) => name.endsWith(".xlsx"));
  return Object.fromEntries(names.map((name) => [name, readFileSync(resolve(dir, name))]));
}

/** The package with TYPED_AMOUNT in place of the sum of one cost. */
export async function withCostTypedOver(product, files = exampleFiles(product)) {
  const { file, sheet, cell } = TYPED_COST[product];
  return { ...files, [file]: await applyCellWrites(files[file], { [sheet]: { [cell]: TYPED_AMOUNT } }) };
}

// The amount of the first sale of April, on each product's own layout.
const FIRST_SALE = {
  bst: { file: TYPED_COST.bst.file, sheet: "SalesApr", cell: "F4" },
  taxi: { file: TYPED_COST.taxi.file, sheet: "SalesApr", cell: "E6" },
  se: { file: "Sales.xlsx", sheet: "Apr", cell: "G5" },
  ltd: { file: "Sales.xlsx", sheet: "Apr", cell: "F5" },
};

async function withFirstSaleOf(product, amount, options) {
  const files = exampleFiles(product);
  const { file, sheet, cell } = FIRST_SALE[product];
  return { ...files, [file]: await applyCellWrites(files[file], { [sheet]: { [cell]: amount } }, options) };
}

/** The package after the first April sale grew and Sales.xlsx alone was worked out and saved. */
export const withSaleChangedLater = (product) => withFirstSaleOf(product, 25000);

/** The package after a program wrote a larger first April sale and worked no formula out. */
export const withSaleWrittenAlone = (product) => withFirstSaleOf(product, 25000, { refreshFormulaResults: false });

/** The bytes a person opens: the one workbook, or the zip of the package. */
export async function openable(files) {
  const names = Object.keys(files);
  if (names.length === 1) return { name: names[0], bytes: Buffer.from(files[names[0]]) };
  const zip = new JSZip();
  for (const name of names) zip.file(name, files[name]);
  return { name: "package.zip", bytes: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) };
}
