// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// licence-headers.test.js — every comment-capable tracked file carries the
// SPDX identifier for its licensing layer and the company's copyright line.
// The layer follows the same three rules LICENSING.md states: diya-gl/ and
// what the packaged engine and the browser engine import (computed by
// engine-closure.mjs, the same module prepack.mjs uses to build the tarball)
// are Apache-2.0, the diya-gl format docs page is CC-BY-4.0, everything else is PolyForm. The
// package manifests, the notices, the image labels and the site pages are
// checked against the same layers.

import { describe, it, expect } from "vitest";
import { execFileSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { basename, extname, resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { build } from "esbuild";

import { BROWSER_ENGINE_ENTRY_POINT, ENTRY_POINTS, engineClosure, engineLayer } from "../../diya-gl/scripts/engine-closure.mjs";
import { PRODUCT_CONTENT, buildProductPageHtml, productPagePath } from "../lib/product-pages.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..");

const APACHE = "Apache-2.0";
const CC_BY = "CC-BY-4.0";
const POLYFORM = "LicenseRef-PolyForm-Internal-Use-1.0.0";

const COPYRIGHT = "Copyright (C) 2006-2026 DIY Accounting Limited";

const CC_BY_PATH = "web/spreadsheets.diyaccounting.co.uk/public/schema/diya-gl-docs.md";

// Directories a header sweep never enters: build artefacts and vendored
// third-party trees.
const EXCLUDED_PATH_PREFIXES = ["packages/", "node_modules/"];

// Individual files: licence texts themselves, third-party wrapper scripts,
// lock files, files a build script writes its own header into, and the file
// Bing issues to prove ownership of a site, which is served as issued.
const EXCLUDED_FILES = new Set([
  "mvnw",
  "mvnw.cmd",
  ".mvn/wrapper/maven-wrapper.properties",
  "LICENSE",
  "diya-gl/LICENSE",
  "NOTICE",
  "diya-gl/NOTICE",
  "package-lock.json",
  "diya-gl/package-lock.json",
  "web/diya-gl.co.uk/public/BingSiteAuth.xml",
  "web/spreadsheets.diyaccounting.co.uk/public/sitemap.xml",
  "web/spreadsheets.diyaccounting.co.uk/public/catalogue.toml",
  // Apple's and Google's acceptance marks, served as their owners issue them.
  "web/spreadsheets.diyaccounting.co.uk/public/images/apple-pay-mark.svg",
  "web/spreadsheets.diyaccounting.co.uk/public/images/google-pay-mark.svg",
]);

function isExcluded(path) {
  if (EXCLUDED_FILES.has(path)) return true;
  return EXCLUDED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function trackedFiles(root) {
  return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
}

// Kinds of file that hold no comment, or are served or tested as issued.
const COMMENTLESS_EXTENSIONS = new Set(
  ".webp .png .ico .json .jsonl .xlsx .docx .pdf .zip .xhtml .txt .woff2 .sha256 .webmanifest .csv .pub".split(" "),
);
const COMMENTLESS_NAMES = new Set([".prettierrc", "oauth-protected-resource", "inbox-handle"]);

const HASH_COMMENT_NAMES = new Set([
  "Dockerfile",
  ".dockerignore",
  ".editorconfig",
  ".gitignore",
  ".gitleaksignore",
  ".prettierignore",
  "ccode",
  "pre-commit",
  "pre-push",
]);

function lineStyle(token) {
  return { prefix: `${token} `, suffix: "" };
}

function wrapStyle(open, close) {
  return { prefix: `${open} `, suffix: ` ${close}` };
}

// Which comment style a path takes, or null when the format cannot carry a
// header (the sweep leaves those files alone; LICENSING.md's directory map
// or an emitter attaches the licence for them instead).
function styleFor(path) {
  if (HASH_COMMENT_NAMES.has(basename(path))) return { ...lineStyle("#"), skipShebang: true };
  if (basename(path) === "Portfile") return { ...lineStyle("#"), skipModeline: true };
  switch (extname(path)) {
    case ".js":
    case ".mjs":
    case ".cjs":
    case ".java":
      return { ...lineStyle("//"), skipShebang: true };
    case ".sh":
    case ".toml":
    case ".yml":
    case ".yaml":
    case ".properties":
    case ".dockerignore":
      return { ...lineStyle("#"), skipShebang: true };
    case ".css":
      return wrapStyle("/*", "*/");
    case ".html":
      return { ...wrapStyle("<!--", "-->"), skipDoctype: true };
    case ".svg":
    case ".xml":
      return { ...wrapStyle("<!--", "-->"), skipXmlDecl: true };
    case ".md":
      return { ...wrapStyle("<!--", "-->"), skipFrontMatter: true };
    default:
      return null;
  }
}

// The layer a path belongs to: the engine (Apache-2.0, travels with an
// embedded copy), the format spec's prose (CC-BY-4.0), or the original work
// and the hosted product (PolyForm).
function expectedLayer(path, engineFiles) {
  if (path === CC_BY_PATH) return CC_BY;
  if (path.startsWith("diya-gl/")) return APACHE;
  if (path.startsWith("app/data/")) return APACHE;
  if (engineFiles.has(path)) return APACHE;
  return POLYFORM;
}

// The two header lines, skipping whatever preamble the format requires
// before a comment can appear: a shebang, an XML declaration, an HTML
// doctype, or a Markdown front-matter block.
function headerLines(absPath, style) {
  const raw = readFileSync(absPath, "utf8").split(/\r?\n/).slice(0, 12);
  let i = 0;
  if (style.skipShebang && raw[0] && raw[0].startsWith("#!")) i = 1;
  if (style.skipModeline && raw[0] && raw[0].startsWith("# -*-")) i = 1;
  if (style.skipXmlDecl && raw[i] && /^<\?xml\b/i.test(raw[i])) i += 1;
  if (style.skipDoctype && raw[i] && /^<!doctype\b/i.test(raw[i])) i += 1;
  if (style.skipFrontMatter && raw[0] === "---") {
    const close = raw.indexOf("---", 1);
    if (close !== -1) i = close + 1;
    while (raw[i] === "") i += 1;
  }
  return [raw[i], raw[i + 1]];
}

function parseSpdxLine(line, style) {
  if (typeof line !== "string") return null;
  if (!line.startsWith(style.prefix) || !line.endsWith(style.suffix)) return null;
  const inner = style.suffix ? line.slice(style.prefix.length, -style.suffix.length) : line.slice(style.prefix.length);
  const match = inner.match(/^SPDX-License-Identifier:\s*(\S+)$/);
  return match ? match[1] : null;
}

describe("licence headers", () => {
  it("every comment-capable tracked file carries its layer's SPDX identifier and the copyright line", () => {
    const engineFiles = new Set(engineLayer(ROOT));
    const offenders = [];

    for (const path of trackedFiles(ROOT)) {
      if (isExcluded(path)) continue;
      const style = styleFor(path);
      if (!style) continue;

      const expectedId = expectedLayer(path, engineFiles);
      const [spdxLine, copyrightLine] = headerLines(resolve(ROOT, path), style);
      const foundId = parseSpdxLine(spdxLine, style);
      const expectedCopyrightLine = `${style.prefix}${COPYRIGHT}${style.suffix}`;

      if (!foundId) {
        offenders.push(`${path}: missing SPDX-License-Identifier header`);
      } else if (foundId !== expectedId) {
        offenders.push(`${path}: header says ${foundId}, its layer expects ${expectedId}`);
      }
      if (copyrightLine !== expectedCopyrightLine) {
        offenders.push(
          `${path}: copyright line is ${JSON.stringify(copyrightLine ?? null)}, expected ${JSON.stringify(expectedCopyrightLine)}`,
        );
      }
    }

    expect(offenders).toEqual([]);
  });

  it("every tracked file is of a kind this sweep knows how to read", () => {
    const unknown = trackedFiles(ROOT).filter(
      (path) =>
        !isExcluded(path) && !styleFor(path) && !COMMENTLESS_EXTENSIONS.has(extname(path)) && !COMMENTLESS_NAMES.has(basename(path)),
    );
    expect(unknown).toEqual([]);
  });

  describe("LICENSING.md's engine boundary", () => {
    const document = readFileSync(resolve(ROOT, "LICENSING.md"), "utf8");
    const boundary = document.slice(document.indexOf("### The engine boundary"), document.indexOf("### Files that carry no comment"));
    const modules = (dir) => trackedFiles(ROOT).filter((path) => path.startsWith(`${dir}/`) && path.endsWith(".js"));
    const layerOf = (path) => parseSpdxLine(headerLines(resolve(ROOT, path), styleFor(path))[0], styleFor(path));
    const oneLine = boundary.replace(/\s+/g, " ");

    it.each([
      ["app/lib", /The (\d+) `app\/lib` modules outside the closure are PolyForm: (.*?)\. The/],
      ["app/bin", /The (\d+) `app\/bin` build scripts outside the closure are PolyForm: (.*?)\. The/],
    ])("counts and lists the PolyForm modules of %s as their headers say", (dir, pattern) => {
      const [, count, list] = pattern.exec(oneLine);
      const listed = [...list.matchAll(/`([^`]+)`/g)].map((match) => `${dir}/${match[1]}`);
      expect(listed).toEqual(modules(dir).filter((path) => layerOf(path) === POLYFORM));
      expect(Number(count)).toBe(listed.length);
    });

    it("counts the Apache-2.0 modules as their headers say", () => {
      const [, apache, all] = /That closure is (\d+) of the (\d+) modules in `app\/lib`/.exec(oneLine);
      expect(Number(all)).toBe(modules("app/lib").length);
      expect(Number(apache)).toBe(modules("app/lib").filter((path) => layerOf(path) === APACHE).length);
      const [, products] = /all (\d+) modules in `app\/products`/.exec(oneLine);
      expect(modules("app/products").filter((path) => layerOf(path) === APACHE)).toHaveLength(Number(products));
      expect(modules("app/products")).toHaveLength(Number(products));
    });

    it("names the package's entry points", () => {
      const [, count, list] = /The diya-gl package has (\d+) entry points: (.*?) \(`ENTRY_POINTS`/.exec(oneLine);
      expect([...list.matchAll(/`([^`]+)`/g)].map((match) => match[1])).toEqual(ENTRY_POINTS);
      expect(Number(count)).toBe(ENTRY_POINTS.length);
    });

    it("names the browser engine's entry point", () => {
      const [, entryPoint, total] =
        /has one more: `([^`]+)` \(`BROWSER_ENGINE_ENTRY_POINT` in the same file\)\. Everything those (\d+) import/.exec(oneLine);
      expect(entryPoint).toBe(BROWSER_ENGINE_ENTRY_POINT);
      expect(Number(total)).toBe(ENTRY_POINTS.length + 1);
    });
  });

  it("the browser engine adds these modules to the engine layer, and the package's file set leaves them out", () => {
    const packaged = new Set(engineClosure(ROOT));
    expect(engineLayer(ROOT).filter((path) => !packaged.has(path))).toEqual([
      "app/lib/check-units.js",
      "app/lib/diya-gl-engine.js",
      "app/lib/figure-lines.js",
      "app/lib/headlines.js",
      "app/lib/submit-step.js",
    ]);
  });

  it("every module compiled into the browser engine is in the engine layer", async () => {
    const engineFiles = new Set(engineLayer(ROOT));
    const compiled = (await browserEngineInputs()).filter((path) => !path.includes("node_modules/"));
    expect(compiled).toContain(BROWSER_ENGINE_ENTRY_POINT);
    expect(compiled.filter((path) => !engineFiles.has(path))).toEqual([]);
  });

  it("the bundle script compiles the browser engine from the entry point the layer is drawn from", () => {
    const source = readFileSync(resolve(ROOT, "scripts", "build-diya-gl-bundle.mjs"), "utf8");
    const entryPoints = [...source.matchAll(/entryPoints: \[resolve\(ROOT, ([^)]*)\)\]/g)].map(([, segments]) =>
      JSON.parse(`[${segments}]`).join("/"),
    );
    expect(entryPoints).toEqual([BROWSER_ENGINE_ENTRY_POINT]);
  });

  it("prepack.mjs ships exactly the closure engine-closure.mjs computes, not a separately maintained list", () => {
    const source = readFileSync(resolve(ROOT, "diya-gl", "scripts", "prepack.mjs"), "utf8");
    expect(source).toContain('from "./engine-closure.mjs"');
    expect(source).toMatch(/\bengineClosure\(/);
  });
});

// The files esbuild compiles the browser engine from, relative to the root.
async function browserEngineInputs() {
  const { metafile } = await build({
    entryPoints: [resolve(ROOT, BROWSER_ENGINE_ENTRY_POINT)],
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    metafile: true,
    platform: "browser",
    format: "esm",
    logLevel: "silent",
    external: ["fs", "path", "url", "os", "crypto", "child_process", "module", "node:*"],
  });
  return Object.keys(metafile.inputs);
}

const read = (path) => readFileSync(resolve(ROOT, path), "utf8");
const readJson = (path) => JSON.parse(read(path));

describe("package metadata", () => {
  it.each([
    ["package.json", "SEE LICENSE IN LICENSE"],
    ["diya-gl/package.json", APACHE],
  ])("%s and its lock file state the licence of their layer", (path, licence) => {
    expect(readJson(path).license).toBe(licence);
    expect(readJson(path.replace("package.json", "package-lock.json")).packages[""].license).toBe(licence);
  });

  it("pom.xml states the top-level licence", () => {
    const [, licences] = /<licenses>([\s\S]*?)<\/licenses>/.exec(read("pom.xml")) ?? [];
    expect(licences).toContain("<name>PolyForm Internal Use License 1.0.0 with an additional grant</name>");
    expect(licences).toContain("/blob/main/LICENSE</url>");
    expect(licences.match(/<license>/g)).toHaveLength(1);
  });

  it("the image label and the MacPorts port state the engine's licence", () => {
    expect(read("diya-gl/Dockerfile")).toContain(`org.opencontainers.image.licenses="${APACHE}"`);
    expect(read("packaging/macports/devel/diya-gl/Portfile")).toMatch(/^license +Apache-2$/m);
  });
});

describe("third-party notices", () => {
  const NOTICES = ["NOTICE", "diya-gl/NOTICE", "LICENSING.md"];
  // A dual offer is listed under the side the company takes.
  const TAKEN_LICENCE = { "(MIT OR GPL-3.0-or-later)": "MIT" };

  // [name, range, licence] for each row that follows a heading naming the manifest.
  function listedDependencies(text, heading) {
    const start = text.indexOf(heading);
    expect(start, heading).toBeGreaterThan(-1);
    const rows = [];
    for (const line of text.slice(start + heading.length).split("\n")) {
      const row = /^(?:\| | {2})(\S+)(?: \| | +)`?(\^?\d[^`\s]*)`?(?: \| | +)([\w.-]+)/.exec(line);
      if (row) rows.push(row.slice(1));
      else if (rows.length) break;
    }
    return rows;
  }

  function manifestDependencies(path) {
    return Object.entries(readJson(path).dependencies)
      .map(([name, range]) => {
        const { license } = readJson(`node_modules/${name}/package.json`);
        return [name, range, TAKEN_LICENCE[license] ?? license];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1));
  }

  it.each([
    ["NOTICE", "package.json", "From this repository's package.json"],
    ["NOTICE", "diya-gl/package.json", "From diya-gl/package.json"],
    ["diya-gl/NOTICE", "diya-gl/package.json", "From this package's package.json"],
    ["LICENSING.md", "package.json", "`package.json`"],
    ["LICENSING.md", "diya-gl/package.json", "`diya-gl/package.json`"],
  ])("%s lists the runtime dependencies of %s", (notice, manifest, heading) => {
    expect(listedDependencies(read(notice), heading)).toEqual(manifestDependencies(manifest));
  });

  it("every notice names each package compiled into the browser engine", async () => {
    const packages = new Set();
    for (const input of await browserEngineInputs()) {
      // In a worktree node_modules is a link, so the path starts above the root.
      const found = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(input);
      if (found) packages.add(found[1]);
    }
    // JSZip's browser build is one file that already holds its dependencies.
    const addDependencies = (name) => {
      const { dependencies = {}, browser = {} } = readJson(`node_modules/${name}/package.json`);
      for (const dependency of Object.keys(dependencies).filter((each) => !Object.hasOwn(browser, each))) {
        packages.add(dependency);
        addDependencies(dependency);
      }
    };
    addDependencies("jszip");
    expect(packages).toContain("@xmldom/xmldom");
    expect(packages).toContain("pako");

    // The validators are compiled ahead, so only Ajv's own output ships.
    const compiledAhead = new Set(["fast-deep-equal", "fast-uri", "json-schema-traverse", "require-from-string"]);
    const missing = NOTICES.flatMap((notice) => {
      const words = new Set(
        read(notice)
          .toLowerCase()
          .match(/@?[\w-]+(?:\/[\w-]+)?/g),
      );
      return [...packages].filter((name) => !compiledAhead.has(name) && !words.has(name)).map((name) => `${notice}: ${name}`);
    });
    expect(missing).toEqual([]);
  });

  const THIRD_PARTY_FILES = [
    "mvnw",
    "web/diya-gl.co.uk/public/fonts/",
    "app/data/hmrc/sa103f_mapping_v3.csv",
    "app/test/fixtures/ixbrl/",
    "web/spreadsheets.diyaccounting.co.uk/public/images/policybee-logo.png",
    "web/spreadsheets.diyaccounting.co.uk/public/images/apple-pay-mark.svg",
    "web/spreadsheets.diyaccounting.co.uk/public/images/google-pay-mark.svg",
  ];

  it.each(["NOTICE", "LICENSING.md"])("%s names each third-party file this repository ships", (notice) => {
    const text = read(notice);
    expect(THIRD_PARTY_FILES.filter((path) => !text.includes(path))).toEqual([]);
  });

  it("every font is in the folder the notices name", () => {
    const fonts = trackedFiles(ROOT).filter((path) => /\.(woff2?|ttf|otf)$/.test(path));
    expect(fonts.filter((path) => !path.startsWith("web/diya-gl.co.uk/public/fonts/"))).toEqual([]);
    expect(fonts.length).toBeGreaterThan(0);
  });

  it.each(["NOTICE", "LICENSING.md"])("every path %s names is still here", (notice) => {
    const paths = read(notice).match(/(?<![\w./-])(?:app|web|examples|scripts|diya-gl)\/[\w./-]*\w/g);
    expect(paths.length).toBeGreaterThan(0);
    expect([...new Set(paths)].filter((path) => !existsSync(resolve(ROOT, path)))).toEqual([]);
  });
});

describe("the licence lines of the site pages", () => {
  const committedPages = trackedFiles(ROOT)
    .filter((path) => path.startsWith("web/") && path.endsWith(".html"))
    .map((path) => [path, read(path)]);
  // The product pages are built and not committed, so their builder stands in for them.
  const productPages = Object.keys(PRODUCT_CONTENT).map((id) => {
    const product = { id, name: id, description: "unused" };
    return [productPagePath(product), buildProductPageHtml(product)];
  });
  const pages = [...committedPages, ...productPages];

  it("every product page carries the company copyright line", () => {
    expect(productPages.length).toBeGreaterThan(0);
    expect(productPages.filter(([, html]) => !html.includes("&copy; 2006-2026 DIY Accounting Limited")).map(([path]) => path)).toEqual([]);
  });

  it("every company copyright line runs over the same years as the licence's", () => {
    const offenders = pages.flatMap(([path, html]) =>
      [...html.matchAll(/(?:&copy;|©|\(C\)) ?([\d-]+) DIY Accounting/g)]
        .filter(([, years]) => years !== "2006-2026")
        .map(([line]) => `${path}: ${line}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every link to the licence names the PolyForm Internal Use License", () => {
    const names = pages.flatMap(([, html]) =>
      [...html.matchAll(/<a\s[^>]*blob\/main\/LICENSE"[^>]*>([^<]*)<\/a/g)].map(([, name]) => name.trim()),
    );
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !/^PolyForm Internal Use License( 1\.0\.0)?$/.test(name))).toEqual([]);
  });
});
