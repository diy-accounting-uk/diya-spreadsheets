<!-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0 -->
<!-- Copyright (C) 2006-2026 DIY Accounting Limited -->

# Licensing

Copyright (C) 2006-2026 DIY Accounting Limited.

Source: https://github.com/diy-accounting-uk/diya-spreadsheets

The spreadsheets are free to use, the source is available, and the diya-gl format is an open
specification. This page says which licence covers which file.

## The three layers

| Layer | What it covers | Licence |
| --- | --- | --- |
| The specification | The diya-gl format text and the two JSON Schemas | `CC-BY-4.0` for the text, `Apache-2.0` for the schemas |
| The engine | The diya-gl npm package, its CLI, its MCP server and its image, plus the code they run | `Apache-2.0` |
| The original work and the hosted product | The spreadsheets, the templates, the build scripts, the web pages and the infrastructure | `LicenseRef-PolyForm-Internal-Use-1.0.0`, plus the additional grant in `LICENSE` |

Implement the diya-gl format in anything you like, with attribution. Embed the engine anywhere.
Download the spreadsheets and use them for your own accounts, or for your clients' accounts if you
are an accountant or a bookkeeper. Do not redistribute the spreadsheets, and do not run this site
or a renamed version of it as a service.

### Running on localhost is permitted use

PolyForm Internal Use permits use for your own and your company's internal business operations. Running
the npm package, the Docker image or a local copy of this site on your own machine to keep your own
books, or your clients' books, is exactly that. The licence stops at distribution. Do not pass the
software or the spreadsheets on to other people, and do not host the product for others under any
name.

## Where each layer applies

### Top-level directories

| Path | Layer |
| --- | --- |
| `app/bin/` | split, see below |
| `app/data/` | Apache-2.0 for the tax-year, filing and HMRC mapping data the engine reads at runtime |
| `app/lib/` | split, see below |
| `app/products/` | Apache-2.0 |
| `app/templates/`, `app/templates-<number>/` | PolyForm |
| `app/test/` | PolyForm |
| `behaviour-tests/` | PolyForm |
| `cdk-spreadsheets/` | PolyForm |
| `diya-gl/` | Apache-2.0 |
| `examples/` | PolyForm |
| `infra/` | PolyForm |
| `packages/` | PolyForm |
| `packaging/` | PolyForm |
| `reports/` | PolyForm |
| `scripts/` | PolyForm |
| `web/spreadsheets.diyaccounting.co.uk/public/schema/*.schema.json` | Apache-2.0 |
| `web/spreadsheets.diyaccounting.co.uk/public/schema/diya-gl-docs.md` | CC-BY-4.0 |
| the format page `app/bin/build-diya-gl-spec.js` writes, `target/library/spec.html` | CC-BY-4.0 |
| `web/` (everything else) | PolyForm |
| `.claude/`, `.githooks/`, `.github/`, `.mvn/` | PolyForm; the Maven wrapper is Apache-2.0 third-party code |
| the root files | PolyForm |

### The engine boundary inside `app/`

The engine layer is drawn by the code, not by directory. The diya-gl package has 14 entry points:
`app/bin/export.js`, `app/bin/report.js`, `app/bin/write-workbook.js`, `app/bin/link.js`,
`app/bin/new-book.js`, `app/bin/roll-forward.js`, `app/bin/edit.js`, `app/bin/attach.js`,
`app/bin/history.js`, `app/bin/view.js`, `app/bin/diya-gl-mcp.js`, `app/lib/derivations/index.js`,
`app/lib/diya-gl-sample-book.js` and `app/lib/diya-gl-tutorials.js` (`ENTRY_POINTS` in
`diya-gl/scripts/engine-closure.mjs`). The browser engine, which the package and diya-gl.co.uk ship as
one compiled file, has one more: `app/lib/diya-gl-engine.js` (`BROWSER_ENGINE_ENTRY_POINT` in the same
file). Everything those 15 import, directly or through another module, is Apache-2.0. That closure is
179 of the 212 modules in `app/lib` and its folders, all 32 modules in `app/products` (the four product
facades and the modules under them), the runtime data in `app/data` and the published schemas.

The 33 `app/lib` modules outside the closure are PolyForm:

