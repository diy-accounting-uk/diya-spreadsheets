// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// second-copies.js — a zip of workbooks with one of them twice, each copy with
// the day it was saved, and accounts whose link names the copy.

import JSZip from "jszip";

/** A zip of the workbooks, each under its name. */
export async function zipOfWorkbooks(files) {
  const zip = new JSZip();
  for (const [name, bytes] of Object.entries(files)) zip.file(name, bytes);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** A workbook that its spreadsheet program last saved on a day, YYYY-MM-DD. */
export async function savedOn(bytes, day) {
  const zip = await JSZip.loadAsync(bytes);
  const part = "docProps/core.xml";
  const core = await zip.file(part).async("string");
  const dated = core.replace(/(<dcterms:modified[^>]*>)[^<]*/, `$1${day}T09:30:00Z`);
  if (dated === core) throw new Error("the workbook states no day that it was saved");
  zip.file(part, dated);
  return zip.generateAsync({ type: "uint8array" });
}

/** The accounts workbook with its link to a file pointing at a copy of it. */
export async function linkedToCopy(bytes, file, copy) {
  const zip = await JSZip.loadAsync(bytes);
  let changed = 0;
  for (const path of Object.keys(zip.files).filter((name) => name.startsWith("xl/externalLinks/_rels/"))) {
    const rels = await zip.file(path).async("string");
    const next = rels.replace(new RegExp(`(Target="[^"]*)${file.replace(".", "\\.")}"`, "g"), `$1${encodeURIComponent(copy)}"`);
    if (next === rels) continue;
    zip.file(path, next);
    changed += 1;
  }
  if (changed === 0) throw new Error(`the accounts workbook has no link to ${file}`);
  return zip.generateAsync({ type: "uint8array" });
}
