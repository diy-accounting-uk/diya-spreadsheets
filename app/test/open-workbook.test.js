// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// open-workbook.test.js — a step of the package writer edits an open workbook
// in place or gives bytes for bytes; the writer opens and zips each workbook
// once; and recalculations held in memory end as ones written each time.

import { describe, it, expect, vi, afterEach } from "vitest";
import JSZip from "jszip";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

import { editWorkbook } from "../lib/open-workbook.js";
import { Recalculation, refreshZipCachedValues } from "../lib/cached-values.js";
import { applyCellWrites } from "../lib/spreadsheet-runner.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { savePackageZip } from "../lib/product-workbook.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SHEET = "xl/worksheets/sheet1.xml";

function openWorkbook(rows) {
  const zip = new JSZip();
  zip.file("xl/workbook.xml", '<workbook><sheets><sheet name="Sheet" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>');
  zip.file(SHEET, `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
  return zip;
}

const bytesOf = (zip) => zip.generateAsync({ type: "uint8array" });
const sheetOf = async (workbook) => (await JSZip.loadAsync(workbook)).file(SHEET).async("string");

afterEach(() => vi.restoreAllMocks());

describe("editWorkbook", () => {
  const rows = '<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>A1*2</f><v>4</v></c></row>';
  const putThree = async (zip) => {
    zip.file(SHEET, (await zip.file(SHEET).async("string")).replace('<c r="A1"><v>2</v>', '<c r="A1"><v>3</v>'));
  };

  it("gives the same bytes back when the edit changes nothing", async () => {
    const bytes = await bytesOf(openWorkbook(rows));
    expect(await editWorkbook(bytes, async () => false)).toBe(bytes);
  });

  it("recalculates the bytes it gives back, when asked", async () => {
    const bytes = await bytesOf(openWorkbook(rows));
    expect(await sheetOf(await editWorkbook(bytes, putThree))).toContain("<v>4</v>");
    expect(await sheetOf(await editWorkbook(bytes, putThree, { recalculates: true }))).toContain("<v>6</v>");
  });

  it("edits an open workbook in place and leaves it to its opener to recalculate", async () => {
    const zip = openWorkbook(rows);
    expect(await editWorkbook(zip, putThree, { recalculates: true })).toBe(zip);
    expect(await zip.file(SHEET).async("string")).toContain('<c r="A1"><v>3</v></c><c r="B1"><f>A1*2</f><v>4</v></c>');
  });
});

describe("a package", () => {
  it("opens each template once, and zips each workbook once and the package once", async () => {
    const opened = vi.spyOn(JSZip.prototype, "loadAsync");
    const zipped = vi.spyOn(JSZip.prototype, "generateAsync");
    const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples/brickwork-pro/se-nonvat"));
    await savePackageZip(book, lines);
    expect(opened).toHaveBeenCalledTimes(9);
    expect(zipped).toHaveBeenCalledTimes(10);
  }, 120000);
});

describe("a cell write", () => {
  it("keeps a text with a dollar sign and a sign after it as it stands", async () => {
    const bytes = await bytesOf(openWorkbook('<row r="1"><c r="A1" s="3"/></row>'));
    const written = await applyCellWrites(bytes, { Sheet: { A1: "Fee $$ and $& and $1" } });
    expect(await sheetOf(written)).toContain('<c r="A1" s="3" t="inlineStr"><is><t>Fee $$ and $&amp; and $1</t></is></c>');
  });

  it("refuses a sheet with something between its rows, which it would lose", async () => {
    const bytes = await bytesOf(openWorkbook('<row r="1"><c r="A1"/></row><!-- a note --><row r="2"><c r="A2"/></row>'));
    await expect(applyCellWrites(bytes, { Sheet: { A1: 1 } })).rejects.toThrow(/between its rows/);
  });
});

describe("recalculations held in memory", () => {
  // 0.57 / 3 is 0.18999999999999997, which stands for the 0.19 already there.
  const rows =
    '<row r="1"><c r="A1"><v>0</v></c><c r="B1"><v>1</v></c><c r="C1"><f>IF(A1&gt;0,A1/B1,D1)</f><v>7</v></c><c r="D1"><v>0.19</v></c></row>' +
    '<row r="2"><c r="C2"><f>C1*100</f><v>7</v></c><c r="D2"><f>B1+1</f><v>7</v></c></row>';
  const writes = { Sheet: { A1: 0.57, B1: 3, D2: 5 } };

  it("end as they do when each is written into the sheet before the next", async () => {
    const written = openWorkbook(rows);
    await refreshZipCachedValues(written);
    await applyCellWrites(written, writes);
    await refreshZipCachedValues(written);

    const zip = openWorkbook(rows);
    const recalculation = new Recalculation(zip);
    await recalculation.run();
    expect(await zip.file(SHEET).async("string")).toContain("<v>7</v>");
    await applyCellWrites(zip, writes);
    await recalculation.run();
    recalculation.write();

    const sheet = await zip.file(SHEET).async("string");
    expect(sheet).toBe(await written.file(SHEET).async("string"));
    expect(sheet).toContain("D1)</f><v>0.19</v>");
    expect(sheet).toContain('<c r="D2"><v>5</v></c>');
  });
});
