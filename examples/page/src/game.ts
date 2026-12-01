import {
  Action,
  App,
  Assets,
  Commands,
  Component,
  Event,
  Field,
  Frame,
  Input,
  Plugin,
  Query,
  Random,
  Singleton,
  Sound,
  State,
  System,
  Time,
  View,
} from "arcadekit";
// In a game of your own these are "arcadekit/Browser/Browser" and "arcadekit".
import * as Audio from "arcadekit/Browser/Audio";
import * as Browser from "arcadekit/Browser/Browser";
/**
 * The game of the page: stars fall at sixty ticks a second, a basket
 * catches them, and both are drawn on a canvas once per repaint, wherever
 * they are by then.
 *
 * What the UI may see of it, and ask of it, is in protocol.ts. The game
 * publishes the first and handles the second, and knows nothing of what
 * the UI is built with.
 */
import { Context, Layer, Schema } from "effect";

import {
  Caught,
  HEIGHT,
  Hud,
  Menu,
  Quit,
  Start,
  TogglePause,
  WIDTH,
} from "./protocol.ts";

const BASKET = { width: 64, y: HEIGHT - 24, speed: 260 };

// --- the simulation ------------------------------------------------------------
const Star = Component.define("page/Star", {
  x: Field.f32,
  y: Field.f32,
  speed: Field.f32,
});
const Stars = Query.all(Star);
const Falling = Query.all(Star).pipe(Query.writes(Star));
// One of each per game: where the basket is, and how many stars it caught.
const Basket = Singleton.define(
  "page/Basket",
  { x: Field.f32, caught: Field.i32 },
  { x: WIDTH / 2, caught: 0 }
);
const Phase = State.define("page/Phase", ["title", "playing", "paused"]);
// What happened, said by the simulation for whoever wants to know. It
// knows nothing of the sounds they are played as, nor of the UI, which hears
// `Caught` too: it is in protocol.ts.
const Started = Event.define("page/Started");
const playing = System.runIf(State.is(Phase, "playing"));

// What the player does, and the keys and buttons it is bound to. The rules
// read these, and no key: the same for every system of a tick, and the same
// in a replay, which has no keyboard.
const Move = Input.axis("page/Move", {
  negative: ["ArrowLeft", "KeyA"],
  positive: ["ArrowRight", "KeyD"],
  pad: Input.padAxis(0, 0),
});
const Drag = Input.button("page/Drag", [Input.pointerButton()]);
const Go = Input.button("page/Go", ["Enter", Input.padButton(0, 0)]);
const Leave = Input.button("page/Leave", ["KeyQ"]);
const Pause = Input.button("page/Pause", [
  "KeyP",
  "Escape",
  Input.padButton(0, 9),
]);
const Controls = Input.controls("page/Controls", [
  Move,
  Drag,
  Go,
  Leave,
  Pause,
]);

const Steer = System.tick("Steer", function* () {
  const basket = yield* Singleton.Write(Basket);
  const { delta } = yield* Time;
  let x = basket.x + (yield* Input.Read(Move)) * BASKET.speed * delta;
  // Dragged, it is where the pointer is.
  if ((yield* Input.Read(Drag)).held) {
    ({ x } = yield* Input.Pointer);
  }
  x = Math.min(WIDTH - BASKET.width / 2, Math.max(BASKET.width / 2, x));
  if (x !== basket.x) {
    basket.x = x;
  }
}).pipe(playing);

const Fall = System.tick("Fall", function* () {
  const { delta } = yield* Time;
  const random = yield* Random;
  const basket = yield* Singleton.Write(Basket);
  let caught = 0;
  (yield* Query.View(Falling)).each((star) => {
    const before = star.y;
    star.y += star.speed * delta;
    // Caught if it crossed the basket's line this tick, over the basket.
    const got =
      before < BASKET.y &&
      star.y >= BASKET.y &&
      Math.abs(star.x - basket.x) <= BASKET.width / 2;
    if (got) {
      caught++;
    }
    if (got || star.y > HEIGHT) {
      star.y = 0;
      star.x = random.range(0, WIDTH);
    }
  });
  if (caught > 0) {
    basket.caught += caught;
    (yield* Event.Emitter(Caught)).emit({ stars: caught });
  }
}).pipe(playing);

