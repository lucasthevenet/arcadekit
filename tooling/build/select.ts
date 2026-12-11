// Which test files a change can reach, for the test job of a pull request.
//
// Vitest's `--changed` follows imports: it takes a test file that imports a
// changed file, however indirectly. That misses a test that reads a file
// another way: by globbing a folder for files that do not exist yet, from a
// build, or through a compiler it runs. `READS` names each such test with what
// it reads, and `EVERYTHING` names the inputs that every test depends on, a
// change to which runs them all.
//
// A pull request's run narrows to these files. The full suite still runs before
// anything reaches main, in the merge queue, and on every push to main.
import { execFileSync } from "node:child_process";
import path from "node:path";

/** A change to a file that matches one of these runs every test file. */
export const EVERYTHING: readonly RegExp[] = [
  // What is installed, and the workspace.
  /^bun\.lock$/u,
  /^bunfig\.toml$/u,
  /(^|\/)package\.json$/u,
  // How the code is compiled and the tests run.
  /(^|\/)tsconfig[^/]*\.json$/u,
  /^vitest\.config\.ts$/u,
  /^tooling\/build\//u,
  // How CI runs them.
  /^\.github\//u,
];

/**
 * The tests that read files their imports do not show, each with the files it
 * reads: a change to one of them runs that test.
 */
export const READS: Readonly<Record<string, readonly RegExp[]>> = {
  // Each globs its package's source, so a new module is in its list.
  "packages/arcadekit/test/Entries.test.ts": [/^packages\/arcadekit\/src\//u],
  "packages/effect-ui/test/Entries.test.ts": [/^packages\/effect-ui\/src\//u],
  "packages/net/test/Entries.test.ts": [/^packages\/net\/src\//u],
  "packages/three/test/Entries.test.ts": [/^packages\/three\/src\//u],
  "examples/page/src/page.test.ts": [/^examples\/page\/src\//u],
  // Runs the compiler on a game that imports both packages.
  "packages/three/test/Three.test.ts": [
    /^packages\/three\/src\//u,
    /^packages\/arcadekit\/src\//u,
  ],
  // Reads the declarations that the build writes from the source.
  "website/src/lib/api.test.ts": [/^packages\/arcadekit\/src\//u],
  // Reads the pages of the docs.
  "website/src/lib/pages.test.ts": [/^website\/src\/content\/docs\//u],
  // Resolves links to pages and to files of the repository that must exist.
  "website/src/lib/links.test.ts": [
    /^website\/src\/content\/docs\//u,
    /^packages\/arcadekit\/(README\.md|src\/App\.ts)$/u,
    /^examples\/demo\//u,
  ],
  // Reads every test file, for the tests that read files.
  "tooling/build/select.test.ts": [/\.test\.ts$/u],
  // Each loads the saves of its game's corpus, tooling/build/saves.ts.
  "packages/arcadekit/test/Corpus.test.ts": [/^packages\/arcadekit\/test\/saves\//u],
  "packages/arcadekit/test/CorpusRenamedPlugin.test.ts": [
    /^packages\/arcadekit\/test\/saves\//u,
  ],
  "examples/duel/src/corpus.test.ts": [/^examples\/duel\/src\/saves\//u],
  "examples/demo/src/corpus.test.ts": [/^examples\/demo\/src\/saves\//u],
};

/**
 * The tests that read files or run processes, but read nothing of the
 * repository that their imports do not show: select.test.ts fails on a test
 * that reads files and is in neither list.
 */
export const READS_ONLY_WHAT_IT_IMPORTS: Readonly<Record<string, string>> = {
  "tooling/lint/plugin.test.ts": "writes the workspaces it lints to a temporary folder",
  "website/src/lib/dead-links.test.ts": "writes the sites it checks to a temporary folder",
  "packages/arcadekit/test/Policy.test.ts": "runs policyGame.ts, which it imports",
  "packages/net/test/Cloudflare.test.ts":
    "runs gameRelay.ts, which it imports, in workerd, and writes what Alchemy keeps to a temporary folder",
  "examples/server/src/server.test.ts":
    "writes the save of the server it runs to a temporary folder",
  "prototypes/flow/Flow.test.ts":
    "reads Solo.scene.ts, Run.world.ts and Coop.scene.ts, which its imports reach",
};

/**
 * The test files to run for `changed`, given every test file and those whose
 * imports reach a changed file: all of them when a changed file is in
 * `EVERYTHING`, and otherwise those reached, and those of `READS` that read a
 * changed file.
 */
export const select = (
  changed: readonly string[],
  all: readonly string[],
  reached: readonly string[]
): { readonly files: string[]; readonly reason: string } => {
  const trigger = changed.find((file) =>
    EVERYTHING.some((pattern) => pattern.test(file))
  );
  if (trigger !== undefined) {
    return { files: [...all], reason: `${trigger} changed: every test file` };
  }
  const read = Object.entries(READS)
    .filter(([, patterns]) =>
      changed.some((file) => patterns.some((pattern) => pattern.test(file)))
    )
    .map(([test]) => test);
  const chosen = new Set([...reached, ...read]);
  return {
    files: all.filter((file) => chosen.has(file)),
    reason: `${changed.length} files changed: the test files they reach`,
  };
};

/** The files that differ between `ref` and the working tree, from `root`. */
export const changedSince = (root: string, ref: string): string[] =>
  execFileSync("git", ["diff", "--name-only", ref, "--"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => line !== "")
    .concat(
      execFileSync("git", ["ls-files", "--others", "--exclude-standard"], {
        cwd: root,
        encoding: "utf8",
      })
        .split("\n")
        .filter((line) => line !== "")
    );

/** Lists test files with Vitest from `root`, given more arguments. */
export const vitestList = (
  root: string,
  args: readonly string[]
): string[] => {
  const listed: unknown = JSON.parse(
    execFileSync(
      path.join(root, "node_modules/.bin/vitest"),
      ["list", "--filesOnly", "--json", ...args],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }
    )
  );
  if (!Array.isArray(listed)) {
    throw new Error("vitest list printed no list of files.");
  }
  return listed
    .map((entry: { file: string }) => path.relative(root, entry.file))
    .toSorted();
};
