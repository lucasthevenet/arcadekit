// Reads and writes the corpus of saved games: the saves that builds of the kit
// wrote of each game of the corpus, named `<version>-<date>.save`, beside the
// game.
//
//   bun run saves      tests the corpus, and writes today's save of each game
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { env } from "node:process";
import { fileURLToPath } from "node:url";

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
 * In a run of `bun run saves`, which sets `SAVES=write`, writes a save's bytes
 * in `folder` as today's. It refuses to write over a save that exists.
 */
export const keepWhenWriting = (folder: URL, bytes: Uint8Array): void => {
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
