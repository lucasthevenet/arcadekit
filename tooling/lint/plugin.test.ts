import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import plugin from "./plugin.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const outside = `import { HashMap } from "effect";
import * as HashSet from "effect/HashSet";
let n = 0;
const cache = new Map();
const list = [];
const obj = { a: { b: 0 } };
`;

const kinds = {
  "System.tick": (body: string) =>
    `System.tick("Move", function* () {\n${body}\n});`,
  "State.onEnter": (body: string) =>
    `State.onEnter(Phase, "play", "Enter", function* () {\n${body}\n});`,
  "State.onExit": (body: string) =>
    `State.onExit(Phase, "play", "Exit", function* () {\n${body}\n});`,
  "Action.handler": (body: string) =>
    `Action.handler(Go, function* (payload) {\n${body}\n});`,
  "Plugin.make's setup": (body: string) =>
    `Plugin.make("P", { setup: Effect.gen(function* () {\n${body}\n}) });`,
};

const changesOutside = [
  "n++;",
  "n += 1;",
  "n = 2;",
  "cache.set(1, 2);",
  "list.push(1);",
  "obj.a.b = 1;",
  "delete obj.a;",
  "const later = () => { n++; };",
  "Object.assign(obj, { a: 1 });",
  "Reflect.deleteProperty(obj.a, 'b');",
  "[obj.a] = [1];",
  "for (obj.a of list) {}",
];

const changesNothingOutside = [
  "let m = 0; m++; const own = []; own.push(1);",
  "const later = () => { let k = 0; k++; const own = new Map(); own.set(1, 2); };",
  "const map = HashMap.set(HashMap.empty(), 1, 2); HashSet.add(HashSet.empty(), 1);",
  "const read = cache.get(1) + list.length + obj.a.b + n;",
  "const copy = Object.assign({}, obj, cache); const keys = Object.keys(obj);",
];

new RuleTester().run("no-outside-state", plugin.rules["no-outside-state"], {
  valid: [
    ...Object.entries(kinds).flatMap(([kind, wrap]) =>
      changesNothingOutside.map((body: string) => ({
        name: `${kind}: ${body}`,
        code: outside + wrap(body),
      }))
    ),
    {
      name: "an action's handler changes its payload",
      code: outside + kinds["Action.handler"]("payload = 1; payload.x = 1;"),
    },
    {
      name: "code that is not the tick's changes what is outside it",
      code: `${outside}function plain() {\n${changesOutside.join("\n")}\n}\nEffect.gen(function* () { n++; list.push(1); });`,
    },
  ],
  invalid: Object.entries(kinds).flatMap(([kind, wrap]) =>
    changesOutside.map((body: string) => ({
      name: `${kind}: ${body}`,
      code: outside + wrap(body),
      errors: [
        {
          message:
            /^This changes (n|cache|list|obj), which is declared outside the code of the tick/u,
        },
      ],
    }))
  ),
});

const between = {
  "System.frame": (body: string) =>
    `System.frame("Draw", function* () {\n${body}\n});`,
  "System.input": (body: string) =>
    `System.input("Listen", function* () {\n${body}\n});`,
};

new RuleTester().run(
  "no-outside-state, between ticks",
  plugin.rules["no-outside-state"],
  {
    valid: Object.entries(between).flatMap(([kind, wrap]) =>
      [
        // Drawing changes what is outside the game, which is what a frame is for.
        "context.fillRect(0, 0, n, n); camera.position.set(0, 0, n);",
        "let m = 0; m++; const kept = yield* System.Kept(Kept); kept.angle += 1;",
      ].map((body) => ({
        name: `${kind}: ${body}`,
        code: outside + wrap(body),
      }))
    ),
    invalid: Object.entries(between).flatMap(([kind, wrap]) =>
      ["n++;", "n += 1;", "n = 2;"].map((body) => ({
        name: `${kind}: ${body}`,
        code: outside + wrap(body),
        errors: [
          {
            message:
              /^This sets n, a variable declared outside the frame or input system it is in: every app of the game shares it.*in a System\.local.*then \(yield\* System\.Kept\(Kept\)\)\.n in the system\.$/u,
          },
        ],
      }))
    ),
  }
);

/** A module that makes `state`, and what a frame or an input system changes of it. */
const changesTheModules = [
  ["const state = { count: 0 };", "state.count += 1;"],
  ["let state = { count: 0 };", "state.count++;"],
  ["const state = { list: [] };", "state.list[0] = 1;"],
  ["const state = { list: [] };", "state.list.push(1);"],
  ["const state = { key: 1 };", "delete state.key;"],
  ["const state = [];", "state.splice(0, 1);"],
  ["const state = new Array(4);", "state.fill(0);"],
  ["const state = new Map();", "state.set(1, 2);"],
  ["const state = new Set();", "state.add(1);"],
  ["const state = new Object();", "state.key = 1;"],
  ["const state = {} as Record<string, number>;", "state.key = 1;"],
  ["const state = new Map() satisfies Kept;", "state.clear();"],
  ["const state = { count: 0 };", "Object.assign(state, { count: 1 });"],
  ["const state = { count: 0 };", `Reflect.set(state, "count", 1);`],
  ["const state = { a: 0, b: 0 };", "let b = 0; [state.a, b] = [1, 2];"],
  ["const state = { count: 0 };", "({ count: state.count } = { count: 1 });"],
  ["const state = { key: '' };", "for (state.key of ['a']) {}"],
  ["let state: { count: number } | undefined;", "state!.count += 1;"],
  ["const state = { count: 0 };", "(state as { count: number }).count += 1;"],
  // What a function or a class makes at the top is made once too, and a
  // change syntax is sure of, unlike a method's name, changes it.
  ["const state = new Tracker();", "state.count += 1;"],
  ["const state = new Camera();", "state.zoom = 2;"],
  ["const state = make();", "delete state.key;"],
  [
    `const state = document.querySelector("#hud") as HTMLElement;`,
    "state.textContent = 'shown';",
  ],
  ["class state { static count = 0; }", "state.count += 1;"],
] as const;

/** The same changes to what syntax can't tell is the module's, and what reads and changes nothing. */
const changesNoneOfTheModules = [
  [
    `import { state } from "a-package";`,
    "state.count += 1; state.list.push(1);",
  ],
  // A method's name says what it does to an array, a map or a set alone:
  // a vector's `set` changes it, a persistent list's `push` makes another.
  [
    "const state = new Camera();",
    "state.position.set(0, 0, 1); state.lookAt(0, 0, 0);",
  ],
  ["const state = make();", "state.add(1); state.set(1, 2);"],
  [
    "const state = { count: 0 }; const Reflect = { set: (..._: unknown[]) => true };",
    `Reflect.set(state, "count", 1);`,
  ],
  // Each app's entry is under the app's own object, and goes with it.
  [
    "const state = new WeakMap();",
    "const player = yield* Player; state.set(player, 1); state.delete(player);",
  ],
  [
    "const state = { count: 0, list: [], seen: new Set() };",
    "const shown = state.count + state.list.map(String).length; state.list.slice().sort(); state.seen.has(1); const copy = Object.assign({}, state);",
  ],
] as const;

new RuleTester({
  languageOptions: { sourceType: "module", parserOptions: { lang: "ts" } },
}).run(
  "no-outside-state, an object of the module",
  plugin.rules["no-outside-state"],
  {
    valid: Object.entries(between).flatMap(([kind, wrap]) => [
      ...changesNoneOfTheModules.map(([made, body]) => ({
        name: `${kind}: ${made} ${body}`,
        code: `${made}\n${wrap(body)}`,
      })),
      {
        name: `${kind}: an object a function makes for the system it returns`,
        code: `const draws = () => {\nconst state = { count: 0 };\nreturn ${wrap("state.count += 1;")}\n};`,
      },
      // A function may make a system for each app, as a benchmark does.
      {
        name: `${kind}: an object handed to a function that makes the system`,
        code: `const draws = (state: { count: number }) => ${wrap("state.count += 1;")}`,
      },
      {
        name: `${kind}: what it draws on, from a service, and what it keeps, in a System.local`,
        code: `import { Three } from "@arcadekit/three";
