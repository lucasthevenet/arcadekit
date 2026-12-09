/**
 * Checks parties and matches against a relay, twice: with no page, each
 * player a program under Node, then with the built page in two pages of
 * headless Chromium, as two friends would play it, matched with a party of
 * two programs under Node. A matchmaker runs in this process, and orders
 * each match with a referee of its own. The pages also meet a relay of the
 * check's own, which it stops while a party gathers and starts again.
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
import { Clock, Console, Effect, Exit, Queue, Scope } from "effect";
import { chromium } from "playwright";
import type { Page } from "playwright";

import { onItsOwnPort } from "../relay/src/relay.ts";
import {
  begin,
  flow,
  holds,
  inTheirColors,
  inTwoRooms,
  onOneHash,
  seen,
  within,
} from "./src/flow.ts";
import { matchmaker } from "./src/matchmaker.ts";
import type { Ended } from "./src/matchmaker.ts";
import { GoOnline, Party, Status } from "./src/party.ts";
import { AWAY_FOR, alone, joined } from "./src/player.ts";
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

/** Whether a wait of Playwright's came true before its timeout. */
const came = (wait: () => Promise<unknown>) =>
  Effect.map(Effect.exit(Effect.tryPromise(wait)), Exit.isSuccess);

/** The line of a page that says where its player's game is. */
const status = (page: Page) =>
  inPage(() => page.getByTestId("status").textContent()).pipe(
    Effect.map((text) => text ?? "")
  );

/** Waits until the line of a page matches `text`, and returns it. */
const says = (page: Page, text: RegExp, what: string) =>
  Effect.gen(function* () {
    const ok = yield* came(() =>
      page
        .getByTestId("status")
        .filter({ hasText: text })
        .waitFor({ timeout: 15_000 })
    );
    const line = yield* status(page);
    yield* holds(ok, `${what}: "${line}"`);
    return line;
  });

const click = (page: Page, name: string) =>
  inPage(() => page.getByRole("button", { name, exact: true }).click());

/** Waits until a page shows its button `name` pressed: what the game holds. */
const pressed = (page: Page, name: string) =>
  Effect.gen(function* () {
    const ok = yield* came(() =>
      page
        .getByRole("button", { name, exact: true, pressed: true })
        .waitFor({ timeout: 15_000 })
    );
    yield* holds(ok, `show ${name} pressed: "${yield* status(page)}"`);
  });

/** What a page's canvas shows now. */
const pixels = (page: Page) =>
  inPage(() =>
    page
      .locator("canvas")
      .evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  );

/** Holds that a page's canvas draws something new within 3 seconds: a game that plays. */
const moves = (page: Page, what: string) =>
  Effect.gen(function* () {
    const drawn = yield* pixels(page);
    const ok = yield* came(() =>
      page.waitForFunction(
        (before) => document.querySelector("canvas")?.toDataURL() !== before,
        drawn,
        { timeout: 3000 }
      )
    );
    yield* holds(ok, what);
  });

/** The color each run fills the canvas with: the party's, and each map's. */
const BACKDROPS = {
  party: [0x18, 0x1d, 0x29],
  dunes: [0x2b, 0x24, 0x18],
  isles: [0x14, 0x26, 0x2b],
} as const;

/** Runs in a page: the color of its canvas at a corner, as red, green and blue. */
const corner = () =>
  Array.from(
    document
      .querySelector("canvas")
      ?.getContext("2d")
      ?.getImageData(2, 2, 1, 1)
      .data.slice(0, 3) ?? []
  );

/** Waits until a page's canvas is filled with what `run` draws. */
const shows = (page: Page, run: keyof typeof BACKDROPS, what: string) =>
  Effect.gen(function* () {
    const ok = yield* came(() =>
      page.waitForFunction(
        (backdrop) => {
          const data = document
            .querySelector("canvas")
            ?.getContext("2d")
            ?.getImageData(2, 2, 1, 1).data;
          return backdrop.every((value, i) => data?.[i] === value);
        },
        BACKDROPS[run],
        { timeout: 3000 }
      )
    );
    const color = yield* inPage(() => page.evaluate(corner));
    yield* holds(ok, `${what}: ${color.join(", ")}`);
  });

