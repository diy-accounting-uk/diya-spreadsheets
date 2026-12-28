// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LISTS, withVersions } from "../../scripts/write-dependency-notices.mjs";

const HEADING = "From the manifest";
const COLUMNS = `Before\n${HEADING}:\n\n  a-package  ^3.1197.0   Apache-2.0\n  b          ^0.9.12     MIT\n\n  c          ^1.0.0      MIT\n`;
const TABLE = `${HEADING}\n\n| Package | Version | Licence |\n| --- | --- | --- |\n| a-package | \`^3.1197.0\` | Apache-2.0 |\n| b | \`^0.9.12\` | MIT |\n`;

describe("the versions in the third-party notices", () => {
  it("a new version goes into its row, and the columns stay in line", () => {
    const text = withVersions(COLUMNS, HEADING, { "a-package": "^3.1198.0", "b": "^0.10.0" });
    expect(text).toBe(COLUMNS.replace("^3.1197.0   ", "^3.1198.0   ").replace("^0.9.12     ", "^0.10.0     "));
    expect(withVersions(COLUMNS, HEADING, { "a-package": "^4.0.0", "b": "^0.9.12" })).toContain("  a-package  ^4.0.0      Apache-2.0\n");
  });

  it("a row of a table changes in its version alone", () => {
    const text = withVersions(TABLE, HEADING, { "a-package": "^4.0.0", "b": "^0.9.12" });
    expect(text).toBe(TABLE.replace("^3.1197.0", "^4.0.0"));
  });

  it("a package that the notice or the manifest lacks stops it", () => {
    expect(() => withVersions(TABLE, HEADING, { "a-package": "^4.0.0", "b": "^0.9.12", "new-one": "^1.0.0" })).toThrow(
      /does not list new-one/,
    );
    expect(() => withVersions(TABLE, HEADING, { b: "^0.9.12" })).toThrow(/lists a-package, which the manifest does not have/);
  });

  it.each(LISTS)("%s holds the versions of %s already", (notice, manifest, heading) => {
    const text = readFileSync(notice, "utf8");
    expect(withVersions(text, heading, JSON.parse(readFileSync(manifest, "utf8")).dependencies)).toBe(text);
  });
});
