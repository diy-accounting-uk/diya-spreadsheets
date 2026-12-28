// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// template-trees.test.js — the site serves the current workbook templates, as
// app/templates holds them, at the address that this engine reads, and at an
// address of its own the templates that each engine already published to npm
// reads. A published engine's tree is held by the digest of every file, so a
// changed template needs its old copy kept before it reaches the engine.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "crypto";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, relative, resolve } from "path";
import { fileURLToPath } from "url";
import { DEFAULT_TEMPLATE_SOURCE } from "../lib/diya-gl-view-server.js";
import {
  PUBLISHED_ENGINES,
  templatesPublishedWith,
  writePublishedEngineTemplates,
  writeTemplates,
} from "../../scripts/build-diya-gl-bundle.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TEMPLATES = resolve(ROOT, "app", "templates");
const KEPT_FOLDER = /^templates-(.+)$/;

const filesUnder = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const digests = (dir) => Object.fromEntries(filesUnder(dir).map((name) => [name, sha256(resolve(dir, name))]));
const movedFiles = (publishedWith, tree) =>
  Object.keys({ ...publishedWith, ...tree })
    .filter((name) => tree[name] !== publishedWith[name])
    .sort();

describe("the template trees", () => {
  let out;
  let current;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), "diya-gl-template-trees-"));
    current = resolve(out, "current");
  });
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it("give every product's meta and workbooks at the current address, as app/templates holds them", () => {
    const written = writeTemplates(current);
    expect(written.bst).toEqual(["meta.toml", "bst-excel.xlsx"]);
    expect(written.se).toContain("Fixedassets.xlsx");
    expect(written.ltd).toContain("Dividend Voucher.docx");
    const files = filesUnder(current);
    expect(files).toHaveLength(30);
    for (const name of files) expect(sha256(resolve(current, name)), name).toBe(sha256(resolve(TEMPLATES, name)));
  });

  it("have an address for each published engine that keeps files, and none is the current one", () => {
    const folders = readdirSync(resolve(ROOT, "app")).filter((name) => KEPT_FOLDER.test(name));
    const addresses = PUBLISHED_ENGINES.map(({ address }) => address);
    expect(addresses.toSorted()).toEqual(folders.map((name) => KEPT_FOLDER.exec(name)[1]).sort());
    expect(addresses).not.toContain(DEFAULT_TEMPLATE_SOURCE.split("/").pop());
  });

  describe.each(PUBLISHED_ENGINES)("for the published engine $version, at $address", ({ address }) => {
    const publishedWith = templatesPublishedWith(address);
    const kept = resolve(ROOT, "app", `templates-${address}`);

    it("give every file it was published with, byte for byte", () => {
      const published = resolve(out, `published-${address}`);
      writePublishedEngineTemplates(published, address);
      expect(filesUnder(published)).toHaveLength(30);
      expect(movedFiles(publishedWith, digests(published)), `a changed template needs its old copy in app/templates-${address}`).toEqual(
        [],
      );
    });

    it("keep a copy of each file that has changed, and of no other", () => {
      const workbooks = filesUnder(kept).filter((name) => name !== "published-with.sha256");
      expect(workbooks).toEqual(movedFiles(publishedWith, digests(current)));
    });

    it("name a template that changes with no copy kept", () => {
      const changed = resolve(out, `changed-${address}`);
      writePublishedEngineTemplates(changed, address);
      appendFileSync(resolve(changed, "se", "Bank.xlsx"), "x");
      expect(movedFiles(publishedWith, digests(changed))).toEqual(["se/Bank.xlsx"]);
    });
  });
});