class Screen {}
const Kept = System.local(() => ({ angle: 0 }));
const aim = (camera: Camera, angle: number) => {
camera.zoom = 2;
camera.position.set(0, 0, angle);
};
${wrap(`const { canvas } = yield* Screen;
canvas.fillStyle = "red";
canvas.width = 2;
const { camera } = yield* Three.Scene;
const kept = yield* System.Kept(Kept);
kept.angle += 1;
Object.assign(kept, { angle: 0 });
aim(camera, kept.angle);`)}`,
      },
    ]),
    invalid: Object.entries(between).flatMap(([kind, wrap]) =>
      changesTheModules.map(([made, body]) => ({
        name: `${kind}: ${made} ${body}`,
        code: `${made}\n${wrap(body)}`,
        errors: [
          {
            message:
              /^This changes state, an object its module makes once, from a frame or an input system: every app of the game shares it.*const Kept = System\.local\(\(\) => \.\.\.\).*then const state = yield\* System\.Kept\(Kept\) in the system\./u,
          },
        ],
      }))
    ),
  }
);

const changesTheModule =
  /^This changes state, an object its module makes once, from a frame or an input system: every app of the game shares it.*then const state = yield\* System\.Kept\(Kept\) in the system\./u;

new RuleTester({
  languageOptions: { sourceType: "module", parserOptions: { lang: "ts" } },
}).run(
  "no-outside-state, code given by name or called",
  plugin.rules["no-outside-state"],
  {
    valid: Object.entries(between).flatMap(([kind, wrap]) => [
      {
        name: `${kind}: a function it calls changes what it is handed`,
        code: `const Kept = System.local(() => ({ x: 0, list: [] }));
const fit = (view: { x: number; list: number[] }) => {
view.x = 1;
view.list.push(1);
};
${wrap("fit(yield* System.Kept(Kept));")}`,
      },
      {
        name: `${kind}: code given by name changes what it got with yield*`,
        code: `const Kept = System.local(() => ({ x: 0 }));
function* draw() {
const kept = yield* System.Kept(Kept);
kept.x = 1;
}
${kind}("Draw", draw);`,
      },
    ]),
    invalid: Object.entries(between).flatMap(([kind, wrap]) => [
      {
        name: `${kind}: a generator given by name`,
        code: `const state = { count: 0 };
function* draw() {
state.count += 1;
}
${kind}("Draw", draw);`,
        errors: [{ message: changesTheModule }],
      },
      {
        name: `${kind}: a function expression given by name`,
        code: `let n = 0;
const draw = function* () {
n++;
};
${kind}("Draw", draw);`,
        errors: [
          {
            message:
              /^This sets n, a variable declared outside the frame or input system it is in: every app of the game shares it/u,
          },
        ],
      },
      {
        name: `${kind}: a function it calls`,
        code: `const state = { list: [] as number[] };
const bump = () => {
state.list.push(1);
};
${wrap("bump();")}`,
        errors: [
          {
            message:
              /^This changes state, an object its module makes once, from bump, which a frame or an input system calls: every app of the game shares it/u,
          },
        ],
      },
      {
        name: `${kind}: a function that a function it calls calls`,
        code: `let n = 0;
function count() {
n += 1;
}
function* step() {
count();
}
${wrap("yield* step();")}`,
        errors: [
          {
            message:
              /^This sets n, a variable declared outside count, which a frame or an input system calls: every app of the game shares it/u,
          },
        ],
      },
      {
        name: `${kind}: a function two systems call, once`,
        code: `const state = { count: 0 };
const bump = () => {
state.count += 1;
};
${wrap("bump();")}
${wrap("bump();")}`,
        errors: [{ message: /^This changes state.* from bump, which/u }],
      },
    ]),
  }
);

new RuleTester().run("id-casts", plugin.rules["id-casts"], {
  valid: [
    {
      name: "an id from the world, and a number that is no id",
      code: "const entity = world.spawn(); const n = 3 as number; const kept: Entity.Ref = entity;",
      filename: "game.ts",
    },
  ],
  invalid: [
    "n as Entity",
    "n as unknown as Entity",
    "ref as Entity.Ref",
    "ids as Entity[]",
    "spawned as Spawned",
    "column as EntityColumn",
    "<Entity>n",
    "schema as unknown as Schema.Codec<Entity, number>",
  ]
    .map((cast) => ({
      name: cast,
      code: `const id = ${cast};`,
      filename: "game.ts",
      errors: [{ message: /^This asserts that a value is an entity's id/u }],
    }))
    .concat({
      name: "an empty list of ids, which is given its type instead",
      code: `const Party = View.define("game/Party", [] as Entity[]);`,
      filename: "game.ts",
      errors: [
        {
          message:
            /given its type instead: View\.define<readonly Entity\[\]>\(name, \[\]\)\.$/u,
        },
      ],
    }),
});

new RuleTester().run(
  "no-member-only-for-a-type",
  plugin.rules["no-member-only-for-a-type"],
  {
    valid: [
      {
        name: "a carrier under a symbol, a brand, and an optional member that holds a value",
        code: `declare const Types: unique symbol;
