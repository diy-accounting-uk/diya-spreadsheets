// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// unknown-fields.test.js — a field that the schema does not name stays in the
// book: at each depth, in each written form, through an edit and into the next
// year. The reader names it by its place and refuses nothing for it.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";

import { BookWouldNotOpenError } from "../lib/book-opens.js";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { recordedEdit } from "../lib/diya-gl-history.js";
import { changeLineAmount } from "../lib/diya-gl-edits.js";
import { InvalidDiyaGlBookError, readBookSource, writeBookJson, writeDiyaGlZip } from "../lib/diya-gl-interchange.js";
import { parseDiyaGlData } from "../lib/diya-gl-loader.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { unknownFields, validateBook, validateLines } from "../lib/diya-gl-schema.js";
import { SCHEMA_RESOURCES, resourcePathWithinRoot } from "../lib/app-resources.js";
import { TOOLS, createSession } from "../lib/mcp/diya-gl-tools.js";
import { unknownPlaceOf } from "../lib/unknown-fields.js";
import { smallBook } from "./helpers/layout-books.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCHEMAS = resolve(ROOT, "web", "spreadsheets.diyaccounting.co.uk", "public", "schema");
const WHO = { by: "Example Keeper", via: "test" };

const read = (bytes, name = "book") => readBookSource(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes, name);

/** The small Company book with a field that no schema names in each kind of place. */
function newerBook() {
  const { book, lines } = smallBook("ltd");
  const [first, ...others] = lines;
  return {
    book: {
      ...book,
      "diya-gl:palette": { "name": "dusk", "shades": [1, 2.5], "has glow": true },
      "documentInfo": { ...book.documentInfo, "diya-gl:mood": "calm" },
      "entityInformation": { ...book.entityInformation, "diya-gl:mascot": "otter" },
      "accounts": {
        ...book.accounts,
        sales: {
          ...book.accounts.sales,
          "sales-product-a": { ...book.accounts.sales["sales-product-a"], "diya-gl:shelf": 3 },
        },
      },
      "employees": book.employees.map((employee) => ({
        ...employee,
        "startDate": "2024-06-01",
        "diya-gl:badge": { number: 7, issued: "2025-05-01" },
      })),
      "fixedAssets": book.fixedAssets.map((asset) => ({ ...asset, "diya-gl:paint": "blue" })),
      "openingBalances": { ...book.openingBalances, "diya-gl:tokens": 12.345 },
    },
    lines: [{ ...first, "diya-gl:weather": ["rain", { wind: 4 }] }, ...others],
  };
}

const PLACES = [
  "diya-gl:palette",
  "documentInfo.diya-gl:mood",
  "entityInformation.diya-gl:mascot",
  "accounts.sales.sales-product-a.diya-gl:shelf",
  "employees[0].diya-gl:badge",
  "fixedAssets[0].diya-gl:paint",
  "openingBalances.diya-gl:tokens",
  "lines[0].diya-gl:weather",
].sort();

const valuesIn = ({ book, lines }) => ({
  palette: book["diya-gl:palette"],
  mood: book.documentInfo["diya-gl:mood"],
  mascot: book.entityInformation["diya-gl:mascot"],
  shelf: book.accounts.sales["sales-product-a"]["diya-gl:shelf"],
  badge: book.employees[0]["diya-gl:badge"],
  paint: book.fixedAssets[0]["diya-gl:paint"],
  tokens: book.openingBalances["diya-gl:tokens"],
  weather: lines.map((line) => line["diya-gl:weather"]).filter(Boolean),
});
const VALUES = valuesIn(newerBook());

const zipOfFiles = async (files) => {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  return zip.generateAsync({ type: "uint8array" });
};

describe("a book with a field that the schema does not name in each kind of place", () => {
  const { book, lines } = newerBook();

  it("has no fault, and each field is named by its place", () => {
    expect(validateBook(book)).toMatchObject({ valid: true, errors: [] });
    expect(validateLines(lines, book)).toMatchObject({ valid: true, errors: [] });
    expect(unknownFields(book, lines).sort()).toEqual(PLACES);
  });

  it.each([
    ["JSON", () => writeBookJson(book, lines)],
    ["a zip", () => writeDiyaGlZip({ book, lines })],
    [
      "book.toml and lines.jsonl",
      () => zipOfFiles({ "book.toml": canonicalBookToml(book), "lines.jsonl": canonicalLinesJsonl(lines, book) }),
    ],
  ])("is read from %s with every field and its value", async (_form, write) => {
    const source = await read(await write());
    expect(valuesIn(source)).toEqual(VALUES);
    expect([...source.unknown].sort()).toEqual(PLACES);
  });

  it("has the same files when it is read and written again", () => {
    const toml = canonicalBookToml(book);
    const jsonl = canonicalLinesJsonl(lines, book);
    const again = parseDiyaGlData(toml, jsonl);
    expect(canonicalBookToml(again.book)).toBe(toml);
    expect(canonicalLinesJsonl(again.lines, again.book)).toBe(jsonl);
  });

  it("keeps them through an edit", () => {
    const sale = lines.find(({ sourceJournalID }) => sourceJournalID === "sales");
    const edited = recordedEdit(changeLineAmount, book, lines, { entryNumber: sale.entryNumber, newAmount: 48000 }, WHO);
    expect(valuesIn(edited)).toEqual(VALUES);
    expect(edited.lines.find(({ entryNumber }) => entryNumber === sale.entryNumber).amount).toBe(48000);
  });

  it("keeps the book's in the next year, in each table that the year still has", async () => {
    const { book: next } = await rolled({ book, lines });
    const { weather, ...ofBook } = VALUES;
    expect(valuesIn({ book: next, lines: [] })).toEqual({ ...ofBook, weather: [] });
    expect(weather).toHaveLength(1);
  });
});

