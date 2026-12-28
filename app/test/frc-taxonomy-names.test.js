// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// frc-taxonomy-names.test.js — each list in app/data/frc-taxonomy holds the
// names the engine files accounts under and nothing more, and the generator
// refuses a name that a suite does not define.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { accountsFacts } from "../lib/accounts-facts.js";
import { calculatedResultsFor } from "../bin/export.js";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { loadTaxDataForBook } from "../lib/product-workbook.js";
import { frcSuiteConcepts } from "../lib/frc-suite-concepts-node.js";
import { extractElementNames, filedNames, suiteList, suiteUrls, SUITE_DATES } from "../../scripts/generate-frc-taxonomy-concepts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LISTS = resolve(ROOT, "app", "data", "frc-taxonomy");
const CORRECTION = "run node scripts/generate-frc-taxonomy-concepts.mjs";

const schema = (module, names) =>
  `<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="http://example.test/${module}">` +
  names.map((name) => `<xsd:element name="${name}" id="${module}_${name}"/>`).join("") +
  "</xsd:schema>";

describe("app/data/frc-taxonomy", () => {
  it("has one list for each suite", () => {
    expect(readdirSync(LISTS).sort()).toEqual(SUITE_DATES.map((date) => `${date.slice(0, 4)}.json`));
  });

  it.each(SUITE_DATES)("holds the names the engine files accounts under, for the %s suite", (date) => {
    const list = JSON.parse(readFileSync(resolve(LISTS, `${date.slice(0, 4)}.json`), "utf8"));
    expect(list.suite).toBe(date);
    expect(list.entryPoint).toBe(suiteUrls(date).entryPoint);
    expect(list.concepts, CORRECTION).toEqual(filedNames());
    expect(frcSuiteConcepts(date)).toEqual(new Set(filedNames()));
  });

  it.each(["full", "ltd-vat"])("holds every name of the accounts of a Company book, %s", async (folder) => {
    const source = { "full": ["precision-code-ltd", "full"], "ltd-vat": ["brickwork-pro", "ltd-vat"] }[folder];
    const { book, lines } = loadDiyaGlData(resolve(ROOT, "examples", ...source));
    const { frs102, frs105 } = accountsFacts(calculatedResultsFor(book, lines, await loadTaxDataForBook(book)));
    const facts = [...Object.values(frs102), ...Object.values(frs105)];
    expect(facts.length).toBeGreaterThan(20);
    for (const { concept, dimension, member } of facts) {
      expect(concept).toBeDefined();
      for (const name of [concept, dimension, member]) if (name) expect(filedNames(), CORRECTION).toContain(name);
    }
  });
});

describe("the generator", () => {
  const modules = { bus: schema("bus", ["Unused"]), core: schema("core", ["Alpha", "Beta", "Gamma"]) };

  it("writes the names it is given and leaves out the rest of the suite", () => {
    expect(suiteList("2026-01-01", modules, ["Alpha", "Gamma"])).toEqual({
      suite: "2026-01-01",
      entryPoint: "https://xbrl.frc.org.uk/FRS-102/2026-01-01/FRS-102-2026-01-01.xsd",
      namespaces: { bus: "http://example.test/bus", core: "http://example.test/core" },
      concepts: ["Alpha", "Gamma"],
    });
  });

  it("refuses the names the suite does not define, by name", () => {
    expect(() => suiteList("2026-01-01", modules, ["Alpha", "Delta", "Epsilon"])).toThrow(/the suite does not define Delta, Epsilon/);
  });

  it("reads each element name of a schema", () => {
    expect(extractElementNames(modules.core)).toEqual(["Alpha", "Beta", "Gamma"]);
  });
});
