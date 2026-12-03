// The corpus of saved games: for each game of the corpus, the saves that
// builds of the kit wrote, as `Save.encode` wrote them, in a folder beside the
// game. A save is named for the build that wrote it, `<version>-<commit>.save`,
// and is never rewritten: its test loads it with the build of today, so a
// change that stops an old save from loading fails CI.
//
//   bun run saves      tests the corpus, and writes a save of each game of it
//
// The run writes when `SAVES=write`, which `bun run saves` sets. It refuses to
// write in a checkout with changes not committed, since the save would not be
// of its commit, and refuses to rewrite a save.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { env } from "node:process";
import { fileURLToPath } from "node:url";

/** A save of the corpus: its file's name, and its bytes. */
export interface Kept {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** The saves of the corpus in `folder`, in order of name. */
export const kept = (folder: URL): Kept[] =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith(".save"))
        .toSorted()
        .map((name) => ({
          name,
          bytes: new Uint8Array(readFileSync(new URL(name, folder))),
        }))
    : [];

const root = fileURLToPath(new URL("../..", import.meta.url));

const git = (...args: readonly string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

const build = (): string => {
  const changed = git("status", "--porcelain", "--untracked-files=no");
  if (changed !== "") {
    throw new Error(
      `The checkout has changes that are not committed, so a save would not be of its commit:\n${changed}\nCommit them, then write the saves.`
    );
  }
  const { version } = JSON.parse(
    readFileSync(
      new URL("../../packages/arcadekit/package.json", import.meta.url),
      "utf8"
    )
  ) as { readonly version: string };
  return `${version}-${git("rev-parse", "--short=7", "HEAD")}`;
};

/**
 * In a run of `bun run saves`, writes a save's bytes in `folder` as the save
 * of this build, `<version>-<commit>.save`. It refuses a save of that name
 * that exists, since a save of the corpus is never rewritten. In any other
 * run, it writes nothing.
 */
export const keep = (folder: URL, bytes: Uint8Array): void => {
  if (env.SAVES !== "write") {
    return;
  }
  const file = new URL(`${build()}.save`, folder);
  const shown = fileURLToPath(file);
  if (existsSync(file)) {
    throw new Error(
      `${shown} exists, and a save of the corpus is never rewritten: a build writes one save of each game.`
    );
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, bytes);
  console.log(
    `Wrote ${shown}. State what a load of it changes beside the others, in its test: none.`
  );
};
