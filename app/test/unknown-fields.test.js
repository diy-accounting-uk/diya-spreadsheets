// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// unknown-fields.test.js — a field that the schema does not name stays in the
// book: at each depth, in each written form, through an edit and into the next
// year. The reader names it by its place and refuses nothing for it.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import JSZip from "jszip";
import { parse as parseTOML } from "smol-toml";

import { BookWouldNotOpenError } from "../lib/book-opens.js";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { recordChange, recordedEdit } from "../lib/diya-gl-history.js";
import { changeLineAmount, setKeepUntil, setMatchRule, setPaymentTerms } from "../lib/diya-gl-edits.js";
import { InvalidDiyaGlBookError, readBookSource, writeBookJson, writeDiyaGlZip } from "../lib/diya-gl-interchange.js";
import { parseDiyaGlData } from "../lib/diya-gl-loader.js";
import { rollForward } from "../lib/diya-gl-roll-forward.js";
import { unknownFields, validateBook, validateLines } from "../lib/diya-gl-schema.js";
import { SCHEMA_RESOURCES, resourcePathWithinRoot } from "../lib/app-resources.js";
import { TOOLS, createSession, runEdit } from "../lib/mcp/diya-gl-tools.js";
import { placesInWords, unknownPlaceOf, withUnknownFieldsOf } from "../lib/unknown-fields.js";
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

describe("the next year's list of an invoice number that is there twice", () => {
  const invoice = (timing, amount, more) => ({ counterparty: "Example Wholesale", invoice: "EW-1", amount, timing, ...more });
  const openedWith = async (creditors) => {
    const { book, lines } = smallBook("ltd");
    return (await rolled({ book: { ...book, creditors }, lines })).book.creditors;
  };

  it("has the field of the invoice that is still open", async () => {
    const both = [invoice("opening", 3700, { "diya-gl:paint": 1 }), invoice("closing", 6290, { "diya-gl:paint": 2 })];
    expect(await openedWith(both)).toEqual([invoice("opening", 6290, { "diya-gl:paint": 2 })]);
  });

  it("has no field of the one that was paid, also where the two are alike", async () => {
    const paidAlone = [invoice("opening", 6290, { "diya-gl:paint": 1 }), invoice("closing", 6290)];
    expect(await openedWith(paidAlone)).toEqual([invoice("opening", 6290)]);
  });
});

describe("a book made from another", () => {
  const places = (...entries) => entries.map((index) => ["charges", index, "paint"]);
  const from = (source, next, ...entries) => withUnknownFieldsOf({ charges: next }, { charges: source }, places(...entries)).charges;

  it("takes the field of the record that has the same words and days", () => {
    const source = [
      { holder: "A", date: new Date("2026-01-02"), paint: 1 },
      { holder: "B", date: "2026-01-02", paint: 2 },
    ];
    expect(
      from(
        source,
        [
          { holder: "B", date: "2026-01-02" },
          { holder: "A", date: "2026-01-02" },
        ],
        0,
        1,
      ),
    ).toEqual([
      { holder: "B", date: "2026-01-02", paint: 2 },
      { holder: "A", date: "2026-01-02", paint: 1 },
    ]);
  });

  it("takes none for a record with another word, one that is there twice, or one that has its own", () => {
    expect(from([{ holder: "A", terms: "x", paint: 1 }], [{ holder: "A", terms: "y" }], 0)).toEqual([{ holder: "A", terms: "y" }]);
    expect(from([{ holder: "A", paint: 1 }, { holder: "A" }], [{ holder: "A" }], 0)).toEqual([{ holder: "A" }]);
    expect(from([{ holder: "A", paint: 1 }], [{ holder: "A", paint: 2 }], 0)).toEqual([{ holder: "A", paint: 2 }]);
  });
});

async function rolled(source) {
  const rates = parseTOML(readFileSync(resolve(ROOT, "app", "data", "ltd-2026.toml"), "utf8"));
  return rollForward(source.book, source.lines, rates);
}

