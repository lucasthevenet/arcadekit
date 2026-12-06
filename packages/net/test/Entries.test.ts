import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Arcadekit from "arcadekit";
import { Context, Effect } from "effect";

import { entriesOf } from "../../../tooling/lint/entries.ts";
import type { ReturningExit, Unlisted } from "../../arcadekit/test/exits.ts";
import * as Main from "../src/index.ts";
import * as Transport from "../src/Transport.ts";

// Vite gives a test the text of files, and the modules themselves: the
// sources of the package, and its manifest. Declared here, since the tests
// are compiled with no types but their own.
declare global {
  interface ImportMeta {
    readonly glob: {
      (
        pattern: string,
        options: {
          readonly query: "?raw";
          readonly import: "default";
          readonly eager: true;
        }
      ): Record<string, string>;
      (
        pattern: string,
        options: { readonly eager: true }
      ): Record<string, Record<string, unknown>>;
    };
  }
}

const sources = import.meta.glob("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const modules = import.meta.glob("../src/*.ts", { eager: true });
interface Target {
  readonly source: string;
  readonly types: string;
  readonly default: string;
}
const manifest = JSON.parse(
  Object.values(
    import.meta.glob("../package.json", {
      query: "?raw",
      import: "default",
      eager: true,
    })
  )[0]!
) as { readonly exports: Record<string, Target> };

/** What a file imports from, type-only imports among them. */
const imported = (text: string): string[] => {
  const found: string[] = [];
  const pattern =
    /^\s*(?:import|export)\s(?:[^"';]*?\sfrom\s*)?["']([^"']+)["']/gmu;
  for (const match of text.matchAll(pattern)) {
    found.push(match[1]!);
  }
  return found;
};

/** The source file a relative specifier leads to, from a file. */
const resolve = (from: string, specifier: string): string => {
  const parts = from.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part !== ".") {
      parts.push(part);
    }
  }
  const path = parts.join("/");
  if (path in sources) {
    return path;
  }
  throw new Error(`${from} imports ${specifier}, which is not a source file`);
};

/** Every file an entry reaches, and every package it imports. */
const reach = (
  entry: string
): { readonly files: string[]; readonly packages: string[] } => {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) {
      return;
    }
    files.add(file);
    for (const specifier of imported(sources[file]!)) {
      if (specifier.startsWith(".")) {
        visit(resolve(file, specifier));
      } else {
        packages.add(specifier);
      }
    }
  };
  visit(entry);
  return {
    files: Array.from(files).toSorted(),
    packages: Array.from(packages).toSorted(),
  };
};

/** The entries the manifest names, each with its source as `sources` has it: `../src/Session.ts`. */
const entries = entriesOf(manifest).map(({ subpath, file }) => ({
  subpath,
  file: `../${file}`,
}));
const subpaths = entries.map(({ subpath }) => subpath);
const sourceOf = (subpath: string): string =>
  entries.find((entry) => entry.subpath === subpath)!.file;
const isEffect = (name: string): boolean =>
  name === "effect" || name.startsWith("effect/");