interface Field<T, C> { readonly kind: string; readonly initial?: T; readonly [Types]?: C }
interface Term { readonly _reads: true }
class World { _watched = 0 }`,
        filename: "field.ts",
      },
    ],
    invalid: [
      "interface Field<T, C> { readonly _C?: C }",
      "type Component<R> = { readonly _requires?: readonly [R] }",
    ].map((code) => ({
      name: code,
      code,
      filename: "field.ts",
      errors: [
        {
          message:
            /^_\w+ holds no value and only carries a type.* as Plugin\.Plugin keeps its types under \[Types\]\.$/u,
        },
      ],
    })),
  }
);

new RuleTester().run("no-run-in-tests", plugin.rules["no-run-in-tests"], {
  valid: [
    {
      name: "a test that is an Effect yields what it runs",
      code: `it.effect("ticks", () => Effect.gen(function* () { const app = yield* App.make(Game); yield* app.tick(1); }));`,
    },
    {
      name: "a fiber started on a scheduler of its own",
      code: `const fiber = Effect.runFork(busy, { scheduler });`,
    },
  ],
  invalid: [
    "Effect.runSync(App.make(Game));",
    "await Effect.runPromise(App.make(Game));",
    "const exit = Effect.runSyncExit(Save.make(app));",
    "const exit = await Effect.runPromiseExit(load);",
    "Effect.runSyncWith(services)(app.read(World));",
    "Effect.gen(function* () {}).pipe(Effect.runSync);",
  ].map((code) => ({
    name: code,
    code,
    errors: [
      {
        message:
          /runs an Effect by hand\. A test is an Effect itself: write it with it\.effect.* A helper of a test returns the effect for the test to yield\*\.$/u,
      },
    ],
  })),
});

const inTest = (body: string) =>
  `it.effect("refuses", () => Effect.gen(function* () {\n${body}\n}));`;

new RuleTester().run("no-dropped-exit", plugin.rules["no-dropped-exit"], {
  valid: [
    "expect(yield* Effect.exit(app.dispatch(Go))).toEqual(Exit.fail(Refused.make({})));",
    "const exit = yield* Effect.exit(app.dispatch(Go));",
    "refused.push(yield* Effect.exit(app.dispatch(Go)));",
    "yield* app.dispatch(Go);",
    "yield* Effect.ignore(app.dispatch(Go));",
  ].map((body) => ({ name: body, code: inTest(body) })),
  invalid: [
    "yield* Effect.exit(app.dispatch(Go));",
    "void (yield* Effect.exit(app.dispatch(Go)));",
    "for (const go of goes) {\n  yield* Effect.exit(app.dispatch(go));\n}",
  ].map((body) => ({
    name: body,
    code: inTest(body),
    errors: [
      {
        message:
          /^This drops the exit of Effect\.exit, so the test passes whether the effect succeeded, failed or died\./u,
      },
    ],
  })),
});

const forking = (body: string) =>
  `const run = Effect.runForkWith(context);\nconst runSync = Effect.runSyncWith(context);\n${body}`;

new RuleTester().run("no-dropped-fiber", plugin.rules["no-dropped-fiber"], {
  valid: [
    "button.onclick = () => runSync(Save.write(slot, save));",
    "button.onclick = () => Effect.runPromiseWith(context)(Save.write(slot, save));",
    "const fiber = run(load);",
    "const fiber = Effect.runFork(busy, { scheduler });",
    "fibers.push(run(load));",
    "Fiber.runIn(run(load), scope);",
    "const start = () => run(load);",
    "const watch = () => {\n  return Effect.runFork(load);\n};",
    "const made = Effect.runForkWith(context)(span).pollUnsafe();",
    "const fiber = load.pipe(Effect.runFork);",
    "const kept = done ? run(load) : undefined;",
    "{\n  const run = (effect) => effect;\n  button.onclick = () => run(load);\n}",
  ].map((body) => ({ name: body, code: forking(body) })),
  invalid: [
    "run(Save.write(slot, save));",
    "void run(load);",
    "Effect.runFork(player.pause);",
    "Effect.runForkWith(context)(load);",
    "load.pipe(Effect.runFork);",
    "load.pipe(run);",
    "button.onclick = () => run(Save.write(slot, save));",
    "button.onclick = () => Effect.runFork(player.seek(10));",
    'button.addEventListener("click", () => run(load));',
    "slider.oninput = () => { run(Setting.set(Volume, 1)); };",
    "button.onclick = () => ready && run(load);",
    "const runFork = Effect.runFork;\nrunFork(load);",
  ].map((body) => ({
    name: body,
    code: forking(body),
    errors: [
      {
        message:
          /^This drops the fiber that Effect\.runFork or Effect\.runForkWith returns, so what the effect fails with is lost: .* Where the effect finishes at once, as a page's own store does, run it with Effect\.runSyncWith\(context\).* Where it may wait, run it with Effect\.runPromiseWith\(context\)/u,
      },
    ],
  })),
});

/**
 * A workspace on disk, as the rules that read the packages read one: `packages/kit`, whose
 * entries are `src/index.ts` and `src/Mod.ts`, and `packages/other`, which imports it.
 */
const workspace = (files: Record<string, string>): string => {
  const cwd = mkdtempSync(join(tmpdir(), "workspace-"));
  const all: Record<string, string> = {
    "packages/kit/package.json": JSON.stringify({
      name: "kit",
      exports: {
        ".": { source: "./src/index.ts" },
        "./Mod": { source: "./src/Mod.ts" },
      },
    }),
    "packages/other/package.json": JSON.stringify({
      name: "other",
      exports: { ".": { source: "./src/index.ts" } },
    }),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  }
  return cwd;
};

/** The case that lints `file` of a workspace of `files`. */
const linting = (
  name: string,
  files: Record<string, string>,
  file: string
): { name: string; cwd: string; filename: string; code: string } => {
  const cwd = workspace(files);
  return { name, cwd, filename: join(cwd, file), code: files[file]! };
};

const arcadekit = (file: string) => `packages/arcadekit/src/${file}`;

/** A workspace whose package arcadekit gives `src/Replay.ts`, beside a file that is no entry. */
const replaying = (name: string, file: string, code: string) =>
  linting(
    name,
    {
      "packages/arcadekit/package.json": JSON.stringify({
        name: "arcadekit",
        exports: {
          ".": { source: "./src/index.ts" },
          "./Replay": { source: "./src/Replay.ts" },
        },
      }),
      "packages/arcadekit/src/ReplayLayout.ts": "export const Layout = 0;\n",
      [file]: code,
    },
    file
  );

/** The modules of a game that its frame and input systems import. */
const hudModules = {
  "examples/game/src/hud.ts": `export const hud = { shown: 0 };
