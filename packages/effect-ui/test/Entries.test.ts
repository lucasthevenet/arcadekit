import { describe, expect, expectTypeOf, it } from "@effect/vitest";

import type { ReturningExit, Unlisted } from "../../arcadekit/test/exits.ts";
import * as Main from "../src/index.ts";

// Vite gives a test the text of files, and the modules themselves. Declared
// here, since the tests are compiled with no types but their own.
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
const manifest = JSON.parse(
  Object.values(
    import.meta.glob("../package.json", {
      query: "?raw",
      import: "default",
      eager: true,
    })
  )[0]!
) as {
  readonly exports: Record<string, unknown>;
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies: Record<string, string>;
};

/** The packages a file imports from, type-only imports among them. */
const packagesOf = (text: string): string[] => {
  const found: string[] = [];
  const pattern =
    /^\s*(?:import|export)\s(?:[^"';]*?\sfrom\s*)?["']([^"']+)["']/gmu;
  for (const match of text.matchAll(pattern)) {
    if (!match[1]!.startsWith(".")) {
      found.push(match[1]!);
    }
  }
  return found;
};

describe("the entries of @arcadekit/effect-ui", () => {
  it("are the package itself and its modules, each named and built as its source is", () => {
    expect(manifest.exports).toEqual({
      ".": {
        source: "./src/index.ts",
        types: "./dist/index.d.ts",
        default: "./dist/index.js",
      },
      "./Bridge": {
        source: "./src/Bridge.ts",
        types: "./dist/Bridge.d.ts",
        default: "./dist/Bridge.js",
      },
      "./Canvas": {
        source: "./src/Canvas.ts",
        types: "./dist/Canvas.d.ts",
        default: "./dist/Canvas.js",
      },
    });
    expect(Object.keys(Main)).toEqual(["Bridge", "Canvas"]);
    expect(Main.Bridge).toBe(modules["../src/Bridge.ts"]);
    expect(Main.Canvas).toBe(modules["../src/Canvas.ts"]);
  });

  it("imports arcadekit by its entries, Effect and Effect UI, which an app has one of each: all three are peers, and nothing is a dependency", () => {
    const imported = new Set(Object.values(sources).flatMap(packagesOf));
    for (const name of imported) {
      expect(
        name === "effect" ||
          name.startsWith("arcadekit/") ||
          name === "@effect/ui",
        name
      ).toBe(true);
    }
    expect(manifest.dependencies).toBeUndefined();
    expect(Object.keys(manifest.peerDependencies).toSorted()).toEqual([
      "@effect/ui",
      "arcadekit",
      "effect",
    ]);
  });
});

describe("a function the package gives, and a method of what it gives", () => {
  it("returns an Effect where it can fail, and an Exit nowhere", () => {
    expectTypeOf<
      Unlisted<ReturningExit<typeof Main>, never>
    >().toEqualTypeOf<"as listed">();
  });
});
