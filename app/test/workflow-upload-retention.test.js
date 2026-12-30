// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited
//
// An uploaded artifact with no retention-days is stored for the repository's
// default time, so each upload in a workflow says how many days it is kept.

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { load } from "js-yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = resolve(__dirname, "..", "..", ".github", "workflows");
const WORKFLOWS = readdirSync(WORKFLOWS_DIR)
  .filter((f) => /\.ya?ml$/.test(f))
  .sort();

function retentionFaults(file, workflow) {
  return Object.entries(workflow.jobs).flatMap(([job, { steps = [] }]) =>
    steps
      .filter((step) => /^actions\/upload-artifact@/.test(step.uses ?? ""))
      .filter((step) => !(Number.isInteger(step.with?.["retention-days"]) && step.with["retention-days"] > 0))
      .map((step) => `${file} ${job}: the upload "${step.with?.name ?? step.name}" has no retention-days`),
  );
}

describe("the retention of uploaded artifacts", () => {
  it.each(WORKFLOWS)("is set on each upload in %s", (file) => {
    expect(retentionFaults(file, load(readFileSync(resolve(WORKFLOWS_DIR, file), "utf8")))).toEqual([]);
  });

  it("is missing by file, job and step name in a small workflow", () => {
    const uses = "actions/upload-artifact@abc";
    const steps = [
      { uses, with: { "name": "kept", "retention-days": 3 } },
      { uses, with: { name: "results" } },
      { uses, with: { "name": "zero", "retention-days": 0 } },
      { uses, name: "Upload the log" },
      { uses: "actions/upload-pages-artifact@abc", with: { path: "target" } },
      { run: "npm test" },
    ];
    expect(retentionFaults("a.yml", { jobs: { build: { steps }, call: { uses: "./.github/workflows/b.yml" } } })).toEqual([
      'a.yml build: the upload "results" has no retention-days',
      'a.yml build: the upload "zero" has no retention-days',
      'a.yml build: the upload "Upload the log" has no retention-days',
    ]);
  });
});