export const seen = new Set<number>();
export const tracker = new Tracker();
const kept = { count: 0 };
export { kept as counted };
export default { shown: 0 };
export class Screen {}
export const Grid = { set: (..._: unknown[]) => undefined };
`,
  "examples/game/src/index.ts": `export { hud as shown } from "./hud.ts";
export * from "./hud.ts";
`,
  "examples/game/src/again.ts": `import { hud } from "./hud.ts";
export { hud };
`,
  "examples/game/src/round.ts": `export * from "./round.ts";
`,
};

/** The case that lints examples/game/src/game.ts, which imports the modules of `hudModules`. */
const importing = (
  name: string,
  imports: string,
  body: string,
  wrap: (body: string) => string
) =>
  linting(
    name,
    { ...hudModules, "examples/game/src/game.ts": `${imports}\n${wrap(body)}` },
    "examples/game/src/game.ts"
  );

new RuleTester({
  languageOptions: { sourceType: "module", parserOptions: { lang: "ts" } },
}).run(
  "no-outside-state, an object another module of the game makes",
  plugin.rules["no-outside-state"],
  {
    valid: Object.entries(between).flatMap(([kind, wrap]) =>
      [
        [`import { tracker } from "./hud.ts";`, "tracker.add(1);"],
        [
          `import * as Hud from "./hud.ts";`,
          "Hud.set(1); const shown = Hud.hud.shown;",
        ],
        [
          `import { Screen } from "./hud.ts";`,
          "const { canvas } = yield* Screen; canvas.width = 2;",
        ],
        [`import { hud } from "./round.ts";`, "hud.shown += 1;"],
        [`import { Grid } from "./hud.ts";`, "Grid.set(1, 2);"],
      ].map(([imports, body]) =>
        importing(`${kind}: ${imports} ${body}`, imports!, body!, wrap)
      )
    ),
    invalid: Object.entries(between).flatMap(([kind, wrap]) =>
      [
        [`import { hud } from "./hud.ts";`, "hud.shown += 1;", "hud"],
        [`import { hud as shown } from "./hud.ts";`, "shown.shown++;", "shown"],
        [`import { seen } from "./hud.ts";`, "seen.add(1);", "seen"],
        [
          `import { tracker } from "./hud.ts";`,
          "tracker.count += 1;",
          "tracker",
        ],
        [
          `import { counted } from "./hud.ts";`,
          "counted.count = 1;",
          "counted",
        ],
        [`import hud from "./hud.ts";`, "hud.shown = 1;", "hud"],
        [`import * as Hud from "./hud.ts";`, "Hud.hud.shown += 1;", "Hud.hud"],
        [`import { shown } from "./index.ts";`, "shown.shown = 1;", "shown"],
        [`import { seen } from "./index.ts";`, "seen.clear();", "seen"],
        [
          `import { hud } from "./again.ts";`,
          "Object.assign(hud, { shown: 1 });",
          "hud",
        ],
      ].map(([imports, body, name]) => ({
        ...importing(`${kind}: ${imports} ${body}`, imports!, body!, wrap),
        errors: [
          {
            message: new RegExp(
              `^This changes ${name!.replace(".", String.raw`\.`)}, an object its module makes once, from a frame or an input system: every app of the game shares it`,
              "u"
            ),
          },
        ],
      }))
    ),
  }
);

new RuleTester().run("entry-imports", plugin.rules["entry-imports"], {
  valid: [
    {
      name: "arcadekit/Browser imports its modules",
      filename: arcadekit("Browser/index.ts"),
      code: `export * as Audio from "./Audio";\nexport * as Browser from "./Browser";`,
    },
    {
      name: "arcadekit/Browser/Browser imports its folder and the browser platform",
      filename: arcadekit("Browser/Browser.ts"),
      code: `import * as page from "./page";\nimport * as BrowserRuntime from "@effect/platform-browser/BrowserRuntime";`,
    },
    {
      name: "a file of src/Browser/ imports the game's modules, its folder and the browser platform",
      filename: arcadekit("Browser/webAudio.ts"),
      code: `import * as Sound from "../Sound";\nimport { describe } from "./decode";\nimport * as BrowserRuntime from "@effect/platform-browser/BrowserRuntime";`,
    },
    replaying(
      "a source of @arcadekit/three imports arcadekit by its entries",
      "packages/three/src/Scene.ts",
      `import * as Replay from "arcadekit/Replay";\nimport { App } from "arcadekit";\nimport * as THREE from "three";`
    ),
    replaying(
      "an example imports arcadekit by its entries, and its own files",
      "examples/game/src/main.ts",
      `import * as Replay from "arcadekit/Replay";\nimport { App } from "arcadekit";\nimport { layout } from "./layout.ts";`
    ),
  ],
  invalid: [
    ...["packages/three/src/Scene.ts", "examples/game/src/main.ts"].map(
      (file) => ({
        ...replaying(
          `${file} imports a file of arcadekit that no entry is`,
          file,
          `import { Layout } from "arcadekit/ReplayLayout";`
        ),
        errors: [
          {
            message:
              /must not import "arcadekit\/ReplayLayout": the exports of arcadekit's package\.json name no such entry/u,
          },
        ],
      })
    ),
    {
      name: "another entry imports arcadekit/Browser/Browser",
      filename: arcadekit("Input.ts"),
      code: `import * as Browser from "./Browser/Browser";`,
      errors: 1,
    },
    {
      name: "another entry imports a file of src/Browser/",
      filename: arcadekit("Input.ts"),
      code: `import { listen } from "./Browser/devices";`,
      errors: 1,
    },
    {
      name: "a file of src/Browser/ imports a package arcadekit/Browser may not",
      filename: arcadekit("Browser/webAudio.ts"),
      code: `import * as THREE from "three";`,
      errors: 1,
    },
  ],
});

new RuleTester().run("no-page", plugin.rules["no-page"], {
  valid: [
    {
      name: "arcadekit/Browser/Browser names what only a page has",
      filename: arcadekit("Browser/Browser.ts"),
      code: "const base = document.baseURI;",
    },
    {
      name: "a file of src/Browser/ names what only a page has",
      filename: arcadekit("Browser/devices.ts"),
      code: "const pads = navigator.getGamepads();",
    },
  ],
  invalid: [
    {
      name: "a file behind another entry names what only a page has",
      filename: arcadekit("Input.ts"),
      code: "const pads = navigator.getGamepads();",
      errors: 1,
    },
  ],
});

/** A power, and the operator that raises it, as a pattern. */
const powers = [
  ["const max = 2 ** 32 - 1;", String.raw`\*\*`],
  ["const range = 2 ** bits;", String.raw`\*\*`],
  ["const curve = speed ** 1.5;", String.raw`\*\*`],
  ["let n = 2; n **= 3;", String.raw`\*\*=`],
] as const;

new RuleTester().run("no-exponent", plugin.rules["no-exponent"], {
  valid: [
    "const max = 4_294_967_295;",
    "const range = 1 << bits;",
    "const square = x * x;",
    "let n = 1; n *= 2;",
  ].map((code) => ({ name: code, code })),
  invalid: powers.map(([code, operator]) => ({
    name: code,
    code,
    errors: [
      {
        message: new RegExp(
          `^ECMAScript lets each engine round ${operator} its own way, as it does Math\\.pow`,
          "u"
        ),
      },
    ],
  })),
});

const hidden = `/** @internal */
export interface Hidden {
  readonly n: number;
}

