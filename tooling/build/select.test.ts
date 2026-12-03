import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  READS,
  READS_ONLY_WHAT_IT_IMPORTS,
  select,
  vitestList,
} from "./select.ts";

const root = path.resolve(import.meta.dirname, "../..");
const all = [
  "packages/arcadekit/test/Entries.test.ts",
  "packages/arcadekit/test/Sound.test.ts",
  "packages/three/test/Three.test.ts",
  "website/src/lib/api.test.ts",
  "website/src/lib/pages.test.ts",
];

describe("the test files a change selects", () => {
  it("are those its imports reach, and those that read a changed file", () => {
    const { files } = select(
      ["packages/arcadekit/src/Sound.ts"],
      all,
      ["packages/arcadekit/test/Sound.test.ts"]
    );
    expect(files).toStrictEqual([
      "packages/arcadekit/test/Entries.test.ts",
      "packages/arcadekit/test/Sound.test.ts",
      "packages/three/test/Three.test.ts",
      "website/src/lib/api.test.ts",
    ]);
  });

  it("are none when nothing a test reads or imports changed", () => {
    expect(select(["README.md"], all, []).files).toStrictEqual([]);
  });

  it("are every one when an input of every test changed", () => {
    for (const file of [
      "bun.lock",
      "bunfig.toml",
      "packages/three/package.json",
      "tsconfig.base.json",
      "vitest.config.ts",
      "tooling/build/vitest-setup.ts",
      ".github/workflows/ci.yml",
    ]) {
      const { files, reason } = select(
        ["README.md", file],
        all,
        []
      );
      expect(files).toStrictEqual(all);
      expect(reason).toContain(file);
    }
  });
});

describe("each test that reads files or runs processes", () => {
  // A test's reads that its imports do not show are invisible to Vitest's
  // --changed: one that is in neither list could pass a pull request that
  // broke it.
  it("names what it reads, or why its imports show it", () => {
    const reading =
      /import\.meta\.glob|node:fs|node:child_process|REPO_ROOT/u;
    const unnamed = vitestList(root, [])
      .filter((file) => reading.test(readFileSync(path.join(root, file), "utf8")))
      .filter(
        (file) => !(file in READS) && !(file in READS_ONLY_WHAT_IT_IMPORTS)
      );
    expect(unnamed).toStrictEqual([]);
  });

  it("in either list is a test file", () => {
    const files = vitestList(root, []);
    for (const file of [
      ...Object.keys(READS),
      ...Object.keys(READS_ONLY_WHAT_IT_IMPORTS),
    ]) {
      expect(files).toContain(file);
    }
  });
});
