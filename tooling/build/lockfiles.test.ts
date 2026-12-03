import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// While the workspace moves from pnpm to bun, it has both lockfiles: CI installs with
// pnpm-lock.yaml until its setup installs with bun. This fails when they resolve
// different versions, so that neither drifts from the other. `bun install` brings
// bun.lock up to date with package.json; `pnpm install` does as much for pnpm-lock.yaml.
const root = path.resolve(import.meta.dirname, "../..");
const read = (file: string): string =>
  readFileSync(path.join(root, file), "utf8");

/** Each package version of pnpm-lock.yaml, as `name@version`. */
const pnpmVersions = (): Set<string> => {
  const lock = read("pnpm-lock.yaml");
  const packages = lock.slice(
    lock.indexOf("\npackages:\n"),
    lock.indexOf("\nsnapshots:\n")
  );
  return new Set(
    [...packages.matchAll(/^ {2}(?! )'?([^'\s]+?)'?:$/gmu)].map(
      (match) => match[1]!
    )
  );
};

/** Each package version of bun.lock, as `name@version`, but the workspace's own. */
const bunVersions = (): Set<string> => {
  // bun.lock is JSON with trailing commas.
  const lock = JSON.parse(
    read("bun.lock").replaceAll(/,(\s*[}\]])/gu, "$1")
  ) as { readonly packages: Record<string, readonly [string, ...unknown[]]> };
  return new Set(
    Object.values(lock.packages)
      .map(([version]) => version)
      .filter((version) => !version.includes("@workspace:"))
  );
};

describe("the lockfiles", () => {
  it("resolve every package to the same versions", () => {
    const pnpm = pnpmVersions();
    const bun = bunVersions();
    expect(pnpm.size).toBeGreaterThan(0);
    expect({
      onlyInPnpmLock: [...pnpm].filter((version) => !bun.has(version)),
      onlyInBunLock: [...bun].filter((version) => !pnpm.has(version)),
    }).toStrictEqual({ onlyInPnpmLock: [], onlyInBunLock: [] });
  });
});
