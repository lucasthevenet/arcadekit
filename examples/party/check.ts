/**
 * Checks parties and matches against a relay, twice: with no page, each
 * player a program under Node, then with the built page in two pages of
 * headless Chromium, as two friends would play it, matched with a party of
 * two programs under Node. A matchmaker runs in this process, and orders
 * each match with a referee of its own.
 *
 *   bun run --cwd examples/relay start
 *   bun run --cwd examples/party check ws://localhost:8787
 *
 * `check` builds the page first. Each step is said as it holds, and the
 * check stops on the first that doesn't, and exits 1.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { NodeRuntime, NodeSocket } from "@effect/platform-node";
import { Console, Effect, Exit } from "effect";
import { chromium } from "playwright";
import type { Page } from "playwright";

import {
  begin,
  flow,
  holds,
  inTwoRooms,
  onOneHash,
  seen,
  waitFor,
} from "./src/flow.ts";
import { matchmaker } from "./src/matchmaker.ts";
import type { Ended } from "./src/matchmaker.ts";
import { GoOnline, Party, Status } from "./src/party.ts";
import { alone, joined } from "./src/player.ts";
import type { Played } from "./src/player.ts";

const relay = process.argv[2];
if (relay === undefined) {
  console.error("usage: check <the relay's address, ws:// or wss://>");
  process.exit(2);
}
// Rooms of its own for each run, so that two checks do not meet.
const run = Math.random().toString(36).slice(2, 8);

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist");
const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
};

/** The built page, served on a port of its own until the scope closes. */
const served = Effect.acquireRelease(
  Effect.promise(async () => {
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? "/", "http://localhost");
      const file = path.join(dist, pathname === "/" ? "index.html" : pathname);
      readFile(file).then(
        (data) => {
          response.writeHead(200, {
            "content-type":
              types[path.extname(file)] ?? "application/octet-stream",
          });
          response.end(data);
        },
        () => response.writeHead(404).end()
      );
    });
    await new Promise<void>((resolve) => {
      server.listen(0, resolve);
    });
    return {
      server,
      base: `http://localhost:${(server.address() as AddressInfo).port}`,
    };
  }),
  ({ server }) => Effect.sync(() => server.close())
);

/** Headless Chromium, until the scope closes. */
const browser = Effect.acquireRelease(
  Effect.promise(() => chromium.launch()),
  (opened) => Effect.promise(() => opened.close())
);

/** Runs a step in a page, and dies with what failed it. */
const inPage = <A>(step: () => Promise<A>) =>
  Effect.orDie(Effect.tryPromise(step));

/** The line of a page that says where its player's game is. */
const status = (page: Page) =>
  inPage(() => page.getByTestId("status").textContent()).pipe(
    Effect.map((text) => text ?? "")
  );

/** Waits until the line of a page says what `ok` takes, and returns it. */
const says = (page: Page, ok: (line: string) => boolean, what: string) =>
  Effect.gen(function* () {
    let line = yield* status(page);
    for (let i = 0; i < 300 && !ok(line); i++) {
      yield* Effect.sleep(50);
      line = yield* status(page);
    }
    yield* holds(ok(line), `${what}: "${line}"`);
    return line;
  });

const click = (page: Page, name: string) =>
  inPage(() => page.getByRole("button", { name, exact: true }).click());

/** What a page's canvas shows now. */
const pixels = (page: Page) =>
  inPage(() =>
    page
      .locator("canvas")
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  );

/** The color each run fills the canvas with: the party's, and each map's. */
const BACKDROPS = {
  party: "#181d29",
  dunes: "#2b2418",
  isles: "#14262b",
} as const;

/** Waits until a page's canvas is filled with what `run` draws. */
const shows = (page: Page, run: keyof typeof BACKDROPS, what: string) =>
  Effect.gen(function* () {
    const corner = () =>
      inPage(() =>
        page.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
          const [r, g, b] = canvas
            .getContext("2d")!
            .getImageData(2, 2, 1, 1).data;
          return `#${[r, g, b].map((c) => (c ?? 0).toString(16).padStart(2, "0")).join("")}`;
        })
      );
    let color = yield* corner();
    for (let i = 0; i < 150 && color !== BACKDROPS[run]; i++) {
      yield* Effect.sleep(20);
      color = yield* corner();
    }
    yield* holds(color === BACKDROPS[run], `${what}: ${color}`);
  });