describe("@arcadekit/net", () => {
  it("gives every module of its folder as the module's own entry does, and arcadekit's own entry none of them", () => {
    // A file is an entry when the manifest names it by its source, and by
    // no other mark. Its source names it: a module as its file is, and a
    // folder by its index. It is built to the same path in dist/.
    const expected: Record<string, Target> = {};
    for (const { file } of entries) {
      const built = file.slice("../src/".length, -".ts".length);
      const name = built.replace(/(?:^|\/)index$/u, "");
      expected[name === "" ? "." : `./${name}`] = {
        source: `./${file.slice("../".length)}`,
        types: `./dist/${built}.d.ts`,
        default: `./dist/${built}.js`,
      };
    }
    expect(manifest.exports).toEqual(expected);
    // In order, the package first, so that the list reads.
    expect(subpaths).toEqual([".", ...subpaths.slice(1).toSorted()]);
    // Every source file is behind some entry.
    const reached = new Set(entries.flatMap(({ file }) => reach(file).files));
    expect(Object.keys(sources).filter((file) => !reached.has(file))).toEqual(
      []
    );
    const net = Main as Record<string, unknown>;
    const names = [
      "Drift",
      "Lobby",
      "Message",
      "Relay",
      "Session",
      "Transport",
    ];
    for (const name of names) {
      expect(net[name], name).toBe(modules[`../src/${name}.ts`]);
      expect(name in (Arcadekit as Record<string, unknown>), name).toBe(false);
      expect(sourceOf(`./${name}`)).toBe(`../src/${name}.ts`);
    }
    expect(Object.keys(net).toSorted()).toEqual(names);
  });

  it("passes messages on without a session: a relay reaches no app, no peer and no session", () => {
    for (const entry of ["./Message", "./Relay"]) {
      const { files, packages } = reach(sourceOf(entry));
      // No app: it imports Effect, and nothing of arcadekit.
      expect(
        packages.filter((one) => !isEffect(one)),
        entry
      ).toEqual([]);
      // Nor the session, the peer or what finds they have drifted apart.
      expect(
        files.filter((file) => /\/(?:Session|peer|Drift)\.ts$/u.test(file)),
        entry
      ).toEqual([]);
    }
  });

  it("hosts a relay on Cloudflare with Alchemy and none of arcadekit, and no other entry reaches Alchemy", () => {
    const isAlchemy = (name: string): boolean =>
      name === "alchemy" || name.startsWith("@alchemy.run/");
    const { packages } = reach(sourceOf("./Relay/Cloudflare"));
    expect(packages.filter(isAlchemy)).not.toEqual([]);
    expect(packages.filter((one) => !isEffect(one) && !isAlchemy(one))).toEqual(
      []
    );
    const others = entries.filter(
      ({ subpath }) => subpath !== "./Relay/Cloudflare"
    );
    expect(
      others.flatMap(({ file }) => reach(file).packages.filter(isAlchemy))
    ).toEqual([]);
  });
});

// What a program provides from outside an app, with its module's `layer`
// given the stand-in its module makes for a test. A new service joins it.
const provided = [
  [Transport.Transport, Transport.layer(Transport.makeHub().port("ada"))],
] as const;

/** Every module an entry gives by its own name, as `@arcadekit/net/Session`, and what it exports. */
const named = subpaths
  .filter((subpath) => /^\.\/[A-Z]\w*$/u.test(subpath))
  .map((subpath) => ({
    entry: `@arcadekit/net${subpath.slice(1)}`,
    exports: Object.entries(modules[sourceOf(subpath)]!),
  }));

describe("a service", () => {
  it.effect(
    "is keyed by the entry it is imported from and its name there, and is given by its module's layer in place of its default",
    () =>
      Effect.gen(function* () {
        const names = new Map<unknown, string[]>();
        for (const { entry, exports } of named) {
          for (const [name, value] of exports) {
            if (Context.isKey(value)) {
              names.set(value, [
                ...(names.get(value) ?? []),
                `${entry}.${name}`,
              ]);
            }
          }
        }
        expect(names.size).toBe(provided.length);
        const listed = new Set<unknown>(provided.map(([service]) => service));
        for (const [service, wanted] of names) {
          assert(Context.isKey(service));
          expect(wanted, service.key).toContain(service.key);
          expect(
            listed.has(service),
            `${service.key}: a service a program provides has a layer, X.layer(implementation), and a stand-in, X.make...(): add it to \`provided\` with both.`
          ).toBe(true);
        }
        for (const [service, layer] of provided) {
          const given: unknown = yield* Effect.provide(
            Effect.service(service),
            layer
          );
          expect(given, service.key).toBeDefined();
          expect(given, service.key).not.toBe(
            Context.isReference(service) ? service.defaultValue() : undefined
          );
        }
      })
  );
});

describe("a function the package gives, and a method of what it gives", () => {
  it("returns an Effect where it can fail, and an Exit only where it is listed here", () => {
    expectTypeOf<
      Unlisted<
        ReturningExit<typeof Main>,
        | "Message.decode"
        | "Message.decodeAside"
        | "Message.decodeNotice"
        | "Relay.forward"
        | "Relay.join"
        | "Relay.make().connect"
        | "Relay.make().connect().receive"
      >
    >().toEqualTypeOf<"as listed">();
  });
});