/** @internal */
export const helper = (n: number): number => n + 1;
`;

new RuleTester().run("no-unused-internal", plugin.rules["no-unused-internal"], {
  valid: [
    linting(
      "a module uses an @internal export in its code, not in its signatures",
      {
        "packages/kit/src/Util/impl.ts": hidden,
        "packages/kit/src/Mod.ts": `import type { Hidden } from "./Util/impl";
import * as impl from "./Util/impl";

/** Public. */
export const next = (n: number): number => {
  const kept: Hidden = { n: impl.helper(n) };
  return kept.n;
};
`,
      },
      "packages/kit/src/Mod.ts"
    ),
    linting(
      "an @internal export that a source uses",
      {
        "packages/kit/src/Util/impl.ts": hidden,
        "packages/kit/src/Mod.ts": `import { helper } from "./Util/impl";
import type { Hidden } from "./Util/impl";

/** Public. */
export const next = (n: number): number => helper(({ n } satisfies Hidden).n);
`,
      },
      "packages/kit/src/Util/impl.ts"
    ),
    linting(
      "a public signature names a public export of a file that is no entry",
      {
        "packages/kit/src/Util/impl.ts": `/** Public. */
export interface Shown {
  readonly n: number;
}
`,
        "packages/kit/src/Mod.ts": `import type { Shown } from "./Util/impl";

/** Public. */
export const read = (shown: Shown): number => shown.n;
`,
      },
      "packages/kit/src/Mod.ts"
    ),
    linting(
      "an @internal member, and a private one, name an @internal export",
      {
        "packages/kit/package.json": JSON.stringify({
          name: "kit",
          exports: { ".": { source: "./src/index.ts" } },
        }),
        "packages/kit/src/index.ts": `export { Holder } from "./Mod";\nexport type { Shown } from "./Mod";\n`,
        "packages/kit/src/Util/impl.ts": hidden,
        "packages/kit/src/Mod.ts": `import type { Hidden } from "./Util/impl";

/** Public. */
export interface Shown {
  /** @internal */
  readonly hidden: Hidden;
}

/** Public. */
export class Holder {
  private readonly kept: Hidden = { n: 0 };
  /** @internal */
  read(hidden: Hidden): number {
    return hidden.n + this.kept.n;
  }
}
`,
      },
      "packages/kit/src/Mod.ts"
    ),
    linting(
      "a public module exports all of a public module, @internal exports and all",
      {
        "packages/kit/src/Mod.ts": `/** Public. */\nexport const one = helper(0);\n\n/** @internal */\nexport const helper = (n: number): number => n + 1;\n`,
        "packages/kit/src/index.ts": `export * from "./Mod";\nexport * as Mod from "./Mod";\n`,
      },
      "packages/kit/src/index.ts"
    ),
    linting(
      "an entry's own file declares an @internal export that it uses",
      {
        "packages/kit/package.json": JSON.stringify({
          name: "kit",
          exports: { "./Mod": { source: "./src/Mod.ts" } },
        }),
        "packages/kit/src/Mod.ts": `/** Public. */\nexport const one = helper(0);\n\n/** @internal */\nexport const helper = (n: number): number => n + 1;\n`,
      },
      "packages/kit/src/Mod.ts"
    ),
    ...[
      "export interface Shown<A> {\n  /** @internal */\n  readonly [Types]?: A;\n}",
      "export class Shown<A> {\n  /** @internal */\n  declare readonly [Types]: A;\n}",
    ].map((declaration) =>
      linting(
        `a public export of an entry's own file has an @internal member keyed by a symbol the file doesn't export: ${declaration}`,
        {
          "packages/kit/package.json": JSON.stringify({
            name: "kit",
            exports: { "./Mod": { source: "./src/Mod.ts" } },
          }),
          "packages/kit/src/Mod.ts": `declare const Types: unique symbol;\n\n/** Public. */\n${declaration}\n`,
        },
        "packages/kit/src/Mod.ts"
      )
    ),
    ...["packages/kit/src/ModParts.ts", "packages/kit/src/Mod/Loop.ts"].map(
      (file) =>
        linting(
          `a PascalCase file that no entry is and none re-exports from names an @internal export in a signature: ${file}`,
          {
            "packages/kit/src/Util/impl.ts": hidden,
            [file]: `import type { Hidden } from "${file.includes("/Mod/") ? "../" : "./"}Util/impl";\n\n/** Public. */\nexport const read = (hidden: Hidden): number => hidden.n;\n`,
            "packages/kit/src/Mod.ts": `import { read } from "./${file.slice("packages/kit/src/".length, -".ts".length)}";\n\n/** Public. */\nexport const n = read({ n: 0 });\n`,
          },
          file
        )
    ),
  ],
  invalid: [
    ...[
      [
        `export { read } from "./core/table";`,
        "export const read = (hidden: Hidden): number => hidden.n;",
      ],
      [
        `export type { Kept } from "./core/table";`,
        "export type Kept = Hidden;",
      ],
    ].map(([reexport, declaration]) => ({
      ...linting(
        `a file that an entry re-exports names from is public: ${reexport}`,
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/core/table.ts": `import type { Hidden } from "../Util/impl";\n\n/** Public. */\n${declaration}\n`,
          "packages/kit/src/index.ts": `${reexport}\n`,
        },
        "packages/kit/src/core/table.ts"
      ),
      errors: [
        {
          message: /^Hidden is @internal, but this public signature names it/u,
        },
      ],
    })),
    {
      ...linting(
        "a public module exports all of a PascalCase file that no entry is, which has @internal exports",
        {
          "packages/kit/src/ModParts.ts": hidden,
          "packages/kit/src/index.ts": `export * from "./ModParts";\n`,
        },
        "packages/kit/src/index.ts"
      ),
      errors: [
        {
          message:
            /^src\/ModParts\.ts has @internal exports, so a public module must not export all of it/u,
        },
      ],
    },
    {
      ...linting(
        "a public export of an entry's own file has an @internal member keyed by a symbol the file exports",
        {
          "packages/kit/package.json": JSON.stringify({
            name: "kit",
            exports: { "./Mod": { source: "./src/Mod.ts" } },
          }),
          "packages/kit/src/Mod.ts": `/** Public. */\nexport declare const Types: unique symbol;\n\n/** Public. */\nexport interface Shown<A> {\n  /** @internal */\n  readonly [Types]?: A;\n}\n`,
        },
        "packages/kit/src/Mod.ts"
      ),
      errors: [
        {
          message:
            /^Types is @internal, but it is a member of a public export of the entry src\/Mod\.ts/u,
        },
      ],
    },
    ...[
      "export const read = (hidden: Hidden): number => hidden.n;",
      "export function read(hidden: Hidden): number {\n  return hidden.n;\n}",
      "export const read: (hidden: Hidden) => number = (hidden) => hidden.n;",
      "export const make = (): Hidden => ({ n: 0 });",
      "export type Of<A extends Hidden> = A;",
      "export interface Wrapped {\n  readonly hidden: Hidden;\n}",
      "export interface More extends Hidden {}",
      "export class Holder {\n  read(hidden: Hidden): number {\n    return hidden.n;\n  }\n}",
      "export class Holder {\n  readonly kept: Hidden = { n: 0 };\n}",
    ].map((declaration) => ({
      ...linting(
        `a public signature names an @internal export: ${declaration}`,
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/Mod.ts": `import type { Hidden } from "./Util/impl";