`atom-feed.js`, `cheese-shop-company.js`, `cheese-shop-driver.js`, `cheese-shop.js`,
`compliance-report.js`, `course-pages.js`, `course-videos.js`, `example-workbooks.js`, `guide.js`,
`help-jobs.js`, `help-page.js`, `knowledge-base.js`, `ladder-pages.js`, `library-site.js`,
`llms-txt.js`, `ltd-admin-cell-names.js`, `manual.js`, `package-builder.js`, `package-help.js`,
`package-plan.js`, `pinned.js`, `product-pages.js`, `references.js`, `report-indicators.js`,
`share-tags.js`, `sitemap-builder.js`, `structured-data-checks.js`, `supported-versions-page.js`, `tax-rate-update.js`,
`watch-address.js`, `workbook-formula-allow-lists.js`, `workbook-integrity.js`, `workbook-recalc.js`.

The 29 `app/bin` build scripts outside the closure are PolyForm:

`build-article-steps.js`, `build-cheese-shop.js`, `build-course-pages.js`, `build-diya-gl-spec.js`,
`build-example-workbooks.js`, `build-feed.js`, `build-knowledge-base.js`, `build-ladder-pages.js`, `build-llms-txt.js`,
`build-ltd-admin-names.js`, `build-manuals.js`, `build-packages.js`, `build-product-pages.js`,
`build-reconciliation-pages.js`, `build-references.js`, `build-sitemaps.js`,
`build-supported-versions-page.js`, `build-workbook-screenshots.js`, `compliance-report.js`, `cross-package-reconciliation.js`,
`extract-scenarios.js`, `generate.js`, `judge-reconciliation.js`, `recalc-set.js`, `reconcile.js`,
`update-tax-rates.js`, `verify-roundtrip.js`, `verify-stability.js`, `write-sweep-set.js`.

The workbook templates under `app/templates/` and each `app/templates-<number>/` stay PolyForm and do not ship in the npm package or
the image. The package fetches the template it needs from
`https://diya-gl.co.uk/assets/5/templates/`, prints the PolyForm terms once,
and caches it. Holding a template that way is the same permitted use as downloading a package from
the site.

### Files that carry no comment

A workbook, a document, a picture, a font, an archive, a data file (`.json`, `.jsonl`, `.csv`, `.sha256`,
`.webmanifest`), a `.txt` file that a site serves and an iXBRL test document carry no SPDX header. Each takes
the layer its directory takes in the table above, unless "Third-party material" below names it. A generated
spreadsheet package states its licence in the `LICENCE.txt` inside the zip and in the workbook's own document
properties.

## Third-party material

- **XBRL Global Ledger Taxonomy Framework 2015**, (c) XBRL International Inc., licensed for
  derivative works with attribution. The diya-gl field names use its semantics in a JSON and TOML
  surface syntax; no taxonomy XSD file is reproduced. The attribution in
  `web/spreadsheets.diyaccounting.co.uk/public/schema/diya-gl-docs.md` and in both schemas'
  descriptions is kept verbatim. Reference:
  http://www.xbrl.org/int/gl/2015-03-25/gl-framework-REC-2015-03-25.html
- **FRC taxonomies**. The names of the concepts, dimensions and members that the engine writes in
  accounts come from the FRC's taxonomies, https://xbrl.frc.org.uk/. Copyright the Financial
  Reporting Council Limited.
- **JSZip**, MIT, taken under the MIT side of its dual MIT or GPLv3 offer, copyright Stuart
  Knightley, David Duponchel, Franz Buchinger and Antonio Afonso. A runtime dependency of
  the diya-gl package and compiled into the DIYA-GL bundle and the single-file runner.
- **pako**, MIT and Zlib, copyright Vitaly Puzrin, Andrei Tuputcyn, Jean-loup Gailly and Mark Adler,
  **lie**, MIT, copyright Calvin Metcalf and Jordan Harband, and **immediate** and **setimmediate**, MIT,
  copyright Barnesandnoble.com, llc, Donavon West, Domenic Denicola and Brian Cavalier. JSZip's browser
  build, which the DIYA-GL bundle takes, holds the four.
