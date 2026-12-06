import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { docMarkdown, readModule, renderModule, sourceLines } from "./api.ts";
import { REPO_ROOT } from "./site.ts";

describe("a doc comment as markdown", () => {
  it("makes a block of the lines indented under a blank line", () => {
    const { body } = docMarkdown(
      '*\n * Plays a cue.\n *\n *   Sound.on(Scored, "coin")\n *     .pipe(x)\n *\n * Then more.\n '
    );
    expect(body).toBe(
      'Plays a cue.\n\n```ts\nSound.on(Scored, "coin")\n  .pipe(x)\n```\n\nThen more.'
    );
  });

  it("makes one ts block of a fenced example, blank line and indented line included", () => {
    const { body } = docMarkdown(
      '*\n * Before.\n *\n * ```ts import.meta.vitest name="a view the UI reads"\n *\n *   const x = 1\n * ```\n *\n * After.\n '
    );
    expect(body).toBe("Before.\n\n```ts\n\n  const x = 1\n```\n\nAfter.");
  });

  it("leaves a list's continued line in its item", () => {
    const { body } = docMarkdown("*\n * - one,\n *   still one\n * - two\n ");
    expect(body).toBe("- one,\n  still one\n- two");
  });

  it("takes a @category out of the text", () => {
    expect(
      docMarkdown("*\n * Makes one.\n *\n * @category constructors\n ")
    ).toStrictEqual({
      body: "Makes one.",
      category: "constructors",
      internal: false,
    });
  });

  it("marks what is @internal, and lists the parameters", () => {
    expect(
      docMarkdown("*\n * Holds it.\n * @param N its name\n * @internal\n ")
    ).toStrictEqual({
      body: "Holds it.\n\n- `N`: its name",
      category: undefined,
      internal: true,
    });
  });
});

describe("a source map's lines", () => {
  it("gives each line's first segment's source and line", () => {
    // Line 0 maps to source 0 line 2; line 1 to source 1 line 3; line 2 has nothing.
    expect(sourceLines("AAEA;ACCA;")).toStrictEqual([
      { source: 0, line: 2 },
      { source: 1, line: 3 },
      undefined,
    ]);
  });
});

describe("an @internal export", () => {
  // A package of its own, so the test needs no build of the packages.
  const page = () => {
    const root = mkdtempSync(path.join(tmpdir(), "reference-"));
    mkdirSync(path.join(root, "kit/dist"), { recursive: true });
    mkdirSync(path.join(root, "kit/src"), { recursive: true });
    writeFileSync(
      path.join(root, "kit/dist/Mod.d.ts"),
      [
        "/** A player. */",
        "export interface Player {\n    readonly play: () => void;\n}",
        "/**\n * What a peer sent.\n *\n * @internal\n */",
        "export interface Sent {\n    readonly at: number;\n}",
        "/**\n * A frame that came twice.\n *\n * @internal\n */",
        "export type Repeated = readonly [number, number];",
        "/**\n * Compares two runs.\n *\n * @category Constructors\n * @internal\n */",
        "export declare const make: (a: number, b: number) => boolean;",
        "",
      ].join("\n")
    );
    writeFileSync(path.join(root, "kit/src/Mod.ts"), "export {};\n");
    return renderModule(
      readModule(root, "kit", "kit", "Mod", "kit/src/Mod.ts"),
      "https://github.com/o/r",
      "main"
    );
  };

  it("leaves the others on the page", () => {
    expect(page()).toContain("### Player");
  });

  it.each([
    ["an interface", "Sent"],
    ["a type alias", "Repeated"],
    ["a const", "make"],
  ])("is left off its module's page when it is %s", (_, name) => {
    const shown = page();
    // A heading is what the page's table of contents lists.
    expect(shown).not.toContain(`### ${name}`);
    expect(shown).not.toMatch(new RegExp(`\\b${name}\\b`, "u"));
  });

  it("takes its category's heading with it when it was the only one", () => {
    expect(page()).not.toContain("## Constructors");
  });
});

const built = existsSync(
  path.join(REPO_ROOT, "packages/arcadekit/dist/Sound.d.ts")
);

