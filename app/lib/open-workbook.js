// SPDX-License-Identifier: Apache-2.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// open-workbook.js — one edit of a workbook, given as its bytes or already
// open. A step that writes a package edits the open workbook in place, so the
// writer opens, recalculates and zips each workbook once however many steps
// it takes. The same step given bytes gives bytes back, finished.

import JSZip from "jszip";
import { refreshZipCachedValues } from "./cached-values.js";

const DOS_EPOCH = new Date("1980-01-01T00:00:00Z");
const COMPRESSION_LEVEL = 6;

/**
 * An open workbook's bytes. JSZip dates each folder entry it adds with the
 * time of the run, so every folder takes one fixed date and the same workbook
 * is the same bytes each time.
 *
 * @param {JSZip} zip
 * @param {{level?: number}} [options]
 * @returns {Promise<Uint8Array>}
 */
export function workbookBytes(zip, { level = COMPRESSION_LEVEL } = {}) {
  for (const entry of Object.values(zip.files)) if (entry.dir) entry.date = DOS_EPOCH;
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level } });
}

/**
 * Edit a workbook. An open one is edited in place and comes back open, for
 * its opener to recalculate and zip. Bytes come back as bytes: the same ones
 * when the edit returns false, which says that it changed nothing.
 *
 * @param {JSZip|Uint8Array|Buffer} workbook
 * @param {(zip: JSZip) => Promise<false|void>} edit
 * @param {{recalculates?: boolean, today?: number|null, level?: number}} [options] - recalculates brings every formula's cached value into line in the bytes given back; today is the Excel date serial TODAY() gives
 * @returns {Promise<JSZip|Uint8Array|Buffer>}
 */
export async function editWorkbook(workbook, edit, { recalculates = false, today = null, level } = {}) {
  if (workbook instanceof JSZip) {
    await edit(workbook);
    return workbook;
  }
  const zip = await JSZip.loadAsync(workbook);
  if ((await edit(zip)) === false) return workbook;
  if (recalculates && zip.file("xl/workbook.xml")) await refreshZipCachedValues(zip, null, { today });
  return workbookBytes(zip, { level });
}