/** The walk with the page: ada and grace in two pages, edsger and linus under Node. */
const pages = (say: (line: string) => Effect.Effect<void>) =>
  Effect.gen(function* () {
    const queue = `queue-${run}-pages`;
    const ended = yield* Queue.unbounded<Ended>();
    const played = yield* Queue.unbounded<Played>();
    yield* Effect.forkScoped(
      matchmaker({ relay, queue }, (end) =>
        Effect.asVoid(Queue.offer(ended, end))
      )
    );
    const { base } = yield* served;
    const chromiumOpened = yield* browser;
    const errors: string[] = [];
    // A page with no relay to reach logs that its socket failed, as the
    // browser does: only the pages on the relay count what they log.
    const open = (me: string, via = relay, reconnectFor?: number) =>
      Effect.gen(function* () {
        const page = yield* inPage(() => chromiumOpened.newPage());
        page.on("pageerror", (error) => errors.push(`${me}: ${String(error)}`));
        page.on("console", (message) => {
          const text = message.text();
          if (text.startsWith("played ")) {
            // What `told` logs in the page, which is a `Played`.
            const one = JSON.parse(text.slice("played ".length)) as Played;
            Queue.offerUnsafe(played, one);
          } else if (message.type() === "error" && via === relay) {
            errors.push(`${me}: ${text}`);
          }
        });
        yield* inPage(() =>
          page.goto(
            `${base}/?me=${me}&relay=${encodeURIComponent(via)}&queue=${queue}${reconnectFor === undefined ? "" : `&reconnectFor=${reconnectFor}`}`
          )
        );
        return page;
      });

    // --- a page whose relay is not there -------------------------------------------
    // Nothing listens on port 1, and "nonsense" is no address of a relay.
    for (const [via, sentence] of [
      [
        "ws://127.0.0.1:1",
        /^The relay at ws:\/\/127\.0\.0\.1:1 can't be reached/,
      ],
      ["nonsense", /^The relay's address, "nonsense", is not one/],
    ] as const) {
      const lonely = yield* open("lonely", via);
      yield* says(lonely, /^lonely: alone$/, "show a page alone");
      yield* click(lonely, "Open a party");
      const told = yield* came(() =>
        lonely
          .getByTestId("failure")
          .filter({ hasText: sentence })
          .waitFor({ timeout: 15_000 })
      );
      const failure = yield* inPage(() =>
        lonely.getByTestId("failure").evaluate((shown) => ({
          tag: shown.tagName.toLowerCase(),
          text: shown.textContent ?? "",
        }))
      );
      yield* holds(
        told && failure.tag === "p",
        `say in a sentence, in no <pre>, that the relay ${via} is not there: <${failure.tag}> "${failure.text}"`
      );
      yield* says(lonely, /^lonely: alone$/, "go on alone with no relay");
      yield* moves(lonely, "go on playing its own game with no relay");
      yield* say(
        `✓ a page whose relay is ${via} said so as it asked to open a party, "${failure.text}", and goes on playing its own game`
      );
      yield* inPage(() => lonely.close());
    }

    // --- the relay stops while a party gathers -----------------------------------
    // A relay of the check's own, which it stops and starts again on its
    // port, and two pages that try to connect again to it for a second
    // rather than the kit's thirty.
    const RECONNECT_FOR = 1000;
    const before = yield* Scope.make();
    const own = yield* Scope.provide(onItsOwnPort(), before);
    const lena = yield* open("lena", own, RECONNECT_FOR);
    const max = yield* open("max", own, RECONNECT_FOR);
    yield* click(lena, "Open a party");
    const lenas = yield* says(lena, /^lena: party /, "open lena's party");
    yield* inPage(() =>
      max.getByLabel("Party code").fill(/party (\S+),/.exec(lenas)?.[1] ?? "")
    );
    yield* click(max, "Join");
    yield* says(lena, /lena and max, gathering$/, "let max into lena's party");
    const stopped = yield* Clock.currentTimeMillis;
    yield* Scope.close(before, Exit.void);
    const gone = /^The relay at ws:\/\/127\.0\.0\.1:\d+ can't be reached/;
    const sayGone = yield* Effect.forEach([lena, max], (page) =>
      came(() =>
        page
          .getByTestId("failure")
          .filter({ hasText: gone })
          .waitFor({ timeout: RECONNECT_FOR + 5000 })
      )
    );
    const took = (yield* Clock.currentTimeMillis) - stopped;
    const sentences = yield* Effect.forEach([lena, max], (page) =>
      Effect.map(
        inPage(() => page.getByTestId("failure").allTextContents()),
        (texts) => texts.join()
      )
    );
    yield* holds(
      sayGone.every(Boolean),
      `say, on the leader's page as on the member's, that the relay is gone: ${sentences.join(" | ")}`
    );
    yield* says(lena, /^lena: alone$/, "play alone once the relay is gone");
    yield* says(max, /^max: alone$/, "play alone once the relay is gone");
    yield* moves(lena, "go on playing lena's own game once the relay is gone");
    yield* say(
      `✓ the relay stopped while lena's party gathered, and ${(took / 1000).toFixed(1)} seconds later, its pages trying to connect again for ${RECONNECT_FOR / 1000} second, lena's page and max's each said "${sentences[0]}", and play alone`
    );

    // The relay starts again on its port, until the walk ends.
    yield* onItsOwnPort(undefined, Number(new URL(own).port));
    yield* click(lena, "Open a party");
    const again = yield* says(
      lena,
      /^lena: party /,
      "open a party again once the relay is back"
    );
    const stale = yield* inPage(() => lena.getByTestId("failure").count());
    yield* holds(
      stale === 0,
      "say nothing of why the party before ended, under the new one"
    );
    yield* say(
      `✓ once the relay was back, lena opened a party again, "${again}", and her page no longer says why the one before ended`
    );

    // --- a party that stops looking where no matchmaker answers ------------------
    // The check's relay has no matchmaker in its queue.
    yield* inPage(() =>
      max.getByLabel("Party code").fill(/party (\S+),/.exec(again)?.[1] ?? "")
    );
    yield* click(max, "Join");
    yield* says(lena, /lena and max, gathering$/, "let max in again");
    yield* click(lena, "dunes");
    yield* pressed(lena, "dunes");
    yield* click(lena, "red");
    yield* click(max, "green");
    yield* click(lena, "Ready");
    yield* click(max, "Ready");
    yield* says(lena, /, looking for a match,/, "look with no matchmaker");
    yield* click(lena, "Stop looking");
    yield* says(lena, /, stopping looking,/, "show that the party stops");
    const unanswered = yield* came(() =>
      lena
        .getByTestId("waiting")
        .filter({ hasText: "Waiting for the matchmaker to answer." })
        .waitFor({ timeout: 5000 })
    );
    yield* holds(
      unanswered,
      `say what a party that stopped looking waits for: "${yield* status(lena)}"`
    );
    yield* say(
      '✓ with no matchmaker in the queue, lena stopped looking, and a moment later her page said what the party waits for: "Waiting for the matchmaker to answer."'
    );
    for (const page of [max, lena]) {
      yield* inPage(() => page.close());
    }

    const ada = yield* open("ada");
    const grace = yield* open("grace");

    // --- each page plays alone first -------------------------------------------
    yield* says(ada, /^ada: alone$/, "show ada alone");
    yield* says(grace, /^grace: alone$/, "show grace alone");
    yield* moves(ada, "play ada's own game in her page from the first frame");
    yield* say(
      "✓ two pages, ada's and grace's, each play their own game alone from the first frame"
    );

    // --- ada opens a party, and grace joins it by its code ----------------------
    yield* click(ada, "Open a party");
    const opened = yield* says(
      ada,
      /^ada: party /,
      "open ada's game to friends"
    );
    const code = /party (\S+),/.exec(opened)?.[1] ?? "";
    yield* inPage(() => grace.getByLabel("Party code").fill(code));
    yield* click(grace, "Join");
    const lobby = yield* says(
      grace,
      /ada and grace/,
      "let grace into ada's party by its code"
    );
    yield* say(
      `✓ ada opened a party in her page, grace typed its code in hers, and sees the lobby: "${lobby}"`
    );

    // --- ready with no color, and a party that looks until it stops ------------
    yield* click(ada, "dunes");
    yield* pressed(ada, "dunes");
    yield* click(grace, "Ready");
    yield* says(grace, /ready: grace$/, "take grace's word that she is ready");
    const waiting = yield* inPage(() =>
      grace.getByTestId("waiting").textContent()
    );
    yield* holds(
      waiting === "Waiting for ada and grace to pick a color.",
      `say what the party waits for while grace is ready with no color: "${waiting}"`
    );
    yield* say(
      `✓ grace said she is ready before anyone picked a color, and her page says what the party waits for: "${waiting}"`
    );
    yield* click(ada, "red");
    yield* click(grace, "green");
    yield* click(ada, "Ready");
    yield* says(
      ada,
      /, looking for a match,/,
      "look for a match once every member is ready"
    );
    yield* says(
      grace,
      /, looking for a match,/,
      "show grace that the party looks for a match"
    );
    yield* click(ada, "Stop looking");
    yield* says(
      grace,
      /, gathering$/,
      "gather the party again once its leader stops looking"
    );
    yield* say(
      "✓ once both were ready, both pages showed the party looking for a match, alone in the queue, until ada stopped looking: it gathers again"
    );

    // --- a second party, under Node --------------------------------------------
    const as = (me: string) => ({
      relay,
      queue,
      me,
      told: (one: Played) => Effect.asVoid(Queue.offer(played, one)),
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
        ada: "red" | "green" | "blue";
        grace: "red" | "green" | "blue";
        edsger: "red" | "green" | "blue";
        linus: "red" | "green" | "blue";
      }
    ) =>
      Effect.gen(function* () {
        yield* click(ada, map);
        yield* click(ada, colors.ada);
        yield* click(grace, colors.grace);
        yield* Effect.orDie(edsger.ui.send(Party.Set, { map }));
        yield* Effect.orDie(
          edsger.ui.send(Party.Pick, { color: colors.edsger })
        );
        yield* Effect.orDie(linus.ui.send(Party.Pick, { color: colors.linus }));
        // The map and the picks are in the party's game before anyone is
        // ready: each page shows its own pressed.
        yield* pressed(ada, map);
        yield* pressed(ada, colors.ada);
        yield* pressed(grace, colors.grace);
        yield* click(ada, "Ready");
        yield* click(grace, "Ready");
        yield* Effect.orDie(edsger.ui.send(Party.Ready));
        yield* Effect.orDie(linus.ui.send(Party.Ready));
        const playing = yield* says(
          ada,
          / playing /,
          "take ada's party to its match"
        );
        const room = /playing ([^\s,]+)/.exec(playing)?.[1] ?? "";
        yield* says(
          grace,
          new RegExp(`playing ${room}`),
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
              Effect.map(Queue.size(ended), (size) => size > 0)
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
        const end = yield* within("end the match")(Queue.take(ended));
        const mine = yield* within(
          "tell each player, in a page or not, how the match ended"
        )(Queue.takeN(played, 4));
        yield* onOneHash(end, mine);
        yield* holds(
          end.map === map && inTheirColors(mine, colors),
          `play the map and the colors the parties set: the ${end.map}, ${mine.map((one) => JSON.stringify(one.colors)).join(", ")}`
        );
        yield* say(
          `✓ the referee ended the match on tick ${end.tick}, the ${end.winner} team won on the ${end.map}, and ${mine.map(({ me }) => me).join(", ")} and the referee are all on hash ${end.hash}`
        );
        for (const page of [ada, grace]) {
          yield* says(page, /gathering/, "bring each page back to its party");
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

    // --- the leader's page closes ------------------------------------------------
    // It says no word as it goes: grace's page hears nothing of ada, and says
    // so once its `awayFor` is up.
    const bound = AWAY_FOR + 5000;
    const closed = yield* Clock.currentTimeMillis;
    yield* inPage(() => ada.close());
    const told = yield* came(() =>
      grace
        .getByTestId("failure")
        .filter({ hasText: /^The party ended\.$/ })
        .waitFor({ timeout: bound })
    );
    const after = (yield* Clock.currentTimeMillis) - closed;
    yield* holds(
      told,
      `say in grace's page that the party ended, within ${bound / 1000} seconds of ada's page closing: "${yield* status(grace)}"`
    );
    yield* says(grace, /^grace: alone$/, "play grace's own game again");
    yield* moves(grace, "play grace's own game again in her page");
    yield* say(
      `✓ ada closed her page, and ${(after / 1000).toFixed(1)} seconds later grace's page said "The party ended." and plays her own game again`
    );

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
