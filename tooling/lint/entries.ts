// Which source files of a published package are its entries, and what each entry may import.
//
// A file is an entry when its package.json's `exports` names it by its `source` condition. No
// path or name makes a file an entry. A file is public when it is an entry, or when a public file
// re-exports names from it, with `export { … } from` or `export type { … } from`. Every other
// source file is plumbing: no program imports it, so it may export what only the package uses.
// `entriesOf` and `standingsOf` say so, and the lint rules, the tests of the entries, the check
// of the packed packages (consumer.ts) and the site's reference read it from them.
//
// What each entry may import: the promise an entry makes is about what a program that imports it
// has to have installed.
//
//   arcadekit/Ecs                         imports no package at all
//   arcadekit/Browser, Browser/<Module>   imports Effect, and may import @effect/platform-browser
//   every other entry of it               imports Effect and nothing else
//
//   @arcadekit/net/Relay, @arcadekit/net/Message  imports Effect and nothing else
//   @arcadekit/net/Relay/Cloudflare       imports Alchemy, Effect and the two above, and nothing else
//   every other entry of @arcadekit/net   imports arcadekit and Effect, and nothing else
//
//   @arcadekit/relay-cloudflare           imports @arcadekit/net/Relay, Effect and cloudflare:workers
//     its front door, src/Worker.ts       imports @arcadekit/net/Relay and Effect, and nothing else
//   @arcadekit/relay-cloudflare/alchemy   imports Alchemy, Effect, Node and the front door, and nothing else
//
//   every entry of @arcadekit/three imports arcadekit, Effect and Three.js, and nothing else
//   every entry of @arcadekit/effect-ui imports arcadekit, Effect and Effect UI, and nothing else
//
// The Oxlint rule `arcadekit/entry-imports` (plugin.ts) holds it in the sources, file by file:
// each file keeps to the rule of the entry it is behind, and imports only files whose rule is no
// looser than its own, so an entry reaches nothing its rule refuses. That holds the build too,
// since the build writes each source file to a file of its own (tsconfig.build.json), whose
// imports are that source's. It also holds that a source or an example names a package of the
// workspace by one of its entries.

/** An entry of a package, as its package.json's `exports` names it. */
export interface Entry {
  /** The key `exports` gives it, which a program imports it by: ".", "./Sound", "./Browser/Audio". */
  readonly subpath: string;
  /** Its `source` condition, as a path in its package: "src/Sound.ts". */
  readonly file: string;
}

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;

