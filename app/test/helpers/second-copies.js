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

/** The accounts with the named month tabs of a file read from a copy of it, and the other tabs from the file. */
export async function readFromBoth(hub, file, copy, tabs) {
  const zip = await JSZip.loadAsync(hub);
  const workbook = await zip.file("xl/workbook.xml").async("string");
  const rels = await zip.file("xl/_rels/workbook.xml.rels").async("string");
  const ids = [...workbook.matchAll(/<externalReference[^>]*r:id="(rId\d+)"/g)].map(([, id]) => id);
  const numberOf = (id) => /externalLink(\d+)\.xml/.exec(new RegExp(`<Relationship [^>]*Id="${id}"[^>]*>`).exec(rels)[0])[1];
  const linkRels = (number) => `xl/externalLinks/_rels/externalLink${number}.xml.rels`;
  let position;
  let from;
  for (const [index, id] of ids.entries()) {
    const text = await zip.file(linkRels(numberOf(id))).async("string");
    if (text.includes(`${file}"`)) [position, from] = [index + 1, numberOf(id)];
  }
  const added = 1 + Math.max(...ids.map((id) => Number(numberOf(id))));
  const text = await zip.file(linkRels(from)).async("string");
  zip.file(linkRels(added), text.replaceAll(file, encodeURIComponent(copy)));
  zip.file(`xl/externalLinks/externalLink${added}.xml`, await zip.file(`xl/externalLinks/externalLink${from}.xml`).async("string"));
  const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink";
  zip.file(
    "xl/_rels/workbook.xml.rels",
    rels.replace(
      "</Relationships>",
      `<Relationship Id="rId900" Type="${type}" Target="externalLinks/externalLink${added}.xml"/></Relationships>`,
    ),
  );
  zip.file("xl/workbook.xml", workbook.replace("</externalReferences>", '<externalReference r:id="rId900"/></externalReferences>'));
  const types = await zip.file("[Content_Types].xml").async("string");
  const part = '<Override PartName="/xl/externalLinks/externalLink';
  const kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml";
  zip.file("[Content_Types].xml", types.replace("</Types>", `${part}${added}.xml" ContentType="${kind}"/></Types>`));
  let changed = 0;
  for (const path of Object.keys(zip.files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))) {
    const sheet = await zip.file(path).async("string");
    const next = tabs.reduce((xml, tab) => xml.replaceAll(`[${position}]${tab}!`, () => (changed++, `[${ids.length + 1}]${tab}!`)), sheet);
    if (next !== sheet) zip.file(path, next);
  }
  if (changed === 0) throw new Error(`no formula of the accounts reads ${tabs.join(", ")} of ${file}`);
  return zip.generateAsync({ type: "uint8array" });
}
