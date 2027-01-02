// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/download-page-texts.test.js
//
// The rules that let another site list and translate the texts of the four scripts it shares with
// the download page.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createContext, runInContext } from "node:vm";

// company-register.js also has the sentences of the builder's codes, which the download page lists.
const PREFIXES = {
  "company-register.js": ["spreadsheets.register.", "spreadsheets.generate."],
  "company-lookup.js": ["spreadsheets.lookup."],
  "linked-package-note.js": ["spreadsheets.linked-note."],
  "generate-package.js": ["spreadsheets.generate."],
};
const scripts = Object.entries(PREFIXES).map(([file, prefixes]) => {
  const source = readFileSync(resolve(process.cwd(), "web/spreadsheets.diyaccounting.co.uk/public/lib", file), "utf8");
  const calls = [...source.matchAll(/(?<!function )textForReader\(\s*/g)].map((match) => source.slice(match.index + match[0].length));
  const texts = calls.map((rest) => rest.match(/^"([^"\\]+)",\s*"([^"\\]+)"\s*[,)]/));
  return { file, prefixes, source, texts };
});

describe("the texts of the four scripts", () => {
  it.each(scripts)("$file gives each text a literal id with a prefix of its own and a literal English text", ({ prefixes, texts }) => {
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text).not.toBeNull();
      expect(prefixes.some((prefix) => text[1].startsWith(prefix))).toBe(true);
      expect(text[2].replace(/\{[A-Za-z]+\}/g, "")).not.toMatch(/[{}]/);
    }
  });

  it("uses each id once", () => {
    const ids = scripts.flatMap(({ texts }) => texts.map((text) => text[1]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(scripts)("$file works out its texts alone and leaves the page's siteText in place", ({ source }) => {
    const siteText = () => "translated";
    const context = createContext({ siteText });
    runInContext(source, context);
    expect(context.siteText).toBe(siteText);
    expect(runInContext('textForReader("id", "English")', context)).toBe("translated");
    delete context.siteText;
    expect(runInContext('textForReader("id", "{name} in English", { name: "A" })', context)).toBe("A in English");
  });

  it("declares textForReader with the same body in every script", () => {
    const bodies = scripts.map(({ source }) => source.match(/^function textForReader[\s\S]*?^\}/m)[0]);
    expect(new Set(bodies).size).toBe(1);
  });
});