- **smol-toml**, BSD-3-Clause, copyright Squirrel Chat et al. Same places as JSZip.
- **@xmldom/xmldom**, MIT, copyright Christopher J. Brody, @jindw and other contributors. Same places as
  JSZip.
- **Atkinson Hyperlegible** and **Arimo** fonts, SIL Open Font License 1.1. Served from
  `web/diya-gl.co.uk/public/fonts/`, where `OFL.txt` and `OFL-Arimo.txt` hold their copyright lines and
  licences, and embedded in the single-file runner.
- **Ajv** and **ajv-formats**, MIT, copyright Evgeny Poberezkin. The validator compiled into the
  DIYA-GL bundle is Ajv-generated code and carries the same licence.
- **Apache Maven Wrapper** (`mvnw`, `mvnw.cmd`, `.mvn/wrapper/maven-wrapper.properties`), Apache
  License 2.0, copyright the Apache Software Foundation.
- **Public sector information**. The rates, thresholds, form layouts and box mappings under
  `app/data/` (including `app/data/filing/`), and the knowledge-base references in
  `web/spreadsheets.diyaccounting.co.uk/public/data/references-core.toml` and
  `web/spreadsheets.diyaccounting.co.uk/public/data/ref-additions/`, come from publications of
  HM Revenue & Customs, Companies House and legislation.gov.uk. Crown copyright, used under the
  [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- **HMRC SA103F mapping**. `app/data/hmrc/sa103f_mapping_v3.csv`, copied from
  https://github.com/hmrc/income-tax-mtd-changelog, copyright HM Revenue & Customs, Apache License
  2.0.
- **Filed accounts**. The iXBRL documents under `app/test/fixtures/ixbrl/` that come from the Companies
  House register and its Accounts Data Product. `app/test/fixtures/ixbrl/SOURCES.md` and
  `app/test/fixtures/ixbrl/register/SOURCES.md` give the source of each.
- **PolicyBee logo**
  (`web/spreadsheets.diyaccounting.co.uk/public/images/policybee-logo.png`), used under
  PolicyBee's affiliate terms. Not licensed onward.
- **Apple Pay mark** (`web/spreadsheets.diyaccounting.co.uk/public/images/apple-pay-mark.svg`),
  Apple's artwork from https://developer.apple.com/apple-pay/marketing/ (`Apple-Pay-Mark.zip`,
  `Apple_Pay_Mark_RGB_041619.svg`), unchanged, used under Apple's Apple Pay Marketing Guidelines
  to show that Apple Pay is accepted. Apple Pay is a trademark of Apple Inc. Not licensed onward.
- **Google Pay mark** (`web/spreadsheets.diyaccounting.co.uk/public/images/google-pay-mark.svg`),
  Google's artwork from https://developers.google.com/pay/api/web/guides/brand-guidelines
  (`Google-Pay-Acceptance.zip`, `google-pay-mark_800.svg`), unchanged, used under the Google Pay
  brand guidelines to show that Google Pay is accepted. Google Pay is a trademark of Google LLC.
  Not licensed onward.

### Runtime dependencies

The root `package.json`:

| Package | Version range | Licence |
| --- | --- | --- |
| @aws-sdk/client-bedrock-runtime | `^3.1200.0` | Apache-2.0 |
| @xmldom/xmldom | `^0.9.12` | MIT |
| ajv | `^8.21.0` | MIT |
| ajv-formats | `^3.0.1` | MIT |
| stripe | `^23.4.0` | MIT |

`diya-gl/package.json`:

| Package | Version range | Licence |
| --- | --- | --- |
| @xmldom/xmldom | `^0.9.12` | MIT |
| ajv | `^8.20.0` | MIT |
| ajv-formats | `^3.0.1` | MIT |
| jszip | `^3.10.1` | MIT (dual MIT or GPL-3.0-or-later; taken under MIT) |
| smol-toml | `^1.9.0` | BSD-3-Clause |

## SPDX identifiers

`Apache-2.0`, `CC-BY-4.0` and `LicenseRef-PolyForm-Internal-Use-1.0.0`. PolyForm Internal Use is not
on the SPDX list, and the additional grant makes the text bespoke, so the `LicenseRef` form points at
`LICENSE` as the text it names. A package manifest in the third layer reads `SEE LICENSE IN LICENSE`.
