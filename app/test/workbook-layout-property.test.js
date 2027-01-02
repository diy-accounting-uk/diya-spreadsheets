// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-layout-property.test.js — each workbook that we write states its
// layout in a document property, and nothing else in it moves. The content
// decides which layout a package is: a property that says another is a finding,
// and a package without one opens as before.

import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { openWorkbookPackage, readBookSource } from "../lib/diya-gl-interchange.js";
import { applyCoreProperties, generateSpreadsheet } from "../lib/generator.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { PRODUCTS } from "../lib/products.js";
import { LAYOUT_PROPERTY, layoutOfPackage, layoutWritten } from "../lib/workbook-layouts.js";
import { customPropertyOf, withCustomProperty } from "../lib/workbook-custom-properties.js";
import { workbookSetFromDirectory, workbookSetFromZipBytes } from "../lib/workbook-set.js";
import { zipOfPackage } from "./helpers/any-year-package.js";

const ROOT = process.cwd();
const BOOKS = {
  bst: "precision-code-ltd/bst",
  taxi: "basic-taxi-driver/taxi",
  se: "precision-code-ltd/advanced",
  ltd: "precision-code-ltd/full",
};
const ALL = Object.keys(BOOKS);
const TIMEOUT = 120000;

const statedBy = async (bytes) => customPropertyOf(await JSZip.loadAsync(bytes), LAYOUT_PROPERTY);

async function savedFiles(product) {
  const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", BOOKS[product]));
  const { files } = await saveWorkbookFiles(book, lines);
  return Object.fromEntries(files.map(({ name, bytes }) => [name, bytes]));
}