// Read from the packages' built declarations. A checkout that has not built
// them skips these tests. CI builds the packages before it runs the tests, and
// the test below fails there if it did not, so they never skip unseen.
it.runIf(process.env.CI !== undefined)(
  "finds the packages built where CI runs the tests",
  () => {
    expect(
      built,
      "packages/arcadekit/dist is missing: run bun run build:packages before bun run test, as ci.yml does"
    ).toBe(true);
  }
);

describe.runIf(built)("a module's page", () => {
  const readSound = () =>
    readModule(
      REPO_ROOT,
      "packages/arcadekit",
      "arcadekit",
      "Sound",
      "packages/arcadekit/src/Sound.ts"
    );

  it("lists what the module exports, each with its signature and its comment", () => {
    const clip = readSound().exports.find((item) => item.name === "clip");
    expect(clip?.parts[0]?.signature).toBe(
      "const clip: (name: string, data?: unknown) => Clip;"
    );
    expect(clip?.parts[0]?.doc).toContain("Makes a clip by hand");
  });

  it("links each export to the line of the source that writes it", () => {
    const clip = readSound().exports.find((item) => item.name === "clip");
    expect(clip?.parts[0]?.source?.file).toBe(
      "packages/arcadekit/src/Sound.ts"
    );
    expect(clip?.parts[0]?.source?.line).toBeGreaterThan(1);
  });

  it("follows a name the build declares in a chunk shared with other modules", () => {
    const event = readModule(
      REPO_ROOT,
      "packages/arcadekit",
      "arcadekit",
      "Event",
      "packages/arcadekit/src/Event.ts"
    );
    const define = event.exports.find((item) => item.name === "define");
    expect(define?.parts[0]?.source?.file).toBe(
      "packages/arcadekit/src/Event.ts"
    );
  });

  it("lists the exports an entry gives from its files file by file, each in the order it is written", () => {
    const written = readModule(
      REPO_ROOT,
      "packages/arcadekit",
      "arcadekit",
      "Ecs",
      "packages/arcadekit/src/Ecs/index.ts"
    ).exports.map((item) => item.parts[0]?.source);
    const files = written.map((source) => source?.file);
    // Each file's exports together: once another file's start, none follows.
    expect(files.filter((file, i) => file !== files[i - 1])).toStrictEqual([
      ...new Set(files),
    ]);
    expect(new Set(files).size).toBeGreaterThan(1);
    for (const file of new Set(files)) {
      const lines = written
        .filter((source) => source?.file === file)
        .map((source) => source!.line);
      expect(lines).toStrictEqual(lines.toSorted((a, b) => a - b));
    }
  });

  const signatureOf = (name: string, exported: string, file = `${name}.ts`) =>
    readModule(
      REPO_ROOT,
      "packages/arcadekit",
      "arcadekit",
      name,
      `packages/arcadekit/src/${file}`
    )
      .exports.find((item) => item.name === exported)
      ?.parts.map((part) => part.signature)
      .join("\n") ?? "";

  it("leaves private and @internal members out of a class, with their comments", () => {
    const state = signatureOf("State", "State");
    expect(state).toContain("readonly values: readonly V[];");
    expect(state).not.toMatch(/private|@internal/u);
    const world = signatureOf("Ecs", "World", "Ecs/index.ts");
    expect(world).toContain("class World");
    expect(world).not.toMatch(/private|@internal|_recTable|_reserve/u);
  });

  it("leaves @internal members out of an interface", () => {
    // No entry of the packages has one, which their lint refuses, so a
    // package of its own has it.
    const root = mkdtempSync(path.join(tmpdir(), "reference-"));
    mkdirSync(path.join(root, "kit/dist"), { recursive: true });
    mkdirSync(path.join(root, "kit/src"), { recursive: true });
    writeFileSync(
      path.join(root, "kit/dist/Mod.d.ts"),
      "/**\n * A player.\n *\n * @category Services\n */\nexport interface Player {\n    readonly play: () => void;\n    /** @internal */\n    readonly _flush: () => void;\n}\n"
    );
    writeFileSync(path.join(root, "kit/src/Mod.ts"), "export {};\n");
    const player =
      readModule(root, "kit", "kit", "Mod", "kit/src/Mod.ts")
        .exports.find((item) => item.name === "Player")
        ?.parts.map((part) => part.signature)
        .join("\n") ?? "";
    expect(player).toContain("readonly play:");
    expect(player).not.toMatch(/_flush|@internal/u);
  });

  it("leaves out an @internal member that a symbol of the module keys, which only carries types", () => {
    const root = mkdtempSync(path.join(tmpdir(), "reference-"));
    mkdirSync(path.join(root, "kit/dist"), { recursive: true });
    mkdirSync(path.join(root, "kit/src"), { recursive: true });
    writeFileSync(
      path.join(root, "kit/dist/Mod.d.ts"),
      "declare const Types: unique symbol;\ndeclare const Brand: unique symbol;\n/**\n * A plugin.\n *\n * @category Models\n */\nexport interface Plugin<out E = never> {\n    readonly name: string;\n    /** @internal Holds no value. It carries the plugin's types. */\n    readonly [Types]?: {\n        readonly E: E;\n    };\n}\n/**\n * An id.\n *\n * @category Models\n */\nexport type Id = {\n    readonly [Brand]: true;\n};\nexport {};\n"
    );
    writeFileSync(path.join(root, "kit/src/Mod.ts"), "export {};\n");
    const signatureIn = (name: string) =>
      readModule(root, "kit", "kit", "Mod", "kit/src/Mod.ts")
        .exports.find((item) => item.name === name)
        ?.parts.map((part) => part.signature)
        .join("\n") ?? "";
    expect(signatureIn("Plugin")).toBe(
      "interface Plugin<out E = never> {\n    readonly name: string;\n}"
    );
    expect(signatureIn("Id")).toContain("readonly [Brand]: true;");
  });

  it("shows the members of a class that a base factory makes", () => {
    const actions = signatureOf("Action", "Actions");
    expect(actions).not.toContain("Actions_base");
    expect(actions).toContain("readonly enqueue:");
    expect(actions).toContain("readonly handles: (action: Any) => boolean;");
  });

  it("starts with the module's comment and how to import it", () => {
    const page = renderModule(readSound(), "https://github.com/o/r", "main");
    expect(page.startsWith("Sound plays cues")).toBe(true);
    expect(page).toContain('import * as Sound from "arcadekit/Sound"');
    const audio = renderModule(
      readModule(
        REPO_ROOT,
        "packages/arcadekit",
        "arcadekit",
        "Browser/Audio",
        "packages/arcadekit/src/Browser/Audio.ts"
      ),
      "https://github.com/o/r",
      "main"
    );
    expect(audio).toContain(
      'import { Audio } from "arcadekit/Browser"\n// or\nimport * as Audio from "arcadekit/Browser/Audio"'
    );
    expect(page).toContain("## Constructors\n\n### clip");
  });

  it("imports a module under another name where its own is taken in the files that import it", () => {
    const rooms = renderModule(
      readModule(
        REPO_ROOT,
        "packages/net",
        "@arcadekit/net",
        "Relay/Cloudflare",
        "packages/net/src/Relay/Cloudflare.ts"
      ),
      "https://github.com/o/r",
      "main"
    );
    expect(rooms).toContain(
      'import * as CF from "@arcadekit/net/Relay/Cloudflare"'
    );
    expect(rooms).not.toContain(
      'import * as Cloudflare from "@arcadekit/net/Relay/Cloudflare"'
    );
  });

  it("lists the categories in their order", () => {
    const page = renderModule(readSound(), "https://github.com/o/r", "main");
    const at = (heading: string) => page.indexOf(`\n## ${heading}\n`);
    expect(at("Constructors")).toBeGreaterThan(-1);
    expect(at("Constructors")).toBeLessThan(at("Models"));
    expect(at("Models")).toBeLessThan(at("Services"));
    expect(at("Services")).toBeLessThan(at("Testing"));
  });

  it("links each export to where it is written", () => {
    const page = renderModule(readSound(), "https://github.com/o/r", "main");
    expect(page).toContain(
      "https://github.com/o/r/blob/main/packages/arcadekit/src/Sound.ts#L"
    );
  });
});
