// What a program that installs the packed packages gets, beyond what publint and attw look at.
// tooling/lint/packages.sh unpacks the tarballs into `node_modules` of a folder, passes it here,
// and then compiles the files this writes into it, against dist/, without the `source` condition.
//
// An entry's member named after another entry, the index's `Transform3d` beside
// `arcadekit/Transform3d` or @arcadekit/net's `Message` beside `@arcadekit/net/Message`, is that
// entry: the same module at run time, and a value of its module's type (#389).
//
// @arcadekit/net/Relay/Cloudflare imports Alchemy, an optional peer, which a game that hosts no
// relay doesn't install, and neither is installed here: every other entry loads without it. A
// game's Worker, with rooms of its own caps and proof, and its stack are compiled instead, in
// cloudflare/, once packages.sh has installed Alchemy.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { entriesOf, specifierOf } from "./entries.ts";

const dir = path.resolve(process.argv[2] ?? ".");
const resolve = createRequire(path.join(dir, "package.json")).resolve;
const load = (specifier: string): Promise<Record<string, unknown>> =>
  import(pathToFileURL(resolve(specifier)).href);

const problems: string[] = [];
const checks: string[] = [];
// The one entry that imports Alchemy, which the others load without.
const withAlchemy = "@arcadekit/net/Relay/Cloudflare";
for (const peer of ["alchemy", "@alchemy.run/cloudflare"]) {
  if (existsSync(path.join(dir, "node_modules", peer))) {
    problems.push(
      `${peer} is installed, so the entries that load here don't show that a game without it can`
    );
  }
}
for (const name of [
  "arcadekit",
  "@arcadekit/net",
  "@arcadekit/three",
  "@arcadekit/effect-ui",
]) {
  const pkg: unknown = JSON.parse(
    readFileSync(path.join(dir, "node_modules", name, "package.json"), "utf-8")
  );
  const subpaths = new Set(entriesOf(pkg).map(({ subpath }) => subpath));
  const specifier = (subpath: string): string => specifierOf(name, subpath);
  for (const subpath of subpaths) {
    if (specifier(subpath) === withAlchemy) {
      continue;
    }
    const entry = await load(specifier(subpath));
    for (const [member, value] of Object.entries(entry)) {
      const own = `${subpath}/${member}`;
      if (!subpaths.has(own)) {
        continue;
      }
      if (value !== (await load(specifier(own)))) {
        problems.push(
          `${specifier(subpath)}: ${member} is not the module ${specifier(own)}`
        );
      }
      const i = checks.length;
      checks.push(
        `import { ${member} as E${i} } from "${specifier(subpath)}";
import type * as M${i} from "${specifier(own)}";
export const m${i}: typeof M${i} = E${i};`
      );
    }
  }
}

writeFileSync(path.join(dir, "members.ts"), `${checks.join("\n")}\n`);
writeFileSync(
  path.join(dir, "transform.ts"),
  `import { Component, Transform2d, Transform3d } from "arcadekit";
import { Three } from "@arcadekit/three";
import { BoxGeometry, MeshBasicMaterial } from "three";

const geometry = new BoxGeometry();
const material = new MeshBasicMaterial();
const Rock = Component.tag("game/Rock", { requires: [Transform3d.Position] });
const Card = Component.tag("game/Card", { requires: [Transform2d.Position] });

export const rocks = Three.instances(Three.batch("game/Rocks", { geometry, material }), { of: Rock, transform: Transform3d });
export const cards = Three.instances(Three.batch("game/Cards", { geometry, material }), { of: Card, transform: Transform2d });
`
);
writeFileSync(
  path.join(dir, "tsconfig.json"),
  JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      lib: ["ES2023", "DOM"],
      types: [],
      strict: true,
      noEmit: true,
    },
    files: ["members.ts", "transform.ts"],
  })
);

const cloudflare = path.join(dir, "cloudflare");
mkdirSync(cloudflare, { recursive: true });
writeFileSync(
  path.join(cloudflare, "worker.ts"),
  `import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Relay from "@arcadekit/net/Relay";
import * as CF from "@arcadekit/net/Relay/Cloudflare";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

export const Sessions = Cloudflare.KV.Namespace("Sessions");

export class OpenRoom extends CF.Room("OpenRoom") {}

export class GameRoom extends CF.Room("GameRoom", {
  maxPeers: 16,
  peers: ["ada", "grace"],
  maxLength: 1024,
  prove: Effect.gen(function* () {
    const sessions = yield* Cloudflare.KV.ReadNamespace(Sessions);
    return (request: HttpServerRequest) =>
      Effect.gen(function* () {
        const token = new URL(request.url, "https://relay").searchParams.get("token");
        if (token === null) {
          return Relay.anyone;
        }
        const peer = yield* sessions.get(token).pipe(Effect.orDie);
        return peer ?? (yield* new Relay.Refused({ reason: "not your name", message: "No session.", status: 401, code: 1008 }));
      });
  }).pipe(Effect.provide(Cloudflare.KV.ReadNamespaceBinding)),
}) {}

// @ts-expect-error A proof fails with a refusal, or not at all.
export class Wrong extends CF.Room("Wrong", { prove: Effect.succeed(() => Effect.fail("no")) }) {}

export default Cloudflare.Worker(
  "Relay",
  { main: import.meta.url },
  Effect.gen(function* () {
    const open = yield* OpenRoom;
    const game = yield* GameRoom;
    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const [, rooms = "", room = ""] = new URL(request.url, "https://relay").pathname.split("/");
        return rooms === "open"
          ? yield* open.getByName(room).fetch(request)
          : rooms === "rooms"
            ? yield* game.getByName(room).fetch(request)
            : HttpServerResponse.text("Not found.", { status: 404 });
      }),
    };
  })
);
`
);
writeFileSync(
  path.join(cloudflare, "stack.ts"),
  `import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import Relay from "./worker.ts";

export default Alchemy.Stack(
  "game",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const relay = yield* Relay;
    return { url: relay.url };
  })
);
`
);
writeFileSync(
  path.join(cloudflare, "tsconfig.json"),
  JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      lib: ["ES2023", "DOM"],
      types: [],
      strict: true,
      noEmit: true,
      allowImportingTsExtensions: true,
      // Alchemy's own declarations are compiled with Node's types, which a Worker has not.
      skipLibCheck: true,
    },
    files: ["worker.ts", "stack.ts"],
  })
);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
