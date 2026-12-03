// The corpus of saved games: for each game of the corpus, the saves that
// builds of the kit wrote, as `Save.encode` wrote them, in a folder beside the
// game. A save is named for the kit's version and the day it was written,
// `<version>-<date>.save`, and is never rewritten: its test loads it with the
// build of today, so a change that stops an old save from loading fails CI.
//
//   bun run saves      tests the corpus, and writes a save of each game of it
//
// The run writes when `SAVES=write`, which `bun run saves` sets, and refuses
// to rewrite a save.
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

const versionAndDay = (): string => {
  const { version } = JSON.parse(
    readFileSync(
      new URL("../../packages/arcadekit/package.json", import.meta.url),
      "utf8"
    )
  ) as { readonly version: string };
  return `${version}-${new Date().toISOString().slice(0, 10)}`;
};

/**
 * In a run of `bun run saves`, writes a save's bytes in `folder` as the save
 * of today, `<version>-<date>.save`. It refuses a save of that name that
 * exists, since a save of the corpus is never rewritten. In any other run, it
 * writes nothing.
 */
export const keep = (folder: URL, bytes: Uint8Array): void => {
  if (env.SAVES !== "write") {
    return;
  }
  const file = new URL(`${versionAndDay()}.save`, folder);
  const shown = fileURLToPath(file);
  if (existsSync(file)) {
    throw new Error(
      `${shown} exists, and a save of the corpus is never rewritten.`
    );
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, bytes);
  console.log(
    `Wrote ${shown}. State what a load of it changes beside the others, in its test: none.`
  );
};
