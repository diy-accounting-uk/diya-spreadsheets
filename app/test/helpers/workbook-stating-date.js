// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-stating-date.js — an example workbook of each sole trader product
// as a person opens it, with a final date of trading typed on it or without.

import { readFileSync, readdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { applyCellWrites, toExcelSerial } from "../../lib/spreadsheet-runner.js";

const EXAMPLES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "examples");
export const SOLE_TRADER_WORKBOOKS = {
  bst: { dir: "bst-latest", hub: "GB_Accounts_Basic_Sole_Trader.xlsx", cell: "N21" },
  taxi: { dir: "taxi-latest", hub: "GB_Accounts_Taxi_Driver.xlsx", cell: "N21" },
  se: { dir: "se-latest", hub: "Financialaccounts.xlsx", cell: "N24" },
};

/**
 * @param {"bst"|"taxi"|"se"} product
 * @param {{stated: boolean, on: number}} options - on is the Excel serial of the date typed
 * @returns {Promise<{name: string, bytes: Buffer}>} one workbook, or the Self Employed package's zip
 */
export async function workbookToOpen(product, { stated, on = toExcelSerial(2025, 12, 31) }) {
  const { dir, hub, cell } = SOLE_TRADER_WORKBOOKS[product];
  const read = (name) => readFileSync(resolve(EXAMPLES, dir, name));
  const typed = { "Business Details": { [cell]: on } };
  const hubBytes = stated ? await applyCellWrites(read(hub), typed, { refreshFormulaResults: false }) : read(hub);
  if (product !== "se") return { name: hub, bytes: Buffer.from(hubBytes) };
  const zip = new JSZip();
  for (const name of readdirSync(resolve(EXAMPLES, dir))) zip.file(name, name === hub ? hubBytes : read(name));
  return { name: "GB_Accounts_Self_Employed.zip", bytes: await zip.generateAsync({ type: "nodebuffer" }) };
}
