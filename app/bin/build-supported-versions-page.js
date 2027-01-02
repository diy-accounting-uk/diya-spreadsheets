#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// build-supported-versions-page.js — Build the page that says which packages and books DIYA-GL opens.
//
// Usage:
//   node app/bin/build-supported-versions-page.js
//   node app/bin/build-supported-versions-page.js --check
//
// --check writes nothing: it exits 1 when the published page is not the one that the list gives.
//
// Reads:  app/data/supported-versions.json
// Writes: web/spreadsheets.diyaccounting.co.uk/public/guides/what-diya-gl-opens.html

import { readFileSync, writeFileSync } from "fs";
import { dirname, relative, resolve } from "path";
import { fileURLToPath } from "url";
import { OPENS_PAGE } from "../lib/help-page.js";
import { supportedVersionsPage } from "../lib/supported-versions-page.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PAGE = resolve(ROOT, "web", "spreadsheets.diyaccounting.co.uk", "public", "guides", OPENS_PAGE);

const html = supportedVersionsPage();
if (process.argv.includes("--check")) {
  if (readFileSync(PAGE, "utf8") !== html) {
    console.error(
      `${relative(ROOT, PAGE)} is not the page that app/data/supported-versions.json gives. Run: npm run build:supported-versions-page`,
    );
    process.exitCode = 1;
  }
} else {
  writeFileSync(PAGE, html, "utf8");
  console.log(`Supported versions page: ${PAGE}`);
}