// --- what a player can ask for ---------------------------------------------------
// The game knows nothing of keys: the bindings below turn a key into one of
// these actions, which are logged like any other.
// `Start`, `Quit` and `TogglePause` are in protocol.ts, since the UI sends
// them too.
// What a level is made of. It comes from a file, so it has a schema, and it
// reaches the game as the payload of an action: a replay has it in its log
// and loads no file.
const Layout = Schema.Struct({
  name: Schema.String,
  stars: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  slowest: Schema.Finite,
  fastest: Schema.Finite,
});
const Scatter = Action.define("page/Scatter", { payload: Layout });

const handlers = [
  Action.handler(Start, function* () {
    const phase = yield* State.Setter(Phase);
    if (phase.is("title")) {
      phase.set("playing");
      (yield* Event.Emitter(Started)).emit();
      // A new game is handed the level's file again.
      yield* Assets.forget(Level);
    }
  }),
  Action.handler(Quit, function* () {
    const phase = yield* State.Setter(Phase);
    if (phase.is("title")) {
      return;
    }
    const commands = yield* Commands;
    for (const star of (yield* Query.View(Stars)).entities()) {
      commands.despawn(star);
    }
    const basket = yield* Singleton.Write(Basket);
    basket.x = WIDTH / 2;
    basket.caught = 0;
    phase.set("title");
  }),
  Action.handler(TogglePause, function* () {
    const phase = yield* State.Setter(Phase);
    if (!phase.is("title")) {
      phase.set(phase.is("playing") ? "paused" : "playing");
    }
  }),
] as const;

// The sky the level's file says, handed to the rules once it is loaded.
const scatter = Action.handler(
  Scatter,
  function* ({ fastest, slowest, stars }) {
    const commands = yield* Commands.spawns(Star);
    const random = yield* Random;
    for (let i = 0; i < stars; i++) {
      commands.spawn(
        Star.of({
          x: random.range(0, WIDTH),
          y: random.range(0, HEIGHT),
          speed: random.range(slowest, fastest),
        })
      );
    }
  }
);

// The menu's keys send what the UI's buttons send: each press, once, as the
// same action.
const Keys = System.input("page/Keys", function* () {
  const actions = yield* Action.Actions;
  if ((yield* Input.Read(Go)).pressed) {
    actions.enqueue(Start);
  }
  if ((yield* Input.Read(Leave)).pressed) {
    actions.enqueue(Quit);
  }
  if ((yield* Input.Read(Pause)).pressed) {
    actions.enqueue(TogglePause);
  }
});

// --- a level's assets ------------------------------------------------------------
// Loaded when the level starts and let go when the game leaves it: the
// picture is closed, and the next time the level starts it is fetched again.
const Level = Assets.bundle("page/Level", {
  layout: Assets.json("/level.json", Layout),
  star: Browser.image("/star.png"),
  // The level's own sound, loaded and let go with the rest of it.
  caught: Audio.sound("/caught.wav"),
});
const LevelAssets = Assets.during(Level).pipe(
  System.runIf(State.is(Phase, "playing", "paused"))
);

// Once the level's file is loaded, the sky is filled with what it says: the
// world records that it was, and a new game forgets it, in Start.
const Begin = Assets.onReady(Level, scatter, ({ layout }) => layout);

// --- drawing: the frame stage ----------------------------------------------------
// The canvas a frame system draws on is the one the UI mounts the run on,
// and the app is given it as a service, which a test gives a canvas of its
// own in place of.
export class Screen extends Context.Service<
  Screen,
  { readonly canvas: CanvasRenderingContext2D }
>()("page/Screen") {
  static readonly layer = (canvas: HTMLCanvasElement): Layer.Layer<Screen> =>
    Layer.sync(Screen, () => ({ canvas: canvas.getContext("2d")! }));
}