/** Public. */
${declaration}
`,
        },
        "packages/kit/src/Mod.ts"
      ),
      errors: [
        {
          message: /^Hidden is @internal, but this public signature names it/u,
        },
      ],
    })),
    {
      ...linting(
        "a public signature names an @internal export through its namespace",
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/Mod.ts": `import * as impl from "./Util/impl";

/** Public. */
export type Kept = impl.Hidden;
`,
        },
        "packages/kit/src/Mod.ts"
      ),
      errors: [
        {
          message: /^Hidden is @internal, but this public signature names it/u,
        },
      ],
    },
    {
      ...linting(
        "a public signature names an @internal export of another package",
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/Mod.ts": `import type { Hidden } from "./Util/impl";

/** Public. */
export type Shown = Hidden;
`,
          "packages/other/src/index.ts": `import type { Hidden } from "kit/Util/impl";

/** Public. */
export type Kept = Hidden;
`,
        },
        "packages/other/src/index.ts"
      ),
      errors: [
        {
          message: /^Hidden is @internal, but this public signature names it/u,
        },
      ],
    },
    ...[
      `export { helper } from "./Util/impl";`,
      `import { helper } from "./Util/impl";\nexport { helper };`,
      `export { helper as next } from "./Util/impl";`,
    ].map((reexport) => ({
      ...linting(
        `a public module exports an @internal export again: ${reexport}`,
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/index.ts": `${reexport}\nimport type { Hidden } from "./Util/impl";\nexport const n = ({ n: 0 } satisfies Hidden).n;\n`,
        },
        "packages/kit/src/index.ts"
      ),
      errors: [
        {
          message:
            /^helper is @internal, so a public module must not export it/u,
        },
      ],
    })),
    ...[
      `export * from "./Util/impl";`,
      `export * as Impl from "./Util/impl";`,
    ].map((reexport) => ({
      ...linting(
        `a public module exports all of a module with @internal exports: ${reexport}`,
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/index.ts": `${reexport}\n`,
        },
        "packages/kit/src/index.ts"
      ),
      errors: [
        {
          message:
            /^src\/Util\/impl\.ts has @internal exports, so a public module must not export all of it/u,
        },
      ],
    })),
    {
      ...linting(
        "a public module exports an @internal export as its default",
        {
          "packages/kit/src/Util/impl.ts": hidden,
          "packages/kit/src/index.ts": `import { helper } from "./Util/impl";\nimport type { Hidden } from "./Util/impl";\nexport const n = ({ n: 0 } satisfies Hidden).n;\nexport default helper;\n`,
        },
        "packages/kit/src/index.ts"
      ),
      errors: [
        {
          message:
            /^helper is @internal, so a public module must not export it/u,
        },
      ],
    },
    ...[
      "export interface Shown {\n  /** @internal */\n  readonly hidden: number;\n}",
      "export type Shown = {\n  /** @internal */\n  readonly hidden: number;\n};",
      "export class Shown {\n  /** @internal */\n  hidden(): number {\n    return 0;\n  }\n}",
    ].map((declaration) => ({
      ...linting(
        `a public export of an entry's own file has an @internal member: ${declaration}`,
        {
          "packages/kit/package.json": JSON.stringify({
            name: "kit",
            exports: { "./Mod": { source: "./src/Mod.ts" } },
          }),
          "packages/kit/src/Mod.ts": `/** Public. */\n${declaration}\n`,
        },
        "packages/kit/src/Mod.ts"
      ),
      errors: [
        {
          message:
            /^hidden is @internal, but it is a member of a public export of the entry src\/Mod\.ts/u,
        },
      ],
    })),
    {
      ...linting(
        "an @internal export that no source uses, though a test does",
        {
          "packages/kit/src/Util/impl.ts": `/** @internal */
export const unused = 1;
`,
          "packages/kit/test/Impl.test.ts": `import { unused } from "../src/Util/impl";\nunused;\n`,
        },
        "packages/kit/src/Util/impl.ts"
      ),
      errors: [
        {
          message:
            /^unused is @internal, and no source of the packages uses it/u,
        },
      ],
    },
  ],
});

/** A workspace whose package gives `src/Mod.ts` as `./Mod`, and `src/Part.ts` as `./Part`. */
const named = (name: string, files: Record<string, string>, file: string) =>
  linting(
    name,
    {
      "packages/kit/package.json": JSON.stringify({
        name: "kit",
        exports: {
          "./Mod": { source: "./src/Mod.ts" },
          "./Part": { source: "./src/Part.ts" },
        },
      }),
      ...files,
    },
    file
  );

