// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-parts.js — the files inside a workbook, by name and content. Two
// workbooks with the same parts open as the same workbook, whichever
// compression level each part was zipped at.

import JSZip from "jszip";
import { createHash } from "crypto";

/**
 * @param {Uint8Array|Buffer} bytes - an xlsx or docx
 * @returns {Promise<Object<string, string>>} the SHA-256 digest of each part, by its name
 */
export async function partsOf(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files)
    .filter((name) => !zip.files[name].dir)
    .sort();
  const digests = await Promise.all(
    names.map(async (name) =>
      createHash("sha256")
        .update(await zip.file(name).async("nodebuffer"))
        .digest("hex"),
    ),
  );
  return Object.fromEntries(names.map((name, index) => [name, digests[index]]));
}
