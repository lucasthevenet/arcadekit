import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { App, Driver, Seed } from "arcadekit";
import * as Browser from "arcadekit/Browser/Browser";
import { Effect, Fiber } from "effect";
import { Socket } from "effect/socket";

import { unwrap } from "../../arcadekit/test/checks.ts";
import {
  Flying,
  StubSocket,
  hiddenOptions,
  makeChannels,
  makePage,
  makeWorkers,
  settle,
} from "../../arcadekit/test/page.ts";
import { Message, Room, Session } from "../src/index.ts";

describe("a page that plays on while it is hidden", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.effect(
    "tells the other peers each tick, and hears them, over a WebSocket while hidden",
    () =>
      Effect.gen(function* () {
        const page = makePage();
        page.hide();
        const workers = makeWorkers();
        const channels = makeChannels();
        let now = 0;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        const sockets: StubSocket[] = [];
        let online: { readonly confirmed: number } | undefined;
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.gen(function* () {
              const room = yield* Room.join({
                relay: "wss://relay.test/rooms",
                room: "blue",
                me: "ada",
              });
              const channel = yield* room.channel("game");
              const run = yield* Driver.start(
                Effect.flatMap(
                  Session.make(App.define({ plugins: [Flying] }), {
                    me: "ada",
                    others: ["grace"],
                    hz: 60,
                  }).pipe(Seed.withSeed(1)),
                  (session) => Session.connect(session, channel)
                )
              ).pipe(Seed.withSeed(0));
              online = run.app;
              return yield* Effect.never;
            })
          ).pipe(
            Effect.provideService(Socket.WebSocketConstructor, () => {
              const made = new StubSocket();
              sockets.push(made);
              return made;
            }),
            Effect.provide(Browser.layer(hiddenOptions))
          ),
          { startImmediately: true }
        );
        // Dialed in the page's next tasks, as everything below.
        channels.flush();
        expect(sockets).toHaveLength(1);
        const [socket] = sockets;
        socket!.open();
        channels.flush();
        // The relay lets ada in, and grace has the game's channel open.
        socket!.say(Message.encodeNotice({ joined: "ada" }));
        socket!.say(Message.encodeNotice({ joined: "grace" }));
        socket!.say(
          yield* Message.encodeEnvelope({
            from: "grace",
            channel: "game",
            toggles: 1,
          })
        );
        channels.flush();
        const [worker] = workers.made;
        // The first frame runs no tick.
        worker!.fire();
        channels.flush();
        // The ticks of the messages sent, which go as bytes in envelopes.
        const told = () =>
          socket!.sent
            .filter((sent): sent is Uint8Array => typeof sent !== "string")
            .flatMap(
              (bytes) => unwrap(Message.decodeEnvelope(bytes)).bytes ?? []
            )
            .map((bytes) => unwrap(Message.decode(bytes)).tick);
        for (let tick = 0; tick < 3; tick++) {
          socket!.say(
            yield* Message.encodeEnvelope({
              from: "grace",
              channel: "game",
              toggles: 1,
              bytes: yield* Message.encode({
                from: "grace",
                tick,
                actions: [],
              }),
            })
          );
          channels.flush();
          now += 1000 / 60;
          worker!.fire();
          channels.flush();
          // On the socket as soon as the page's tasks have run, with no
          // timer of the page's, which a hidden page fires once a second.
          expect(told()).toEqual(
            Array.from({ length: tick + 1 }, (_, at) => at)
          );
          expect(online!.confirmed).toBe(tick + 1);
        }
        // Shown, the page's tasks are timers again, which the test waits for.
        page.show();
        yield* Fiber.interrupt(fiber);
        expect(worker!.terminated).toBe(true);
      })
  );
});

describe("Browser.runMain", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tells the other peers over a BroadcastChannel that this one left, before the page goes for good", async () => {
    const page = makePage();
    const posted: unknown[] = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: unknown = null;
        postMessage(data: unknown): void {
          posted.push(data);
        }
        close(): void {}
      }
    );
    Browser.runMain(
      Effect.scoped(
        Effect.gen(function* () {
          const room = yield* Room.joinBroadcastChannel("room", { me: "ada" });
          const channel = yield* room.channel("game");
          return yield* Driver.run(
            Effect.flatMap(
              Session.make(App.define({ plugins: [Flying] }), {
                me: "ada",
                others: ["grace"],
                hz: 60,
              }).pipe(Seed.withSeed(1)),
              (session) => Session.connect(session, channel)
            )
          );
        })
      ).pipe(Seed.withSeed(0)),
      { gamepads: () => [], teardown: (_, onExit) => onExit(0) }
    );
    await settle();
    page.repaint(0);
    expect(posted[0]).toBe(Message.encodeNotice({ joined: "ada" }));
    expect(posted).not.toContain(Message.encodeNotice({ left: "ada" }));
    page.window.send("pagehide", { persisted: false });
    // At once: the page may run nothing after it.
    expect(posted.at(-1)).toBe(Message.encodeNotice({ left: "ada" }));
  });
});
