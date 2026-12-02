import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import {
  Action,
  App,
  Assets,
  Commands,
  Component,
  Event,
  Events,
  Field,
  Frame,
  Input,
  Me,
  Plugin,
  Query,
  Singleton,
  Sound,
  State,
  System,
  View,
  World,
} from "../src/index.ts";

const Position = Component.define("stg/Position", { x: Field.f32 });
const Moving = Query.all(Position).pipe(Query.writes(Position));
const Placed = Query.all(Position);
const Moved = Event.define("stg/Moved", Schema.Struct({ x: Schema.Number }));
const Phase = State.define("stg/Phase", ["menu", "playing"]);
const Turn = Singleton.define("stg/Turn", { player: Field.u8 }, { player: 1 });
const Claim = Action.define("stg/Claim");
const Shouted = Event.define(
  "stg/Shouted",
  Schema.Struct({ word: Schema.String })
);
const Shout = Action.define("stg/Shout", {
  payload: Schema.Struct({ word: Schema.String }),
});

const Move = System.tick("stg/Move", function* () {
  const moved = yield* Event.Emitter(Moved);
  (yield* Query.View(Moving)).each((position) => {
    position.x += 1;
  });
  moved.emit({ x: 1 });
});

const Read = System.frame("stg/Read", function* () {
  for (const step of (yield* Event.Reader(Moved)).read()) {
    seen.push(step.x);
  }
});

const seen: number[] = [];

const Start = Plugin.make("stg/Start", {
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Position)).spawn(Position.of({ x: 0 }));
  }),
});

