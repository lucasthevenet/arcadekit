// Writes, in each published package's package.json, the version of a package of the workspace
// in place of every `workspace:` range on it, as pnpm did when it packed one: `workspace:^`
// on arcadekit 0.7.0 is `^0.7.0`, `workspace:~` is `~0.7.0`, `workspace:*` is `0.7.0`, and
// `workspace:<range>` is `<range>`.
//
//   node tooling/build/pin-workspace.ts
//
// The release runs it before Changesets packs, which packs with npm: npm writes a `workspace:`
// range into the tarball as it is, and no one could install the package. bun pm pack, which
// tooling/lint/packages.sh and the snapshots pack with, writes the versions itself. It edits
// the checkout's files: run it on a checkout that is thrown away after, as CI's is.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly private?: boolean;
  [field: string]: unknown;
}

const folders = readdirSync(path.join(root, "packages"), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => path.join(root, "packages", entry.name));
const read = (folder: string): Manifest =>
  JSON.parse(
    readFileSync(path.join(folder, "package.json"), "utf8")
  ) as Manifest;
const versions = new Map(
  folders.map((folder) => [read(folder).name, read(folder).version])
);

/** The range that a `workspace:` range on `name` stands for. */
const pinned = (name: string, range: string): string => {
  const version = versions.get(name);
  if (version === undefined) {
    throw new Error(
      `${range} names ${name}, which is no package of packages/.`
    );
  }
  const rest = range.slice("workspace:".length);
  return rest === "*"
    ? version
    : rest === "^" || rest === "~"
      ? `${rest}${version}`
      : rest;
};

const left: string[] = [];
for (const folder of folders) {
  const manifest = read(folder);
  if (manifest.private === true) {
    continue;
  }
  let changed = 0;
  for (const field of FIELDS) {
    const ranges = manifest[field] as Record<string, string> | undefined;
    for (const [name, range] of Object.entries(ranges ?? {})) {
      if (range.startsWith("workspace:")) {
        ranges![name] = pinned(name, range);
        changed++;
      }
    }
  }
  const file = path.join(folder, "package.json");
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  if (readFileSync(file, "utf8").includes("workspace:")) {
    left.push(manifest.name);
  }
  console.log(`${manifest.name}: ${changed} workspace ranges pinned.`);
}
if (left.length > 0) {
  console.error(`A workspace: range is left in ${left.join(", ")}.`);
  process.exit(1);
}