it("keeps the one of an account whose name is a number in the next year", async () => {
  const { book, lines } = smallBook("ltd");
  const numbered = { "accountMainDescription": "Example Sales", "accountType": "income", "diya-gl:shelf": 3 };
  const withAccount = { ...book, accounts: { ...book.accounts, sales: { ...book.accounts.sales, 4999: numbered } } };
  expect(unknownFields(withAccount, lines)).toEqual(["accounts.sales.4999.diya-gl:shelf"]);
  const { book: next } = await rolled({ book: withAccount, lines });
  expect(next.accounts.sales[4999]["diya-gl:shelf"]).toBe(3);
});

async function rolled(source) {
  const rates = parseTOML(readFileSync(resolve(ROOT, "app", "data", "ltd-2026.toml"), "utf8"));
  return rollForward(source.book, source.lines, rates);
}

describe("the values of an unknown field", () => {
  const withField = (toml) => {
    const { book, lines } = smallBook("bst");
    return zipOfFiles({
      "book.toml": canonicalBookToml(book).replace("[entityInformation]\n", `[entityInformation]\n"diya-gl:later" = ${toml}\n`),
      "lines.jsonl": canonicalLinesJsonl(lines, book),
    });
  };

  it.each([
    ["a day", "2026-01-02", "2026-01-02"],
    ["a day with a time", "2026-01-02T03:04:05.000Z", "2026-01-02T03:04:05.000Z"],
    ["words with a quote and a new line", '"a \\"b\\"\\nc"', '"a \\"b\\"\\nc"'],
    ["a fraction of a penny", "0.12345", "0.12345"],
    ["a table in a list", "[{ b = 1, a = [true] }]", "[{ a = [true], b = 1 }]"],
    ["a name that every object has", "{ constructor = 1 }", "{ constructor = 1 }"],
  ])("%s is written as it was", async (_kind, toml, written) => {
    const { book } = await read(await withField(toml));
    expect(canonicalBookToml(book)).toContain(`"diya-gl:later" = ${written}\n`);
  });

  it.each([
    ["nothing", null],
    ["nothing in a list", [1, null]],
  ])("%s is refused, because book.toml cannot say it", async (_kind, value) => {
    const { book, lines } = smallBook("bst");
    const json = writeBookJson({ ...book, entityInformation: { ...book.entityInformation, "diya-gl:later": value } }, lines);
    await expect(read(json)).rejects.toThrow(
      /entityInformation\.diya-gl:later is a field that this version does not know, and it holds an empty value/,
    );
  });
});

describe("what is still refused", () => {
  const { book, lines } = smallBook("bst");

  it("a field that the schema names, with a wrong value", async () => {
    const wrong = { ...book, entityInformation: { ...book.entityInformation, "diya-gl:vatRegistered": "no", "diya-gl:mascot": "otter" } };
    await expect(read(writeBookJson(wrong, lines))).rejects.toThrow(InvalidDiyaGlBookError);
    expect(validateBook(wrong).errors).toEqual(["book/entityInformation/diya-gl:vatRegistered must be boolean"]);
  });

  it("a name that does not fit a table whose names are data", () => {
    const wrong = {
      ...book,
      accounts: { ...book.accounts, sales: { ...book.accounts.sales, "Sales A": { accountMainDescription: "A" } } },
    };
    expect(validateBook(wrong).errors).toContain("book/accounts/sales must NOT have additional properties");
    expect(validateBook(wrong).unknown).toEqual([]);
  });

  it("a field that the book's own format does not have, and the present one does, with a wrong value", async () => {
    const files = resolve(ROOT, "app", "test", "fixtures", "layouts", "books", "diya-gl-1", "bst");
    const toml = readFileSync(join(files, "book.toml"), "utf8");
    const jsonl = readFileSync(join(files, "lines.jsonl"), "utf8");
    const stating = (terms) =>
      zipOfFiles({ "book.toml": toml.replace("[entityInformation]\n", `[entityInformation]\n${terms}\n`), "lines.jsonl": jsonl });
    const needing = toml.replace("[documentInfo]\n", '[documentInfo]\n"diya-gl:needs" = 5\n');
    await expect(read(await zipOfFiles({ "book.toml": needing, "lines.jsonl": jsonl }))).rejects.toThrow(/diya-gl:needs must be object/);
    const source = await read(await stating('"diya-gl:finalTradingDate" = 2026-01-31\n"diya-gl:mascot" = "otter"'));
    expect(source.unknown).toEqual(["entityInformation.diya-gl:mascot"]);
  });

  it("a change that puts a wrong name in a book, and no change for a name that came with it", () => {
    const named = function markTheSale(_book, all) {
      return all.map((line) => ({ ...line, marmalade: 1 }));
    };
    expect(() => recordedEdit(named, book, lines, {}, WHO)).toThrow(BookWouldNotOpenError);
    expect(() => recordedEdit(named, book, lines, {}, WHO)).toThrow(/lines\[0\]\.marmalade is not a field of a DIYA-GL book/);
    const came = lines.map((line) => ({ ...line, marmalade: 1 }));
    const sale = came.find(({ sourceJournalID }) => sourceJournalID === "sales");
    const edited = recordedEdit(changeLineAmount, book, came, { entryNumber: sale.entryNumber, newAmount: 5 }, WHO);
    expect(edited.lines.every((line) => line.marmalade === 1)).toBe(true);
  });
});