/** The walk with the page: ada and grace in two pages, edsger and linus under Node. */
const pages = (say: (line: string) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const queue = `queue-${run}-pages`;
    const ended: Ended[] = [];
    const played: Played[] = [];
    yield* Effect.forkScoped(
      matchmaker({ relay, queue }, (end) => Effect.sync(() => ended.push(end)))
    );
    const { base } = yield* served;
    const chromiumOpened = yield* browser;
    const errors: string[] = [];
    const open = (me: string) =>
      Effect.gen(function* () {
        const page = yield* inPage(() => chromiumOpened.newPage());
        page.on("pageerror", (error) => errors.push(`${me}: ${String(error)}`));
        page.on("console", (message) => {
          const text = message.text();
          if (text.startsWith("played ")) {
            played.push(JSON.parse(text.slice("played ".length)) as Played);
          } else if (message.type() === "error") {
            errors.push(`${me}: ${text}`);
          }
        });
        yield* inPage(() =>
          page.goto(
            `${base}/?me=${me}&relay=${encodeURIComponent(relay)}&queue=${queue}`
          )
        );
        return page;
      });
    const ada = yield* open("ada");
    const grace = yield* open("grace");

    // --- each page plays alone first -------------------------------------------
    yield* says(ada, (line) => line === "ada: alone", "show ada alone");
    yield* says(grace, (line) => line === "grace: alone", "show grace alone");
    const drawn = yield* pixels(ada);
    yield* Effect.sleep(300);
    yield* holds(
      (yield* pixels(ada)) !== drawn,
      "play ada's own game in her page from the first frame"
    );
    yield* say(
      "✓ two pages, ada's and grace's, each play their own game alone from the first frame"
    );

    // --- ada opens a party, and grace joins it by its code ----------------------
    yield* click(ada, "Open a party");
    const opened = yield* says(
      ada,
      (line) => line.startsWith("ada: party "),
      "open ada's game to friends"
    );
    const code = /party (\S+),/.exec(opened)?.[1] ?? "";
    yield* inPage(() => grace.getByLabel("Party code").fill(code));
    yield* click(grace, "Join");
    const lobby = yield* says(
      grace,
      (line) => line.includes("ada and grace"),
      "let grace into ada's party by its code"
    );
    yield* say(
      `✓ ada opened a party in her page, grace typed its code in hers, and sees the lobby: "${lobby}"`
    );

    // --- a second party, under Node --------------------------------------------
    const as = (me: string) => ({
      relay,
      queue,
      me,
      told: (one: Played) => Effect.sync(() => played.push(one)),
    });
    const edsger = yield* begin("edsger", alone(as("edsger")));
    yield* Effect.orDie(edsger.ui.send(GoOnline));
    const other = yield* seen(
      edsger.ui,
      Status,
      ({ code: now }) => now !== "",
      "open edsger's game"
    );
    const linus = yield* begin("linus", joined(as("linus"), other.code));
    yield* seen(
      edsger.ui,
      Party.View,
      ({ members }) => members.join() === "edsger,linus",
      "let linus into edsger's party"
    );
    yield* say(
      `✓ edsger and linus gathered a second party under Node, ${other.code}`
    );

    const match = (
      map: "dunes" | "isles",
      colors: {
        ada: string;
        grace: string;
        edsger: "red" | "green" | "blue";
        linus: "red" | "green" | "blue";
      }
    ) =>
      Effect.gen(function* () {
        const count = ended.length;
        yield* click(ada, map);
        yield* click(ada, colors.ada);
        yield* click(grace, colors.grace);
        yield* Effect.orDie(edsger.ui.send(Party.Set, { map }));
        yield* Effect.orDie(
          edsger.ui.send(Party.Pick, { color: colors.edsger })
        );
        yield* Effect.orDie(linus.ui.send(Party.Pick, { color: colors.linus }));
        // The picks and the map are in before anyone is ready.
        yield* says(
          grace,
          (line) => line.includes("gathering") && !line.includes("ready"),
          "take the map and the picks"
        );
        yield* Effect.sleep(200);
        yield* click(ada, "Ready");
        yield* click(grace, "Ready");
        yield* Effect.orDie(edsger.ui.send(Party.Ready));
        yield* Effect.orDie(linus.ui.send(Party.Ready));
        const playing = yield* says(
          ada,
          (line) => line.includes(" playing "),
          "take ada's party to its match"
        );
        const room = /playing ([^\s,]+)/.exec(playing)?.[1] ?? "";
        yield* says(
          grace,
          (line) => line.includes(`playing ${room}`),
          "tell grace where the match plays"
        );
        const theirs = yield* seen(
          edsger.ui,
          Status,
          ({ match: now }) => now !== null,
          "tell edsger where the match plays"
        );
        yield* holds(
          theirs.match?.room === room,
          `put both parties in one match: ${room} and ${theirs.match?.room}`
        );
        // The canvas shows the match in place of the party, from when the
        // player is in it, while the rooms are looked at.
        const [both] = yield* Effect.all(
          [
            inTwoRooms(
              relay,
              [
                { room: `party-${code}`, members: ["ada", "grace"] },
                { room: `party-${other.code}`, members: ["edsger", "linus"] },
              ],
              room,
              () => ended.length > count
            ),
            Effect.forEach([ada, grace], (page) =>
              shows(
                page,
                map,
                "draw the match on the canvas in place of the party"
              )
            ),
          ],
          { concurrency: "unbounded" }
        );
        yield* say(
          `✓ both parties were ready for the ${map}, and the matchmaker put them in one match; while it plays, each page's canvas draws the match, and each player is in two rooms: ${both}`
        );
        yield* waitFor(
          () =>
            ended.length > count &&
            played.filter((one) => one.room === room).length === 4,
          "end the match, and tell each player, in a page or not, how it ended"
        );
        const end = ended[count]!;
        const mine = played.filter((one) => one.room === room);
        yield* onOneHash(end, mine);
        yield* holds(end.map === map, `play the map ada set: ${end.map}`);
        yield* say(
          `✓ the referee ended the match on tick ${end.tick}, the ${end.winner} team won on the ${end.map}, and ${mine.map(({ me }) => me).join(", ")} and the referee are all on hash ${end.hash}`
        );
        for (const page of [ada, grace]) {
          yield* says(
            page,
            (line) => line.includes("gathering"),
            "bring each page back to its party"
          );
          yield* shows(page, "party", "draw the party on the canvas again");
        }
        const last = yield* inPage(() =>
          grace.getByTestId("last").textContent()
        );
        yield* say(
          `✓ ada and grace are back in their party, which gathers again: "${yield* status(grace)}", "${last}"`
        );
      });

    yield* match("dunes", {
      ada: "red",
      grace: "green",
      edsger: "blue",
      linus: "red",
    });
    yield* match("isles", {
      ada: "blue",
      grace: "red",
      edsger: "green",
      linus: "green",
    });

    yield* linus.gone;
    yield* edsger.gone;
    yield* holds(errors.length === 0, `no page error: ${errors.join(" | ")}`);
    yield* say("✓ no page error, and nothing logged as one");
  });

const check = Effect.gen(function* () {
  yield* Console.log("With no page, each player a program under Node:");
  yield* Effect.scoped(
    flow({ relay, queue: `queue-${run}-node`, say: Console.log })
  );
  yield* Console.log("With the page, in two pages of headless Chromium:");
  yield* Effect.scoped(pages(Console.log));
  yield* Console.log(`Parties gather and play their matches, on ${relay}.`);
});

NodeRuntime.runMain(
  check.pipe(
    Effect.provide(NodeSocket.layerWebSocketConstructor),
    Effect.onExit((exit) =>
      Exit.isFailure(exit) ? Console.error("The check failed.") : Effect.void
    )
  )
);