// Names that an object has of itself, which a book can use for its fields too.
const withNames = (names) => {
  const { book, lines } = smallBook("ltd");
  const fields = Object.fromEntries(names.map((name) => [name, "blue"]));
  return {
    names,
    book: {
      ...book,
      ...fields,
      entityInformation: { ...book.entityInformation, ...fields },
      employees: book.employees.map((employee) => ({ ...employee, startDate: "2024-06-01" })),
    },
    lines: lines.map((line) => ({ ...line, ...fields })),
    count: names.length * (2 + lines.length),
  };
};
const ownIn = (table, names) => names.filter((name) => Object.hasOwn(table, name) && table[name] === "blue");

describe.each([["JSON"], ["a zip"]])("a field with a name that every object has, in %s", (form) => {
  const write = ({ book, lines }) => (form === "JSON" ? writeBookJson(book, lines) : writeDiyaGlZip({ book, lines }));
  it("is kept at the top of the book, in a table and in each line", async () => {
    const { names, count, ...source } = withNames(["constructor", "toString", "valueOf", "hasOwnProperty"]);
    const again = await read(await write(source));
    for (const table of [again.book, again.book.entityInformation, ...again.lines]) expect(ownIn(table, names)).toEqual(names);
    expect(again.unknown).toHaveLength(count);
  });

  it("is kept and named when it is the name of an object's prototype", async () => {
    const { names, count, ...source } = withNames(["__proto__"]);
    const again = await read(await write(source));
    for (const table of [again.book, again.book.entityInformation, ...again.lines]) expect(ownIn(table, names)).toEqual(names);
    expect(again.unknown).toHaveLength(count);
    expect({}.blue).toBeUndefined();
  });
});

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

