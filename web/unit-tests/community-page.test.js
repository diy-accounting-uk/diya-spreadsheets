// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, it, expect } from "vitest";
import { parse as parseTOML } from "smol-toml";

const ISSUES_URL = "https://github.com/diy-accounting-uk/diya-spreadsheets/issues";
const SUPPORT_ADDRESS = "support@diyaccounting.co.uk";
const PUBLIC_DIR = "web/spreadsheets.diyaccounting.co.uk/public";
const read = (path) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("community page", () => {
  const html = read(`${PUBLIC_DIR}/community.html`);

  it("links the issues page and the support address", () => {
    expect(html).toContain(`href="${ISSUES_URL}"`);
    expect(html).toContain(`href="mailto:${SUPPORT_ADDRESS}"`);
  });

  it("says that an issue is public, and that figures go by email", () => {
    const text = html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    expect(text).toContain("Anyone can read an issue. Put no personal or business figures in it");
    expect(text).toContain("Email us instead.");
  });

  it("promises no discussions", () => {
    expect(html).not.toMatch(/discussion/i);
  });
});

describe("package guides", () => {
  it.each(["bst", "ltd", "payslip", "se", "taxi"])(
    "the %s guide and its web page name the issues page and the support address",
    (product) => {
      for (const path of [`app/templates/${product}/${product}-guide.md`, `${PUBLIC_DIR}/guides/${product}.html`]) {
        const text = read(path);
        expect(text).toContain(ISSUES_URL);
        expect(text).toContain(SUPPORT_ADDRESS);
        expect(text).toContain("put no personal or business figures in it");
        expect(text).not.toContain("diya-spreadsheets/discussions");
      }
    },
  );

  it("the templates' shared metadata names the issues page", () => {
    expect(parseTOML(read("app/templates/meta.toml")).publisher.discussion).toBe(ISSUES_URL);
  });
});