new RuleTester().run("names", plugin.rules.names, {
  valid: [
    named(
      "a module's main type is its name, and its other types are named for what they are",
      {
        "packages/kit/src/Mod.ts": `export interface Mod {}\nexport interface Reader {}\nexport type Mods = readonly Mod[];\nexport class Modded {}\n`,
      },
      "packages/kit/src/Mod.ts"
    ),
    named(
      "an error's tag is its module's name and its class's together",
      {
        "packages/kit/src/Mod.ts": `import { Data, Schema } from "effect";\nexport class Refused extends Data.TaggedError("ModRefused")<{}> {}\nexport class Unknown extends Schema.TaggedError<Unknown>()("ModUnknown", {}) {}\n`,
      },
      "packages/kit/src/Mod.ts"
    ),
    named(
      "of two modules of one name, the error of the one in a folder is tagged after its folder too",
      {
        "packages/kit/package.json": JSON.stringify({
          name: "kit",
          exports: {
            "./Mod": { source: "./src/Mod.ts" },
            "./Far/Mod": { source: "./src/Far/Mod.ts" },
          },
        }),
        "packages/kit/src/Mod.ts": `import { Data } from "effect";\nexport class Refused extends Data.TaggedError("ModRefused")<{}> {}\n`,
        "packages/kit/src/Far/Mod.ts": `import { Data } from "effect";\nexport class Refused extends Data.TaggedError("FarModRefused")<{}> {}\n`,
      },
      "packages/kit/src/Far/Mod.ts"
    ),
    named(
      "a part's names are read after the module that gives them again",
      {
        "packages/kit/src/Part.ts": `export interface PartShape {}\n`,
        "packages/kit/src/Mod.ts": `export type { PartShape } from "./Part.ts";\n`,
      },
      "packages/kit/src/Part.ts"
    ),
    named(
      "a file that is no entry names its types as it likes",
      { "packages/kit/src/Util/mod.ts": `export interface ModThing {}\n` },
      "packages/kit/src/Util/mod.ts"
    ),
  ],
  invalid: [
    ...[
      "export interface ModReader {}",
      "export type AnyMod = unknown;",
      "export class InvalidMod {}",
    ].map((declaration) => ({
      ...named(
        `a type repeats its module's name: ${declaration}`,
        { "packages/kit/src/Mod.ts": `${declaration}\n` },
        "packages/kit/src/Mod.ts"
      ),
      errors: [
        { message: /repeats Mod, the namespace a game reads it after/u },
      ],
    })),
    {
      ...named(
        "a part's name repeats the module that gives it again",
        {
          "packages/kit/src/Part.ts": `export interface ModShape {}\n`,
          "packages/kit/src/Mod.ts": `export type { ModShape } from "./Part.ts";\n`,
        },
        "packages/kit/src/Part.ts"
      ),
      errors: [{ message: /^ModShape repeats Mod/u }],
    },
    {
      ...named(
        "of two modules of one name, the error of the one in a folder has the other's tag",
        {
          "packages/kit/package.json": JSON.stringify({
            name: "kit",
            exports: {
              "./Mod": { source: "./src/Mod.ts" },
              "./Far/Mod": { source: "./src/Far/Mod.ts" },
            },
          }),
          "packages/kit/src/Mod.ts": `export {};\n`,
          "packages/kit/src/Far/Mod.ts": `import { Data } from "effect";\nexport class Refused extends Data.TaggedError("ModRefused")<{}> {}\n`,
        },
        "packages/kit/src/Far/Mod.ts"
      ),
      errors: [
        {
          message:
            /^Refused's tag is "ModRefused"\. An error's tag is its namespace and its class together, "FarModRefused"/u,
        },
      ],
    },
    ...[
      `export class Refused extends Data.TaggedError("Refused")<{}> {}`,
      `export class Refused extends Schema.TaggedError<Refused>()("PartRefused", {}) {}`,
    ].map((declaration) => ({
      ...named(
        `an error's tag is not its module's name and its class's: ${declaration}`,
        {
          "packages/kit/src/Mod.ts": `import { Data, Schema } from "effect";\n${declaration}\n`,
        },
        "packages/kit/src/Mod.ts"
      ),
      errors: [
        {
          message:
            /^Refused's tag is "\w+"\. An error's tag is its namespace and its class together, "ModRefused"/u,
        },
      ],
    })),
  ],
});

/** A workspace whose package arcadekit gives Event, Save and Query, beside files that are no entry. */
const modules = workspace({
  "packages/arcadekit/package.json": JSON.stringify({
    name: "arcadekit",
    exports: {
      "./Event": { source: "./src/Event.ts" },
      "./Query": { source: "./src/Query.ts" },
      "./Save": { source: "./src/Save.ts" },
    },
  }),
  ...Object.fromEntries(
    [
      "Event.ts",
      "Query.ts",
      "Save.ts",
      "EventBus.ts",
      "App/Loop.ts",
      "Util/system.ts",
    ].map((file) => [arcadekit(file), "export {};\n"])
  ),
});

/** An import that renames what a module of the packages gives, the name, and the name it is given. */
const renamings = [
  [`import { Event as EventDef } from "../Event.ts";`, "Event", "EventDef"],
  [
    `import type { Emitter, Reader as EventReader } from "../Event.ts";`,
    "Reader",
    "EventReader",
  ],
  [`import { Query as Q } from "arcadekit";`, "Query", "Q"],
  [`import { Session as Peer } from "arcadekit/Net";`, "Session", "Peer"],
  [`import { changed as watch } from "arcadekit/Query";`, "changed", "watch"],
  [`import { Sprite as Drawn } from "@arcadekit/three";`, "Sprite", "Drawn"],
] as const;

new RuleTester().run("no-renamed-import", plugin.rules["no-renamed-import"], {
  valid: [
    `import { Event, Invalid } from "../Event.ts";`,
    `import type { Refused } from "../Save.ts";`,
    `import * as Query from "../Query.ts";`,
    `import { make as makeSystem } from "./system.ts";`,
    `import { World as EcsWorld } from "arcadekit/Ecs";`,
    `import { Random as EffectRandom } from "effect";`,
    `import { Scene as ThreeScene } from "three";`,
    `import { Bus as EventBusOf } from "../EventBus.ts";`,
    `import { run as runLoop } from "../App/Loop.ts";`,
  ].map((code) => ({
    name: code,
    code,
    cwd: modules,
    filename: join(modules, arcadekit("Util/lookup.ts")),
  })),
  invalid: renamings.map(([code, imported, local]) => ({
    name: code,
    code,
    cwd: modules,
    filename: join(modules, arcadekit("Util/lookup.ts")),
    errors: [
      {
        message: new RegExp(
          `^${imported} is imported from "[^"]+" as ${local}\\. An import keeps the name its module gives it`,
          "u"
        ),
      },
    ],
  })),
});

