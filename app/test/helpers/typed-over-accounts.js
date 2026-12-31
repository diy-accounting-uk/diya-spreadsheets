// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// typed-over-accounts.js — the example packages as they are, with one cost of
// their accounts typed over, with an answer to the Company's question about
// its bank interest, and with a sale added in the sales file after the
// accounts file was last saved.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { refreshZipCachedValues } from "../../lib/cached-values.js";
import { applyCellWrites } from "../../lib/spreadsheet-runner.js";
import { buildSheetMap } from "../../lib/xlsx-parts.js";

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

const TAX_WHEN_X = /IF\(OpenAccounts!P8=(&quot;|")X\1,(EF58\/\(\(100-Admin!P7\)\/100\)-EF58),0\)/;
const OLDER_QUESTION = "If bank interest received Gross e.g. Co-op Enter X";

// The accounts file as it was when an X said that the bank took no tax off, and a blank said that it did.
async function askingForGross(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const path = (await buildSheetMap(zip)).get("TrialBalance");
  const xml = await zip.file(path).async("string");
  const older = xml.replace(TAX_WHEN_X, "IF(OpenAccounts!P8=$1X$1,0,$2)");
  if (older === xml) throw new Error("TrialBalance!EH58 no longer adds tax to the bank interest by OpenAccounts!P8");
  zip.file(path, older);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

/**
 * A Company package whose question about the bank interest has the answer given,
 * worked out: today's question, or the older one that asks the other way round.
 */
export async function withInterestAnswer({ older, answer }, files = exampleFiles("ltd")) {
  const accounts = older ? await askingForGross(files[HUB]) : files[HUB];
  const writes = { P8: answer, ...(older && { K8: OLDER_QUESTION }) };
  return { ...files, [HUB]: await applyCellWrites(accounts, { OpenAccounts: writes }) };
}

/** The package with a formula that divides by nothing in one cell of the accounts, worked out. */
export async function withErrorIn(product, sheet, cell) {
  const files = exampleFiles(product);
  const { file } = TYPED_COST[product];
  const zip = await JSZip.loadAsync(files[file]);
  const path = (await buildSheetMap(zip)).get(sheet);
  const xml = await zip.file(path).async("string");
  const broken = xml.replace(new RegExp(`(<c r="${cell}"[^>]*>)(?:(?!</c>).)*</c>`, "s"), "$1<f>1/0</f><v>0</v></c>");
  if (broken === xml) throw new Error(`${sheet}!${cell} is not in ${file}`);
  zip.file(path, broken);
  await refreshZipCachedValues(zip);
  return { ...files, [file]: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) };
}

/** The bytes a person opens: the one workbook, or the zip of the package. */
export async function openable(files) {
  const names = Object.keys(files);
  if (names.length === 1) return { name: names[0], bytes: Buffer.from(files[names[0]]) };
  const zip = new JSZip();
  for (const name of names) zip.file(name, files[name]);
  return { name: "package.zip", bytes: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }) };
}
