#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// generate-frc-taxonomy-concepts.mjs — write the names the engine files
// accounts under (concepts, dimensions and members) to
// app/data/frc-taxonomy/<year>.json, one list for each FRC taxonomy suite. The
// names come from the engine's own tables, and each is checked against the
// schema modules of the suite, which are fetched from the FRC site.
//
// Usage:
//   node scripts/generate-frc-taxonomy-concepts.mjs
//
// A suite whose files the FRC site does not serve, or that does not define a
// name the engine files, is named and skipped; its list is not written.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accountClasses, FRS_105_LINES } from "../app/lib/account-classes.js";
import { FRS_102_CONCEPTS, FRS_105_CONCEPTS } from "../app/lib/accounts-facts.js";

// The FRC suites with a list here. Each date is the folder the FRC site
// serves the suite under.
export const SUITE_DATES = ["2014-09-01", "2018-01-01", "2019-01-01", "2021-01-01", "2026-01-01"];

const BASE = "https://xbrl.frc.org.uk";

export function suiteUrls(date) {
  return {
    entryPoint: `${BASE}/FRS-102/${date}/FRS-102-${date}.xsd`,
    modules: {
      bus: `${BASE}/cd/${date}/business/bus-${date}.xsd`,
      core: `${BASE}/fr/${date}/core/frc-core-${date}.xsd`,
      direp: `${BASE}/reports/${date}/direp/direp-${date}.xsd`,
    },
  };
}

const OUTPUT_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), "..", "app", "data", "frc-taxonomy");

async function fetchText(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Fetching ${url} failed with status ${response.status}`);
  return response.text();
}

export function extractElementNames(schemaXml) {
  const names = [];
  const elementPattern = /<(?:[a-zA-Z0-9]+:)?element\b[^>]*\bname="([^"]+)"/g;
  let match;
  while ((match = elementPattern.exec(schemaXml)) !== null) names.push(match[1]);
  return names;
}

export function extractTargetNamespace(schemaXml) {
  const match = schemaXml.match(/targetNamespace="([^"]+)"/);
  if (!match) throw new Error("No targetNamespace found in schema");
  return match[1];
}

/**
 * The concepts, dimensions and members the engine files accounts under, sorted:
 * those of each Company account and those of each line of the filed accounts.
 * @returns {string[]}
 */
export function filedNames() {
  const placed = [
    ...[...accountClasses("ltd").values()].flatMap(({ frs102, frs105 }) => [frs102, frs105]),
    ...[FRS_105_LINES, FRS_105_CONCEPTS, FRS_102_CONCEPTS].flatMap((lines) => Object.values(lines)),
  ];
  const names = placed.flatMap((place) => [place?.concept, place?.dimension, place?.member]);
  return [...new Set(names.filter(Boolean))].sort();
}

/**
 * The list of one suite.
 * @param {string} date - the suite's date
 * @param {Object<string, string>} schemaXmlByModule - the text of each schema module, by the prefixes of suiteUrls
 * @param {string[]} names - the names the list holds
 * @returns {{suite: string, entryPoint: string, namespaces: Object<string, string>, concepts: string[]}}
 */
export function suiteList(date, schemaXmlByModule, names) {
  const defined = new Set(Object.values(schemaXmlByModule).flatMap(extractElementNames));
  const undefinedNames = names.filter((name) => !defined.has(name));
  if (undefinedNames.length > 0) throw new Error(`the suite does not define ${undefinedNames.join(", ")}`);
  const namespaces = Object.fromEntries(Object.entries(schemaXmlByModule).map(([prefix, xml]) => [prefix, extractTargetNamespace(xml)]));
  return { suite: date, entryPoint: suiteUrls(date).entryPoint, namespaces, concepts: names };
}

async function generateSuite(date) {
  const { entryPoint, modules } = suiteUrls(date);
  await fetchText(entryPoint);
  const schemaXmlByModule = {};
  for (const [prefix, url] of Object.entries(modules)) schemaXmlByModule[prefix] = await fetchText(url);
  return suiteList(date, schemaXmlByModule, filedNames());
}

async function main() {
  mkdirSync(OUTPUT_DIRECTORY, { recursive: true });
  const skipped = [];
  for (const date of SUITE_DATES) {
    try {
      const list = await generateSuite(date);
      const path = join(OUTPUT_DIRECTORY, `${date.slice(0, 4)}.json`);
      writeFileSync(path, JSON.stringify(list, null, 2) + "\n");
      console.log(`${date}: ${list.concepts.length} names to ${path}`);
    } catch (error) {
      skipped.push(date);
      console.error(`${date}: skipped (${error.message})`);
    }
  }
  if (skipped.length > 0) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