describe("a value that a book cannot keep", () => {
  const { book, lines } = smallBook("bst");
  const toml = canonicalBookToml(book);
  const jsonl = canonicalLinesJsonl(lines, book);
  const zipWith = (value) =>
    zipOfFiles({ "book.toml": toml.replace("[entityInformation]\n", `[entityInformation]\nlater = ${value}\n`), "lines.jsonl": jsonl });
  const nested = (depth, open, close) => `${open.repeat(depth)}1${close.repeat(depth)}`;
  const jsonWith = (value) => writeBookJson({ ...book, later: "LATER" }, lines).replace('"LATER"', value);
  const DEEP = "holds lists or tables more than 900 deep, which a book cannot keep";

  it.each([
    ["inf", "entityInformation.later is a field that this version does not know, and it holds a number that has no end (inf)"],
    ["-inf", "holds a number that has no end (-inf), which a book cannot keep"],
    ["nan", "holds a value that is no number (nan), which a book cannot keep"],
    [
      "9223372036854775807",
      "entityInformation.later holds a whole number that is too long (9223372036854775807), which a book cannot keep",
    ],
    ["[{ a = -9223372036854775807 }]", "entityInformation.later[0].a holds a whole number that is too long (-9223372036854775807)"],
  ])("%s is refused by what it is", async (value, words) => {
    await expect(read(await zipWith(value))).rejects.toThrow(InvalidDiyaGlBookError);
    await expect(read(await zipWith(value))).rejects.toThrow(words);
  });

  it("is refused in the same words when it is opened from either form, edited or saved", async () => {
    await expect(read(jsonWith(nested(901, "[", "]")))).rejects.toThrow(DEEP);
    await expect(read(jsonWith(nested(5000, '{"a":', "}")))).rejects.toThrow(DEEP);
    await expect(read(await zipWith(nested(901, "[", "]")))).rejects.toThrow(DEEP);
    await expect(read(await zipWith(nested(2000, "[", "]")))).rejects.toThrow(DEEP);
    const later = JSON.parse(nested(901, "[", "]"));
    expect(() => canonicalBookToml({ ...book, later })).toThrow(DEEP);
    const sale = lines.find(({ sourceJournalID }) => sourceJournalID === "sales");
    const put = () => lines.map((line) => (line === sale ? { ...line, later } : line));
    expect(() => recordedEdit(put, book, lines, {}, WHO)).toThrow(DEEP);
  });

  it("is none for a field as deep as a book can hold, which opens from both forms", async () => {
    const source = await read(jsonWith(nested(900, "[", "]")));
    const again = await read(await writeDiyaGlZip(source));
    expect(JSON.stringify(again.book.later)).toBe(nested(900, "[", "]"));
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

describe("an edit that writes a record anew keeps the field that it has", () => {
  const { book, lines } = smallBook("ltd");
  const paint = { "diya-gl:paint": "blue" };
  const charge = { chargeDate: "2025-05-01", valuation: 100, holder: "Example Bank" };
  const member = { memberID: "M1", name: "A. Example", shares: 50, nominalValue: 1 };
  const partner = { partnerID: "A", name: "A. Example", profitShare: 100 };
  const rule = { ruleID: "r1", contains: "EXAMPLE", costKind: "Something else", accountMainID: Object.keys(book.accounts.purchases)[0] };
  const bought = Object.keys(book.accounts.purchases)[0];
  const ofBook = { book, lines };

  it.each([
    ["setProject", "projects", { projectID: "P1", name: "Yard" }, (held) => ({ project: { ...held, name: "New yard" } }), ofBook],
    ["setMembers", "members", member, (held) => ({ members: [{ ...held, shares: 51 }] }), ofBook],
    ["setCharges", "charges", charge, (held) => ({ charges: [{ ...held, valuation: 90 }] }), ofBook],
    ["setDividend", "dividends", { boardMeetingDate: "2026-02-01", amount: 10 }, (held) => ({ ...held, amount: 12 }), ofBook],
    ["setBudget", "budget", { accountMainID: bought, month: "2025-08", amount: 60 }, (held) => ({ ...held, amount: 70 }), ofBook],
    ["setPartners", "partners", partner, (held) => ({ partners: [{ ...held, name: "A. B. Example" }] }), partnership()],
  ])("%s", (edit, table, record, paramsOf, state) => {
    const before = { ...state.book, [table]: [{ ...record, ...paint }] };
    const { book: after } = runEdit(edit, before, state.lines, paramsOf(record), WHO);
    expect(after[table]).toHaveLength(1);
    expect(after[table][0]).toMatchObject(paint);
    expect(after[table][0]).not.toEqual(before[table][0]);
  });

  it("setStatementBalance, for the balance of the same day alone", () => {
    const at = (date, balance, more) => ({ date, balance, ...more });
    const before = { ...book, "diya-gl:statementBalances": { "current-account": [at("2025-04-30", 10, paint)] } };
    const set = (date) => runEdit("setStatementBalance", before, lines, { account: "current-account", date, balance: 11 }, WHO).book;
    expect(set("2025-04-30")["diya-gl:statementBalances"]["current-account"]).toEqual([at("2025-04-30", 11, paint)]);
    expect(set("2025-05-31")["diya-gl:statementBalances"]["current-account"]).toEqual([at("2025-04-30", 10, paint), at("2025-05-31", 11)]);
  });

  it.each([
    [setKeepUntil, "diya-gl:keepUntil", { date: "2040-01-01", reason: "Grant" }, { keepUntil: { date: "2041-01-01", reason: "Grant" } }],
    [setPaymentTerms, "diya-gl:paymentTerms", { salesDays: 30 }, { salesDays: 14 }],
  ])("%o", (edit, table, record, params) => {
    expect(edit({ ...book, [table]: { ...record, ...paint } }, lines, params)[table]).toMatchObject(paint);
  });

  it("setMatchRule", () => {
    const before = { ...book, "diya-gl:matchRules": [{ ...rule, ...paint }] };
    const changed = { ...rule, contains: "EXAMPLE 2" };
    expect(setMatchRule(before, lines, { rule: changed })["diya-gl:matchRules"]).toEqual([{ ...paint, ...changed }]);
  });

  it("goes with a record that the edit leaves out", () => {
    const before = { ...book, members: [{ ...member, ...paint }] };
    const { book: after } = runEdit("setMembers", before, lines, { members: [{ ...member, memberID: "M2" }] }, WHO);
    expect(after.members).toEqual([{ ...member, memberID: "M2" }]);
  });
});

function partnership() {
  const { book, lines } = smallBook("se");
  return { book: { ...book, entityInformation: { ...book.entityInformation, "diya-gl:businessStructure": "partnership" } }, lines };
}

it("leaves the field off a reversal, and on the line that is reversed", () => {
  const { book, lines } = smallBook("ltd");
  const sale = lines.find(({ sourceJournalID }) => sourceJournalID === "sales");
  const documents = [
    { file: "documents/000000000000-a.pdf", sha256: "0".repeat(64), size: 1, mediaType: "application/pdf", name: "a", feedID: "F2" },
  ];
  const fed = lines.map((line) => (line === sale ? { ...line, "bankFeedID": "F1", "diya-gl:documents": documents } : line));
  const { lines: after } = runEdit("reverseEntry", book, fed, { entryNumber: sale.entryNumber, reason: "Entered twice" }, WHO);
  expect(unknownFields(book, after)).toEqual(unknownFields(book, fed));
  expect(unknownFields(book, after)).toHaveLength(2);
  const reversal = after.find((line) => line["diya-gl:reversesEntry"] === sale.entryNumber);
  expect(reversal).not.toHaveProperty("bankFeedID");
  expect(reversal["diya-gl:documents"][0].name).toBe("a");
});

describe("an undo puts back a record that alone had the field", () => {
  const { book, lines } = smallBook("ltd");
  const withProject = { ...book, projects: [{ "projectID": "P1", "name": "Example Yard", "diya-gl:paint": "blue" }] };
  const removed = () => runEdit("removeProject", withProject, lines, { projectID: "P1" }, WHO);

  it("from the history", () => {
    const { book: after, lines: left } = removed();
    expect(after.projects).toBeUndefined();
    expect(runEdit("undoLastChange", after, left, {}, WHO).book.projects).toEqual(withProject.projects);
  });

  it("from the state that a page keeps", () => {
    const back = recordChange({ before: removed(), after: { book: withProject, lines }, op: "restore", ...WHO });
    expect(back.book.projects).toEqual(withProject.projects);
  });

  it("when the record is a line", () => {
    const sale = lines.find(({ sourceJournalID }) => sourceJournalID === "sales");
    const proposed = lines.map((line) => (line === sale ? { ...line, "postingStatus": "proposed", "diya-gl:paint": "blue" } : line));
    const gone = runEdit("removeLine", book, proposed, { entryNumber: sale.entryNumber, reason: "Entered twice" }, WHO);
    expect(gone.lines).toHaveLength(lines.length - 1);
    expect(runEdit("undoLastChange", gone.book, gone.lines, {}, WHO).lines).toEqual(proposed);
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

  it("name ten of the fields, and count the rest", () => {
    const places = Array.from({ length: 736 }, (_, index) => `lines[${index}].diya-gl:paint`);
    expect(placesInWords(places)).toBe(`${places.slice(0, 10).join(", ")} and 726 more`);
    expect(placesInWords(places.slice(0, 10))).toBe(places.slice(0, 10).join(", "));
    const painted = lines.map((line) => ({ ...line, "diya-gl:paint": 1 }));
    writeFileSync(join(dir, "painted.json"), writeBookJson(book, painted));
    const said = spawnSync(process.execPath, [
      resolve(ROOT, "app/bin/export.js"),
      "--file",
      join(dir, "painted.json"),
      "--output-dir",
      join(dir, "painted"),
    ]).stderr.toString();
    expect(said).toMatch(/The book keeps them: (\S+, ){9}\S+ and \d+ more\.\n/);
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