describe("a system's stage", () => {
  it.effect("emits from the tick and reads that event from the frame", () =>
    Effect.gen(function* () {
      seen.length = 0;
      const app = yield* App.make(
        App.define({ plugins: [Start], systems: [Move, Read] })
      );
      yield* app.tick(1);
      yield* app.frame();
      expect(seen).toEqual([1]);
      const world = yield* app.read(World);
      const positions = (yield* app.read(Query.View(Placed)))
        .entities()
        .map((id) => world.get(id, Position)?.x);
      expect(positions).toEqual([1]);
    })
  );

  it.effect(
    "tells the stages the events a queued action emitted as the tick began",
    () =>
      Effect.gen(function* () {
        const heard: Record<string, string[]> = {
          tick: [],
          frame: [],
          input: [],
        };
        const hear = (where: string) =>
          Effect.gen(function* () {
            for (const one of (yield* Event.Reader(Shouted)).read()) {
              heard[where]!.push(one.word);
            }
          });
        const app = yield* App.make(
          App.define({
            systems: [
              System.tick("stg/HearTick", function* () {
                yield* hear("tick");
              }),
              System.frame("stg/HearFrame", function* () {
                yield* hear("frame");
              }),
              System.input("stg/HearInput", function* () {
                yield* hear("input");
              }),
            ],
            handlers: [
              Action.handler(Shout, function* ({ word }) {
                (yield* Event.Emitter(Shouted)).emit({ word });
              }),
            ],
          })
        );
        // A queued action's handler runs as the tick begins, before its
        // systems, so the event it emits is one the tick drops when it ends.
        yield* app.enqueue(Shout, { word: "oi" });
        yield* app.tick(1);
        yield* app.frame();
        yield* app.input();
        expect(heard).toEqual({ tick: ["oi"], frame: ["oi"], input: ["oi"] });
      })
  );

  it("refuses what the other stages do", () => {
    System.tick(
      "stg/BadSound",
      // @ts-expect-error sound is the frame's
      function* () {
        yield* Sound.Player;
      }
    );
    System.tick(
      "stg/BadFrame",
      // @ts-expect-error Frame is the frame's
      function* () {
        yield* Frame;
      }
    );
    System.tick(
      "stg/BadMe",
      // @ts-expect-error each peer has its own Me, and a tick runs the same on every peer
      function* () {
        yield* Me;
      }
    );
    Action.handler(
      Claim,
      // @ts-expect-error a handler reads its action's from
      function* () {
        yield* Me;
      }
    );
    System.tick(
      "stg/BadView",
      // @ts-expect-error a view is published from the frame
      function* () {
        yield* View.Port;
      }
    );
    System.tick(
      "stg/BadAssets",
      // @ts-expect-error assets load outside the tick
      function* () {
        yield* Assets.Store;
      }
    );
    System.tick(
      "stg/BadDevices",
      // @ts-expect-error the devices are the input stage's
      function* () {
        yield* Input.Devices;
      }
    );
    System.frame(
      "stg/BadEmit",
      // @ts-expect-error emitting is the tick's
      function* () {
        (yield* Event.Emitter(Moved)).emit({ x: 1 });
      }
    );
    System.frame(
      "stg/BadCommand",
      // @ts-expect-error commands are the tick's
      function* () {
        yield* Commands;
      }
    );
    System.frame(
      "stg/BadWrite",
      // @ts-expect-error a writing query is the tick's
      function* () {
        yield* Query.View(Moving);
      }
    );
    System.frame(
      "stg/BadState",
      // @ts-expect-error setting a state is the tick's
      function* () {
        (yield* State.Setter(Phase)).set("playing");
      }
    );
    System.frame(
      "stg/BadTurn",
      // @ts-expect-error writing a singleton is the tick's
      function* () {
        (yield* Singleton.Write(Turn)).player = 2;
      }
    );
    System.input(
      "stg/BadSoundInput",
      // @ts-expect-error sound is the frame's
      function* () {
        yield* Sound.Player;
      }
    );
    System.tick("stg/Reader", function* () {
      // @ts-expect-error emit is not on the reader
      (yield* Event.Reader(Moved)).emit({ x: 1 });
    });
    System.frame("stg/ReadTurn", function* () {
      const turn = yield* Singleton.Read(Turn);
      // @ts-expect-error the read is read-only
      turn.player = 2;
    });
    expect(Move.stage).toBe("update");
    expect(Read.stage).toBe("frame");
  });

  it("refuses a hook that is not a tick, and a move into another group", () => {
    State.onEnter(
      Phase,
      "playing",
      "stg/Hook",
      // @ts-expect-error a hook is a system of the tick
      function* () {
        yield* Frame;
      }
    );
    const drawn = System.frame("stg/Drawn", function* () {
      void (yield* Frame).alpha;
    });
    System.inStage("preUpdate")(
      // @ts-expect-error inStage stays inside the frame
      drawn
    );
    const moved = System.tick("stg/MovedSys", function* () {
      void (yield* State.Reader(Phase)).value;
    });
    System.inStage("frame")(
      // @ts-expect-error a frame system is System.frame
      moved
    );
    expect(drawn.stage).toBe("frame");
    expect(moved.stage).toBe("update");
  });

  it("refuses two systems, two handlers or two plugins with one name", () => {
    const one = System.tick("stg/Same", function* () {});
    const two = System.tick("stg/Same", function* () {});
    Plugin.make(
      "stg/Twice",
      // @ts-expect-error duplicate system name
      { systems: [one, two] }
    );
    const Go = Action.define("stg/Go");
    const first = Action.handler(Go, function* () {});
    const second = Action.handler(Go, function* () {});
    Plugin.make(
      "stg/Hands",
      // @ts-expect-error duplicate handler
      { handlers: [first, second] }
    );
    const left = Plugin.make("stg/Shared", {});
    const right = Plugin.make("stg/Shared", {});
    App.define(
      // @ts-expect-error duplicate plugin name
      { plugins: [left, right] }
    );
    expect(one.name).toBe(two.name);
    expect(left.name).toBe(right.name);
  });

  it.effect(
    "hands the frame stage, the input stage and app.read nothing that changes the game, even to a cast",
    () =>
      Effect.gen(function* () {
        const handed = new Map<string, object>();
        const look = (place: string) =>
          Effect.gen(function* () {
            const world = yield* World;
            const commands = yield* Effect.serviceOption(Commands);
            const events = yield* Effect.serviceOption(Events);
            handed.set(place, {
              set: "set" in world,
              commands: Option.isSome(commands),
              emit: Option.match(events, {
                onNone: () => false,
                onSome: (bus) => "emit" in bus || "emit" in bus.handle(Moved),
              }),
            });
          });
        const app = yield* App.make(
          App.define({
            systems: [
              System.tick("stg/LookTick", function* () {
                yield* look("tick");
              }),
              System.frame("stg/LookFrame", function* () {
                yield* look("frame");
              }),
              System.input("stg/LookInput", function* () {
                yield* look("input");
              }),
            ],
          })
        );
        yield* app.input();
        yield* app.tick(1);
        yield* app.frame();
        yield* app.read(look("read"));
        const nothing = { set: false, commands: false, emit: false };
        expect(Object.fromEntries(handed)).toEqual({
          tick: { set: true, commands: true, emit: true },
          frame: nothing,
          input: nothing,
          read: nothing,
        });
      })
  );
});