const Draw = System.frame("Draw", function* () {
  const { canvas } = yield* Screen;
  const { delta } = yield* Time;
  const basket = yield* Singleton.Read(Basket);
  const phase = yield* State.Reader(Phase);
  const level = yield* Assets.Status(Level);
  canvas.clearRect(0, 0, WIDTH, HEIGHT);
  canvas.fillStyle = "#c8d0e0";
  canvas.font = "16px system-ui, sans-serif";
  canvas.textAlign = "center";
  if (phase.is("title")) {
    canvas.fillText("Press Enter", WIDTH / 2, HEIGHT / 2);
  } else if (level._tag !== "Ready") {
    canvas.fillText(
      level._tag === "Failed" ? level.error.message : "Loading",
      WIDTH / 2,
      HEIGHT / 2
    );
  } else {
    const picture = level.assets.star;
    // Each star is drawn where it is by now: `alpha` of a tick further on.
    const ahead = phase.is("paused") ? 0 : (yield* Frame).alpha * delta;
    (yield* Query.View(Stars)).eachChunk((start, end, star) => {
      for (let i = start; i < end; i++) {
        const y = star.y[i]! + star.speed[i]! * ahead;
        canvas.drawImage(picture, star.x[i]! - 4, y - 4);
      }
    });
    canvas.fillStyle = phase.is("paused") ? "#5c6370" : "#78dce8";
    canvas.fillRect(basket.x - BASKET.width / 2, BASKET.y, BASKET.width, 8);
  }
});

// --- what it sounds like: the frame stage too --------------------------------------
// The sounds the page has for as long as it lasts, each by its name in the
// sheet: a cue that is not in it does not compile, and nor does a page that
// is not given the sheet. The level's own are in its bundle.
export const Sounds = Sound.sheet("page/Sounds", {
  start: "/start.wav",
  theme: "/theme.wav",
});
// Each event of the ticks since the last frame is played as a cue. The
// simulation never plays: a replay of this game is silent, and the same.
const Cues = Sound.cues("page/Cues", Sounds, ({ start }) => [
  Sound.on(Started, start),
]);
// The level's cues are made of what its bundle holds, each time it is
// loaded, and are silent while it is not.
const LevelCues = Sound.cues("page/LevelCues", Level, ({ caught }) => [
  // Two at once are a little higher than one.
  Sound.on(Caught, ({ stars }) => ({
    cue: caught,
    rate: 1 + (stars - 1) / 4,
  })),
]);
// Music is not an event but what the game, as it is, should sound like:
// said each frame, and started, turned down and stopped as that changes.
const Score = Sound.music(
  "page/Score",
  function* () {
    const phase = (yield* State.Reader(Phase)).value;
    if (phase === "title") {
      return undefined;
    }
    const { theme } = yield* Sound.Clips(Sounds);
    return { track: theme, volume: phase === "paused" ? 0.1 : 0.4 };
  },
  { fade: 0.6 }
);

// --- what the UI sees: the frame stage too -----------------------------------------
// Each is worked out once per frame and published only when it is not what
// the UI already has: while the stars fall and none is caught, the UI is
// told nothing and does nothing.
const ShowMenu = View.publish(Menu, function* () {
  return { phase: (yield* State.Reader(Phase)).value };
});
const ShowHud = View.publish(Hud, function* () {
  return {
    caught: (yield* Singleton.Read(Basket)).caught,
    level: (yield* Assets.Status(Level))._tag,
  };
});

export const Game = Plugin.make("Game", {
  plugins: [Controls, Assets.plugin, View.plugin, Sound.plugin, Begin],
  handlers,
  systems: [
    Steer,
    Fall,
    Keys,
    LevelAssets,
    Draw,
    Cues,
    LevelCues,
    Score,
    ShowMenu,
    ShowHud,
  ],
});

/** The game: what each run of the page plays. */
export const Catch = App.define({ plugins: [Game] });