new RuleTester().run("no-empty-payload", plugin.rules["no-empty-payload"], {
  valid: [
    {
      name: "an action, an event and a message with no payload give no schema",
      code: `const Pass = Action.define("duel/Pass");\nconst Started = Event.define("game/Started");\nconst Ended = Message.define("game/Ended");`,
    },
    {
      name: "an action with no payload and an error gives only the error",
      code: `const Pass = Action.define("duel/Pass", { error: Tired });`,
    },
    {
      name: "a payload with fields",
      code: `const Move = Action.define("duel/Move", { payload: Schema.Struct({ dx: Schema.Number }) });\nconst Hit = Event.define("duel/Hit", Schema.Struct({ by: Schema.String }));`,
    },
    {
      name: "an empty struct that is no action's, event's or message's payload",
      code: `const Nothing = Schema.Struct({});\nconst Tag = Singleton.define("duel/Tag", Schema.Struct({}));`,
    },
  ],
  invalid: [
    {
      name: "an action with no payload gives an empty struct",
      code: `const Pass = Action.define("duel/Pass", { payload: Schema.Struct({}) });`,
      errors: [
        {
          message:
            /^Schema\.Struct\(\{\}\) is a payload with nothing in it, which every call must still give as \{\}\. Give no schema: Action\.define\("duel\/Pass"\), dispatched as app\.dispatch\(Pass\)\.$/u,
        },
      ],
    },
    {
      name: "an event with no payload gives an empty struct",
      code: `const Started = Event.define("game/Started", Schema.Struct({}));`,
      errors: [
        {
          message:
            /Give no schema: Event\.define\("game\/Started"\), emitted as emit\(\)\.$/u,
        },
      ],
    },
    {
      name: "a message with no payload gives an empty struct",
      code: `const Ended = Message.define("game/Ended", Schema.Struct({}));`,
      errors: [
        {
          message:
            /Give no schema: Message\.define\("game\/Ended"\), emitted as emit\(\)\.$/u,
        },
      ],
    },
    {
      name: "an action with an error gives an empty struct",
      code: `const Pass = Action.define("duel/Pass", { payload: Schema.Struct({}), error: Tired });`,
      errors: [
        {
          message:
            /Leave out the payload: Action\.define\("duel\/Pass", \{ error \}\), dispatched as app\.dispatch\(Pass\)\.$/u,
        },
      ],
    },
  ],
});

/** The case that lints `file` of src/ in a workspace whose arcadekit gives `src/Net/Relay.ts` as `./Net/Relay`. */
const laidOut = (name: string, file: string, code: string) =>
  linting(
    name,
    {
      "packages/arcadekit/package.json": JSON.stringify({
        name: "arcadekit",
        exports: {
          ".": { source: "./src/index.ts" },
          "./Net/Relay": { source: "./src/Net/Relay.ts" },
        },
      }),
      [arcadekit(file)]: code,
    },
    arcadekit(file)
  );

const planted = "export const planted = 1;\n";

/** A workspace that also has App.ts beside App/, so companion-folder rules apply. */
const companionLaid = (name: string, file: string, code: string) =>
  linting(
    name,
    {
      "packages/arcadekit/package.json": JSON.stringify({
        name: "arcadekit",
        exports: {
          ".": { source: "./src/index.ts" },
          "./App": { source: "./src/App.ts" },
          "./Net": { source: "./src/Net/index.ts" },
          "./Net/Relay": { source: "./src/Net/Relay.ts" },
        },
      }),
      [arcadekit("App.ts")]: "export const App = 0;\n",
      [arcadekit("Net/index.ts")]: "export const Net = 0;\n",
      [arcadekit(file)]: code,
    },
    arcadekit(file)
  );

new RuleTester().run("layout", plugin.rules.layout, {
  valid: [
    laidOut(
      "a file with no subject is in Util/",
      "Util/lookup.ts",
      "export const lookup = 1;\n"
    ),
    laidOut(
      "a file of the app's runtime is in App/, named after the type it exports",
      "App/Loop.ts",
      "export interface Loop {}\n"
    ),
    laidOut(
      "a file of App/ that exports no type of its own name is camelCase",
      "App/build.ts",
      "export const build = 1;\n"
    ),
    laidOut(
      "an entry in a folder is PascalCase whatever it exports",
      "Net/Relay.ts",
      "export const anyone = 1;\n"
    ),
    laidOut(
      "a part at src/ is in no folder",
      "ReplayLayout.ts",
      "export const Layout = 0;\n"
    ),
    companionLaid(
      "an entry folder may have index.ts",
      "Net/index.ts",
      "export const Net = 0;\n"
    ),
    companionLaid(
      "a file of a companion folder may share a short name with no prefix",
      "App/Loop.ts",
      "export interface Loop {}\n"
    ),
  ],
  invalid: (
    [
      [
        "internal/planted.ts",
        /^src\/internal\/planted\.ts is in a folder named internal\. A file goes by its subject: beside the module it serves/u,
      ],
      [
        "Net/internal/planted.ts",
        /^src\/Net\/internal\/planted\.ts is in a folder named internal\./u,
      ],
      [
        "internal.ts",
        /^src\/internal\.ts is named internal\.ts\. A file goes by its subject/u,
      ],
      ["App/internal.ts", /^src\/App\/internal\.ts is named internal\.ts\./u],
      [
        "util/planted.ts",
        /^src\/util\/planted\.ts is in util\/, a folder of src\/ whose name is not PascalCase, as Util\/ and App\/ are\. A file goes by its subject/u,
      ],
      [
        "App/net/planted.ts",
        /^src\/App\/net\/planted\.ts is in net\/, a folder of src\/ whose name is not PascalCase/u,
      ],
      [
        "Util/Nested/planted.ts",
        /^src\/Util\/Nested\/planted\.ts is under Util\/Nested\/, but Util\/ is flat/u,
      ],
      [
        "App/loop.ts",
        /^src\/App\/loop\.ts exports Loop, a type or a class of its own name, so it is named after it: Loop\.ts/u,
        "export interface Loop {}\n",
      ],
      [
        "App/Build.ts",
        /^src\/App\/Build\.ts exports no type or class named Build, so its name is camelCase: build\.ts/u,
      ],
    ] as const
  )
    .map(([file, message, code = planted]) => ({
      ...laidOut(file, file, code),
      errors: [{ message }],
    }))
    .concat([
      {
        ...companionLaid(
          "a companion folder has no index.ts",
          "App/index.ts",
          "export const planted = 1;\n"
        ),
        errors: [
          {
            message:
              /^src\/App\/index\.ts is index\.ts of App\/, a companion folder beside App\.ts, but that index is not an entry/u,
          },
        ],
      },
      {
        ...companionLaid(
          "a file of a companion folder carries no folder prefix",
          "App/AppLoop.ts",
          "export interface AppLoop {}\n"
        ),
        errors: [
          {
            message:
              /^src\/App\/AppLoop\.ts repeats App, the companion folder it sits in/u,
          },
        ],
      },
    ]),
});