/** The entries of a package, from its parsed package.json: each key of `exports` with a `source`. */
export const entriesOf = (manifest: unknown): readonly Entry[] => {
  const exported = field(manifest, "exports");
  return (
    typeof exported === "object" && exported !== null
      ? Object.entries(exported)
      : []
  ).flatMap(([subpath, target]: [string, unknown]) => {
    const source = field(target, "source");
    return typeof source === "string"
      ? [{ subpath, file: source.replace(/^\.\//u, "") }]
      : [];
  });
};

/** The specifier a program imports an entry by: "." of arcadekit is "arcadekit". */
export const specifierOf = (name: string, subpath: string): string =>
  subpath === "." ? name : `${name}/${subpath.slice("./".length)}`;

/** What a source file of a package is to a program that installs it. */
export type Standing = "entry" | "public" | "plumbing";

/**
 * What each source file is, given the files that are entries and, for any file, the files it
 * re-exports names from with `export { … } from` or `export type { … } from`. A file the
 * entries reach that way is public, and every other file is plumbing.
 */
export const standingsOf = (
  entries: Iterable<string>,
  reexported: (file: string) => Iterable<string>
): ((file: string) => Standing) => {
  const own = new Set(entries);
  const reached = new Set<string>();
  const visit = (file: string): void => {
    if (reached.has(file)) {
      return;
    }
    reached.add(file);
    for (const from of reexported(file)) {
      visit(from);
    }
  };
  for (const file of own) {
    visit(file);
  }
  return (file) =>
    own.has(file) ? "entry" : reached.has(file) ? "public" : "plumbing";
};

const isEffect = (name: string): boolean =>
  name === "effect" || name.startsWith("effect/");
const isArcadekit = (name: string): boolean =>
  name === "arcadekit" || name.startsWith("arcadekit/");
const isThree = (name: string): boolean =>
  name === "three" || name.startsWith("three/");
const isEffectUi = (name: string): boolean =>
  name === "@effect/ui" || name.startsWith("@effect/ui/");
const isNetRelay = (name: string): boolean => name === "@arcadekit/net/Relay";
const isAlchemy = (name: string): boolean =>
  name === "alchemy" ||
  name.startsWith("alchemy/") ||
  name === "@alchemy.run/cloudflare" ||
  name.startsWith("@alchemy.run/cloudflare/");
const isPlatformBrowser = (name: string): boolean =>
  name === "@effect/platform-browser" ||
  name.startsWith("@effect/platform-browser/");

/** The rule of one entry, or of entries that share it. */
export interface EntryRule {
  /** Whether it may import a package, by the specifier it is imported by. */
  readonly may: (specifier: string) => boolean;
  /** Whether its files may name what only a page has, which Node does not. */
  readonly page: boolean;
  /** The rule, said for a message. */
  readonly says: string;
}

const ecs: EntryRule = {
  may: () => false,
  page: false,
  says: "arcadekit/Ecs is the storage core alone, plain TypeScript: it imports no package, and no file outside src/Ecs",
};
const browser: EntryRule = {
  may: (name) => isEffect(name) || isPlatformBrowser(name),
  page: true,
  says: "arcadekit/Browser and arcadekit/Browser/* import Effect, and may import @effect/platform-browser",
};
const rest: EntryRule = {
  may: isEffect,
  page: false,
  says: "every entry of arcadekit but arcadekit/Browser and arcadekit/Browser/* imports Effect and nothing else, and does not reach src/Browser/: what only a page can use goes there",
};
const relay: EntryRule = {
  may: isEffect,
  page: false,
  says: "@arcadekit/net/Relay and @arcadekit/net/Message import Effect and nothing else, so that a relay runs wherever Effect does, with no app and no session",
};
const cloudflare: EntryRule = {
  may: (name) => isAlchemy(name) || isEffect(name),
  page: false,
  says: "@arcadekit/net/Relay/Cloudflare imports Alchemy, Effect and @arcadekit/net/Relay, and nothing of arcadekit, so that a relay on Cloudflare loads none of the kit. No other entry of @arcadekit/net reaches it, so that a game that hosts no relay installs no Alchemy",
};
const net: EntryRule = {
  may: (name) => isArcadekit(name) || isEffect(name),
  page: false,
  says: "every entry of @arcadekit/net but Relay and Message imports arcadekit and Effect, its peers, and nothing else, and names nothing only a page has",
};
const door: EntryRule = {
  may: (name) => isNetRelay(name) || isEffect(name),
  page: false,
  says: "the front door of @arcadekit/relay-cloudflare imports @arcadekit/net/Relay and Effect, and nothing of Cloudflare's, so that Node runs it: its tests, and the Alchemy declaration that reads its binding",
};
const room: EntryRule = {
  may: (name) =>
    isNetRelay(name) || isEffect(name) || name === "cloudflare:workers",
  page: false,
  says: "@arcadekit/relay-cloudflare imports @arcadekit/net/Relay, Effect and cloudflare:workers, and nothing else, so that a Worker bundles it alone",
};
const declaration: EntryRule = {
  may: (name) => isAlchemy(name) || isEffect(name) || name.startsWith("node:"),
  page: false,
  says: "@arcadekit/relay-cloudflare/alchemy imports Alchemy, Effect, Node and the front door, and nothing that runs in workerd alone, so that the Alchemy CLI loads it in Node",
};
const three: EntryRule = {
  may: (name) => isArcadekit(name) || isEffect(name) || isThree(name),
  // Three.js draws in a page.
  page: true,
  says: "@arcadekit/three imports arcadekit, Effect and Three.js, its peers, and nothing else",
};

const effectUi: EntryRule = {
  may: (name) => isArcadekit(name) || isEffect(name) || isEffectUi(name),
  // A UI runs in a page.
  page: true,
  says: "@arcadekit/effect-ui imports arcadekit, Effect and Effect UI, its peers, and nothing else",
};

/** The rules whose files a file of each rule may import: those no looser than its own. */
const within = new Map<EntryRule, readonly EntryRule[]>([
  [ecs, [ecs]],
  [rest, [rest, ecs]],
  [browser, [browser, rest, ecs]],
  [relay, [relay]],
  [cloudflare, [cloudflare, relay]],
  [net, [net, relay]],
  [door, [door]],
  [room, [room, door]],
  [declaration, [declaration, door]],
  [three, [three]],
  [effectUi, [effectUi]],
]);

/** Whether a file kept to `from` may import one kept to `to`. */
export const mayReach = (from: EntryRule, to: EntryRule): boolean =>
  within.get(from)?.includes(to) ?? false;

export interface PackageRules {
  /** Its folder under packages/. */
  readonly dir: string;
  /** The rule of a source file, by its path in the package, such as "src/Ecs/World.ts". */
  readonly ofFile: (file: string) => EntryRule;
}

export const packages: readonly PackageRules[] = [
  {
    dir: "arcadekit",
    ofFile: (file) => {
      if (file === "src/Ecs" || file.startsWith("src/Ecs/")) {
        return ecs;
      }
      return file.startsWith("src/Browser/") ? browser : rest;
    },
  },
  {
    dir: "net",
    ofFile: (file) =>
      file === "src/Relay.ts" || file === "src/Message.ts"
        ? relay
        : file === "src/Relay/Cloudflare.ts"
          ? cloudflare
          : net,
  },
  {
    dir: "relay-cloudflare",
    ofFile: (file) =>
      file === "src/Worker.ts"
        ? door
        : file === "src/Alchemy.ts"
          ? declaration
          : room,
  },
  { dir: "three", ofFile: () => three },
  { dir: "effect-ui", ofFile: () => effectUi },
];