describe("the layout that a written workbook states", () => {
  it.each(ALL)(
    "is the one of its content in every workbook of a %s package saved from a book",
    async (product) => {
      const files = await savedFiles(product);
      for (const [name, bytes] of Object.entries(files)) {
        expect(await statedBy(bytes), name).toBe(name.endsWith(".xlsx") ? layoutWritten(product).id : null);
      }
      const { layout, findings } = await layoutOfPackage(await workbookSetFromZipBytes(await zipOfPackage(files)), product);
      expect(layout.id).toBe(layoutWritten(product).id);
      expect(findings).toEqual([]);
    },
    TIMEOUT,
  );

  it.each([
    ["bst", "se-2025-2026"],
    ["taxi", "se-2025-2026"],
    ["se", "se-2025-2026"],
    ["ltd", "ltd-2025"],
  ])(
    "is the one of its content in every workbook of a %s package that the generator makes",
    async (product, years) => {
      const directory = mkdtempSync(join(tmpdir(), "layout-property-"));
      try {
        const yearEnd = product === "ltd" ? ["--year-end", "2026-03-31"] : [];
        const args = ["app/bin/generate.js", "--package", product, "--years", years, ...yearEnd, "--skip-guide", "--output-dir", directory];
        execFileSync(process.execPath, args, { cwd: ROOT, stdio: "pipe" });
        const [name] = readdirSync(directory);
        const set = await workbookSetFromDirectory(join(directory, name));
        for (const file of set.names()) expect(await statedBy(await set.bytes(file)), file).toBe(layoutWritten(product).id);
        expect(await layoutOfPackage(set, product)).toMatchObject({ layout: { id: layoutWritten(product).id }, findings: [] });
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  it("is the only thing that it adds: every sheet and every other part is the same to the byte", async () => {
    const partsOf = async (bytes) => {
      const zip = await JSZip.loadAsync(bytes);
      const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
      return new Map(await Promise.all(names.map(async (name) => [name, (await zip.file(name).async("nodebuffer")).toString("base64")])));
    };
    for (const product of ALL) {
      const directory = resolve(ROOT, "app", "templates", product);
      const meta = parseTOML(readFileSync(resolve(directory, "meta.toml"), "utf8"));
      const taxData = parseTOML(
        readFileSync(resolve(ROOT, "app", "data", product === "ltd" ? "ltd-2025.toml" : "se-2025-2026.toml"), "utf8"),
      );
      for (const name of (meta.template.files ?? [meta.template.spreadsheet]).filter((file) => file.endsWith(".xlsx"))) {
        const template = readFileSync(resolve(directory, name));
        const config = meta.template.files ? meta.sheets?.[name.replace(".xlsx", "").toLowerCase()] : meta.sheets;
        const made = (options) =>
          config && Object.keys(config).length > 0
            ? generateSpreadsheet(template, taxData, config, options)
            : applyCoreProperties(template, options);
        const [without, stating] = [await partsOf(await made({})), await partsOf(await made({ product }))];
        const moved = [...stating.keys()].filter((part) => stating.get(part) !== without.get(part)).sort();
        expect(moved, `${product} ${name}`).toEqual(["[Content_Types].xml", "_rels/.rels", "docProps/custom.xml"]);
        expect([...without.keys()].filter((part) => !stating.has(part))).toEqual([]);
      }
    }
  }, 240000);
});

describe("a package whose property and content disagree", () => {
  let files;
  beforeAll(async () => {
    files = await savedFiles("ltd");
  }, TIMEOUT);
  const read = async (changed) => {
    const bytes = await zipOfPackage(changed);
    const { findings } = await layoutOfPackage(await workbookSetFromZipBytes(bytes), "ltd");
    return { findings, source: await readBookSource(bytes, "package.zip", { products: PRODUCTS }) };
  };

  it(
    "has one finding for each such workbook, and opens as its content",
    async () => {
      const changed = {
        ...files,
        "Sales.xlsx": await withCustomProperty(files["Sales.xlsx"], LAYOUT_PROPERTY, "company-2025"),
        "Payslips.xlsx": await withCustomProperty(files["Payslips.xlsx"], LAYOUT_PROPERTY, "not-in-the-list"),
      };
      const { findings, source } = await read(changed);
      expect(findings).toEqual([
        {
          file: "Payslips.xlsx",
          stated: "not-in-the-list",
          message: 'Payslips.xlsx says that its layout is "not-in-the-list", and its content is that of "company-2026-12"',
        },
        {
          file: "Sales.xlsx",
          stated: "company-2025",
          message: 'Sales.xlsx says that its layout is "company-2025", and its content is that of "company-2026-12"',
        },
      ]);
      expect(source.layout).toBe("company-2026-12");
      expect(source.lines.length).toBeGreaterThan(0);
    },
    TIMEOUT,
  );

  it(
    "has none where a program dropped the property, and one where a person retyped it as a number",
    async () => {
      const edited = async (name, edit) => {
        const zip = await JSZip.loadAsync(files[name]);
        const xml = await zip.file("docProps/custom.xml").async("string");
        zip.file("docProps/custom.xml", edit(xml));
        return zip.generateAsync({ type: "nodebuffer" });
      };
      const { findings, source } = await read({
        ...files,
        "Sales.xlsx": await edited("Sales.xlsx", (xml) => xml.replace(/<property\b[\s\S]*<\/property>/, "")),
        "Purchases.xlsx": await edited("Purchases.xlsx", (xml) => xml.replace(/<vt:lpwstr>[^<]*<\/vt:lpwstr>/, "<vt:i4>12</vt:i4>")),
      });
      expect(findings.map(({ file, stated }) => [file, stated])).toEqual([["Purchases.xlsx", "12"]]);
      expect(source.layout).toBe("company-2026-12");
    },
    TIMEOUT,
  );
});

describe("a package from before the property", () => {
  it("has no finding", async () => {
    const files = await savedFiles("bst");
    const [name] = Object.keys(files);
    const zip = await JSZip.loadAsync(files[name]);
    zip.remove("docProps/custom.xml");
    const set = await workbookSetFromZipBytes(await zipOfPackage({ [name]: await zip.generateAsync({ type: "nodebuffer" }) }));
    expect((await layoutOfPackage(set, "bst")).findings).toEqual([]);
    expect((await openWorkbookPackage(set)).layout).toBe("bst-2024");
  });
});
