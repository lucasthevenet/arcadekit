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

/**
 * A corpus save's name: `<package-version>-<YYYY-MM-DD>.save`, with
 * `.<n>` before `.save` for a second of that day. Never rewrite a save.
 */
export const SAVE_NAME =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?-\d{4}-\d{2}-\d{2}(?:\.\d+)?\.save$/u;

/** Whether `name` is a corpus save name this tooling will keep. */
export const isSaveName = (name: string): boolean => SAVE_NAME.test(name);

/** The saves of the corpus in `folder`, in order of name. */
export const kept = (folder: URL): Kept[] =>
  existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith(".save"))
        .toSorted()
        .map((name) => {
          if (!isSaveName(name)) {
            throw new Error(
              `${fileURLToPath(new URL(name, folder))} is not a corpus save name (<version>-<YYYY-MM-DD>.save).`
            );
          }
          return {
            name,
            bytes: new Uint8Array(readFileSync(new URL(name, folder))),
          };
        })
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
 * in `folder` as today's, unless a save kept there holds the same bytes. A
 * second save of a day is `<version>-<date>.2.save`, and it never writes over
 * a save.
 */
export const keepWhenWriting = (folder: URL, bytes: Uint8Array): void => {
  if (env.SAVES !== "write") {
    return;
  }
  const held = kept(folder);
  const same = held.find((save) => Buffer.from(save.bytes).equals(bytes));
  if (same !== undefined) {
    console.log(
      `${fileURLToPath(new URL(same.name, folder))} already holds this save.`
    );
    return;
  }
  const names = new Set(held.map(({ name }) => name));
  const stem = versionAndDay();
  let name = `${stem}.save`;
  for (let nth = 2; names.has(name); nth++) {
    name = `${stem}.${nth}.save`;
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(new URL(name, folder), bytes, { flag: "wx" });
  console.log(
    `Wrote ${fileURLToPath(new URL(name, folder))}. State what a load of it changes beside the others, in its test: none.`
  );
};
