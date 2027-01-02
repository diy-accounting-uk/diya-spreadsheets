// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// diya-gl-canonical.test.js — canonicalBookToml() and canonicalLinesJsonl()
// exist so two independently built books that agree on the facts produce
// byte-identical text. Each test picks one way two equal-but-differently-
// shaped inputs could diverge (order, number formatting, field order) and
// proves the canonical form erases it.

import { describe, it, expect } from "vitest";
import { parse as parseTOML } from "smol-toml";
import { globSync, readFileSync } from "fs";
import { resolve, dirname, join } from "path";
import { fileURLToPath } from "url";
import { canonicalBookToml, canonicalLinesJsonl } from "../lib/diya-gl-canonical.js";
import { validateBook, validateLines } from "../lib/diya-gl-schema.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");
const FULL_DIR = join(ROOT, "examples", "precision-code-ltd", "full");
const MASTER_DIR = join(ROOT, "examples", "precision-code-ltd");

function readBook(dir) {
  return parseTOML(readFileSync(join(dir, "book.toml"), "utf8"));
}

function readLines(dir) {
  return readFileSync(join(dir, "lines.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

describe("canonicalLinesJsonl", () => {
  const lines = readLines(FULL_DIR);

  it("is invariant to the input order", () => {
    const forward = canonicalLinesJsonl(lines);
    const reversed = canonicalLinesJsonl([...lines].reverse());
    expect(reversed).toEqual(forward);
  });

  it("is invariant to field order within a line", () => {
    const reordered = lines.map((line) => Object.fromEntries(Object.entries(line).reverse()));
    expect(canonicalLinesJsonl(reordered)).toEqual(canonicalLinesJsonl(lines));
  });

  it("writes money to exactly two decimal places, whole pounds included", () => {
    const wholePounds = lines.find((l) => Number.isInteger(l.amount) && l.amount > 0);
    expect(wholePounds).toBeDefined();
    const text = canonicalLinesJsonl([wholePounds]);
    expect(text).toContain(`"amount":${wholePounds.amount.toFixed(2)}`);
    expect(text).not.toContain(`"amount":${wholePounds.amount},`);
  });

  it("orders every field the schema declares, not the line's own key order", () => {
    const line = lines.find((l) => l["diya-gl:bankCode"] && l.debitCreditCode);
    const shuffled = { debitCreditCode: line.debitCreditCode, postingDate: line.postingDate, ...line };
    const text = canonicalLinesJsonl([shuffled]);
    // postingDate is declared before debitCreditCode in the schema, so it
    // has to come first in the canonical text regardless of shuffled's
    // own key order.
    expect(text.indexOf('"postingDate"')).toBeLessThan(text.indexOf('"debitCreditCode"'));
  });

  it("sorts by postingDate, then the rest of the tuple, not by input order", () => {
    const [a, b] = lines.filter((l) => l.postingDate === lines[0].postingDate).slice(0, 2);
    if (a && b) {
      const forward = canonicalLinesJsonl([a, b]);
      const backward = canonicalLinesJsonl([b, a]);
      expect(backward).toEqual(forward);
    }
  });

  it("produces text that still parses as a schema-valid line", () => {
    const book = readBook(FULL_DIR);
    const text = canonicalLinesJsonl(lines);
    const reparsed = text
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    expect(validateLines(reparsed, book).valid).toBe(true);
  });
});

describe("canonicalBookToml", () => {
  const book = readBook(MASTER_DIR);

  it("is invariant to a document's own table order", () => {
    // smol-toml gives back one object regardless of the source file's table
    // order, so this proves the *writer's* order comes from the schema by
    // building the same book from two differently-ordered TOML documents.
    const reordered = { ...book };
    delete reordered.documentInfo;
    reordered.documentInfo = book.documentInfo;
    expect(canonicalBookToml(reordered)).toEqual(canonicalBookToml(book));
  });

  it("quotes a diya-gl: key, which is not a bare TOML key", () => {
    const text = canonicalBookToml(book);
    expect(text).toContain('"diya-gl:vatRegistered" = true');
    expect(text).not.toContain("diya-gl:vatRegistered = true");
  });

  it("sorts members by memberID, not by their order in the source", () => {
    const fullBook = readBook(FULL_DIR);
    const reversedMembers = { ...fullBook, members: [...fullBook.members].reverse() };
    expect(canonicalBookToml(reversedMembers)).toEqual(canonicalBookToml(fullBook));
  });

  it("writes a rate at four decimal places and money at two", () => {
    const text = canonicalBookToml(book);
    expect(text).toContain("class4MainRate = 0.0600");
    expect(text).toContain("amount = 15000.00");
  });

  it("produces text that still parses as a schema-valid book", () => {
    const text = canonicalBookToml(book);
    const reparsed = parseTOML(text);
    expect(validateBook(reparsed).valid).toBe(true);
  });

  it("writes an employee's address lines as an inline array that reads back unchanged", () => {
    const fullBook = readBook(FULL_DIR);
    const address = { lines: ["4 Abbeydale Road", "Sheffield"], postcode: "S7 1FB" };
    const withAddress = {
      ...fullBook,
      documentInfo: { ...fullBook.documentInfo, "diya-gl:formatVersion": "diya-gl/5" },
      employees: fullBook.employees.map((employee, index) => (index === 0 ? { ...employee, address } : employee)),
    };
    const text = canonicalBookToml(withAddress);
    expect(text).toContain('lines = ["4 Abbeydale Road", "Sheffield"]');
    const reparsed = parseTOML(text);
    const employeeID = withAddress.employees[0].employeeID;
    expect(reparsed.employees.find((employee) => employee.employeeID === employeeID).address).toEqual(address);
    expect(validateBook(reparsed).valid).toBe(true);
  });
});

describe("an empty list that a book states", () => {
  const book = readBook(FULL_DIR);
  const written = (changed) => {
    const text = canonicalBookToml({ ...book, ...changed });
    expect(canonicalBookToml(parseTOML(text))).toBe(text);
    return { text, book: parseTOML(text) };
  };

  it("is kept for a table of the book, before the first table", () => {
    const { text, book: again } = written({ employees: [], dividends: [] });
    expect(again.employees).toEqual([]);
    expect(again.dividends).toEqual([]);
    expect(text.indexOf("employees = []")).toBeLessThan(text.indexOf("[documentInfo]"));
    expect(validateBook(again).errors).toEqual([]);
  });

  it("is kept inside a table, beside its other fields and alone", () => {
    const tax = { capitalAllowances: { structuresBuildingsAllowanceClaim: [] } };
    expect(written({ tax }).book.tax).toEqual(tax);
    const beside = { capitalAllowances: { annualInvestmentAllowanceLimit: 1000000, structuresBuildingsAllowanceClaim: [] } };
    expect(written({ tax: beside }).book.tax).toEqual(beside);
  });

  it("is kept for an account with no statement balance, beside one that has some", () => {
    const balances = { "current-account": [], "savings-account": [{ date: "2025-04-30", balance: 100 }] };
    const { book: again } = written({ "diya-gl:statementBalances": balances });
    expect(again["diya-gl:statementBalances"]["current-account"]).toEqual([]);
    expect(again["diya-gl:statementBalances"]["savings-account"]).toHaveLength(1);
  });

  it("is in no book that does not state one", () => {
    expect(canonicalBookToml(book)).not.toMatch(/= \[\]$/m);
  });
});

// Books that a person wrote, in their own order and with their own quotes.
const WRITTEN_BY_HAND = [
  "autumn-start-cabs",
  "basic-taxi-driver",
  "brickwork-pro",
  "brickwork-pro-accruals/ltd",
  "brickwork-pro-payroll/ltd",
  "kestrel-executive-cars",
  "precision-code-ltd",
  "sp-sixty-driving",
];

it("writes each example book as the same text, to the byte", () => {
  const files = globSync("examples/**/book.toml", { cwd: ROOT });
  expect(files.length).toBeGreaterThan(20);
  const changed = files.filter((file) => {
    const text = readFileSync(join(ROOT, file), "utf8");
    return canonicalBookToml(parseTOML(text)) !== text.replace(/^(#.*\n|\n)*/, "");
  });
  expect(changed.sort()).toEqual(WRITTEN_BY_HAND.map((name) => `examples/${name}/book.toml`).sort());
});