it("is in no example book, so none of our own fields is missing from the schemas", () => {
  const files = globSync("examples/**/book.toml", { cwd: ROOT });
  expect(files.length).toBeGreaterThan(20);
  const found = files.flatMap((file) => {
    const linesFile = join(ROOT, dirname(file), "lines.jsonl");
    const { book, lines } = parseDiyaGlData(
      readFileSync(join(ROOT, file), "utf8"),
      existsSync(linesFile) ? readFileSync(linesFile, "utf8") : "",
    );
    return unknownFields(book, lines).map((place) => `${file}: ${place}`);
  });
  expect(found).toEqual([]);
});

it("knows each table of the schemas whose names are data", () => {
  const found = [];
  const walk = (schema, node, place) => {
    const at = node?.$ref
      ? node.$ref
          .split("/")
          .slice(1)
          .reduce((target, step) => target[step], schema)
      : node;
    if (!at || typeof at !== "object") return;
    if (at.patternProperties && !at.properties) found.push(place);
    for (const [name, field] of Object.entries(at.properties ?? {})) walk(schema, field, `${place}/${name}`);
    for (const field of Object.values(at.patternProperties ?? {})) walk(schema, field, `${place}/any-name`);
    if (at.items) walk(schema, at.items, `${place}/0`);
  };
  for (const { book, lines } of Object.values(SCHEMA_RESOURCES)) {
    for (const resource of [book, lines]) {
      const schema = JSON.parse(readFileSync(join(SCHEMAS, resourcePathWithinRoot(resource)), "utf8"));
      walk(schema, schema, "");
    }
  }
  expect(found.length).toBeGreaterThan(5);
  const unplaced = [...new Set(found)].filter(
    (instancePath) => unknownPlaceOf({ keyword: "additionalProperties", instancePath, params: { additionalProperty: "x" } }, {}) !== null,
  );
  expect(unplaced).toEqual([]);
});

describe("the commands and the tools", () => {
  let dir;
  const { book, lines } = newerBook();
  const run = (script, ...args) =>
    execFileSync(process.execPath, [resolve(ROOT, "app", "bin", script), ...args], { cwd: ROOT, encoding: "utf8", stdio: "pipe" });

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "unknown-fields-"));
    writeFileSync(join(dir, "book.toml"), canonicalBookToml(book));
    writeFileSync(join(dir, "lines.jsonl"), canonicalLinesJsonl(lines, book));
    writeFileSync(join(dir, "book.json"), writeBookJson(book, lines));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const inFolder = () => parseDiyaGlData(readFileSync(join(dir, "book.toml"), "utf8"), readFileSync(join(dir, "lines.jsonl"), "utf8"));

  it("edit a folder's book and leave them in it", () => {
    const sale = lines.find(({ sourceJournalID }) => sourceJournalID === "sales");
    run(
      "edit.js",
      dir,
      "--by",
      "Example Keeper",
      "--edit",
      "changeLineAmount",
      "--params",
      JSON.stringify({ entryNumber: sale.entryNumber, newAmount: 48000 }),
    );
    expect(valuesIn(inFolder())).toEqual(VALUES);
  }, 30000);

  it("name the ones that a workbook leaves out", async () => {
    const session = createSession();
    const opened = await TOOLS.extract_book.handler(session, { path: join(dir, "book.json") });
    expect([...opened.unknown].sort()).toEqual(PLACES);
    expect(opened.report.values.length).toBeGreaterThan(100);
    const saved = await TOOLS.save_workbook.handler(session, { format: "zip" });
    expect([...saved.fieldsLeftOut].sort()).toEqual(PLACES);
    const json = await TOOLS.save_workbook.handler(session, { format: "json" });
    expect(json.fieldsLeftOut).toBeUndefined();
    expect(valuesIn(await read(new Uint8Array(Buffer.from(json.base64, "base64"))))).toEqual(VALUES);
  }, 60000);
});
