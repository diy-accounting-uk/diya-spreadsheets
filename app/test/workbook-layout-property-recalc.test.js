// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// workbook-layout-property-recalc.test.js — a package that LibreOffice opened
// and saved still states its layout in each workbook.
//
// Requires: LibreOffice installed (https://www.libreoffice.org/download/)

import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import { loadDiyaGlData } from "../lib/diya-gl-loader.js";
import { saveWorkbookFiles } from "../lib/product-workbook.js";
import { hasLibreOffice } from "../lib/spreadsheet-runner.js";
import { LAYOUT_PROPERTY, layoutWritten } from "../lib/workbook-layouts.js";
import { customPropertyOf } from "../lib/workbook-custom-properties.js";
import { recalculateSet } from "../lib/workbook-recalc.js";

const describeCalc = hasLibreOffice() ? describe : describe.skip;

describeCalc("a package that LibreOffice saved", () => {
  it.each([
    ["taxi", "basic-taxi-driver/taxi"],
    ["se", "precision-code-ltd/advanced"],
  ])(
    "still states its layout in each workbook: %s",
    async (product, example) => {
      const { book, lines } = loadDiyaGlData(resolve(process.cwd(), "examples", example));
      const { files } = await saveWorkbookFiles(book, lines);
      const directory = mkdtempSync(join(tmpdir(), "layout-property-recalc-"));
      try {
        const saved = await recalculateSet(Object.fromEntries(files.map(({ name, bytes }) => [name, bytes])), directory);
        expect(Object.keys(saved)).toHaveLength(files.length);
        for (const [name, bytes] of Object.entries(saved)) {
          expect(await customPropertyOf(await JSZip.loadAsync(bytes), LAYOUT_PROPERTY), name).toBe(layoutWritten(product).id);
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    300000,
  );
});
