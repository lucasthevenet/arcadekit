---
title: "Devices and the input stage"
description: "Below a game's controls are the keyboard, the pointer and the gamepads, read by their codes. The input stage reads them once before each tick, and a game's own input systems issue actions from them."
---

The **devices** are the keyboard, the pointer, and the gamepads, below the [controls](input.md) a game declares. The **input stage** reads them just before each tick: it works out what the controls say, and runs the game's input systems, which issue actions of their own.

## Read the devices by their codes

`Input.plugin`, which `Input.controls` installs, provides `Input.Keyboard`, `Input.Pointer`, and `Input.Gamepads`, each read with `yield*`, a gamepad by its index: `(yield* Input.Gamepads)(0)`. They are the level below the controls, for what reads a device by its code, such as a debug key, and for the pointer's position:

```ts
import { Input, System } from "arcadekit";

const Aim = System.tick("game/Aim", function* () {
  const pointer = yield* Input.Pointer;
  const keys = yield* Input.Keyboard;
  const aim = { x: pointer.x, y: pointer.y };
  const debug = keys.pressed("F3");
});
```

- `Input.Keyboard` has `down`, `pressed`, and `released`. `Input.Pointer` has `x`, `y`, the `deltaX`, `deltaY`, `wheel`, and `locked` of [mouse look](#turn-the-camera-with-the-mouse), the same three for a button, the primary button by default, and `touch(slot)`, [a finger](#read-two-fingers-at-once). A gamepad of `Input.Gamepads` has `axis(n)` and the same three for a button. Each stage reads them as it reads a control.
- A game that reads them and leaves out the plugin doesn't compile.

## Turn the camera with the mouse

A game that turns its camera with the mouse locks the pointer to its canvas, and reads in each tick how far the pointer moved and the wheel turned:

```ts
import {
  App,
  Driver,
  Field,
  Input,
  Plugin,
  Singleton,
  System,
} from "arcadekit";
import { Browser } from "arcadekit/Browser";

const Camera = Singleton.define(
  "game/Camera",
  { yaw: Field.f64, pitch: Field.f64, distance: Field.f64 },
  { yaw: 0, pitch: 0, distance: 10 }
);

const Look = System.tick("game/Look", function* () {
  const pointer = yield* Input.Pointer;
  const camera = yield* Singleton.Write(Camera);
  if (pointer.locked) {
    camera.yaw -= pointer.deltaX * 0.003;
    camera.pitch -= pointer.deltaY * 0.003;
  }
  camera.distance = Math.min(
    50,
    Math.max(2, camera.distance + pointer.wheel * 0.01)
  );
});

const Game = Plugin.make("game/Game", {
  plugins: [Input.plugin],
  systems: [Look],
});

Browser.runMain(Driver.run(App.define({ plugins: [Game] }), { hz: 60 }), {
  target: document.querySelector("canvas")!,
  pointerLock: true,
});
```

- `deltaX` and `deltaY` are the CSS pixels the pointer moved since the previous sample. The input stage takes one before each tick, so a tick reads the movement since the tick before. They move while the pointer is locked, when `x` and `y` stay put.
- `wheel` is how far the wheel turned over the `target` since the previous sample, in the CSS pixels a page would scroll, positive toward the player. A turn the browser counts in lines is 40 pixels a line, and one in pages 800 pixels a page.
- `locked` says whether the page holds the pointer locked, whoever locked it. With `pointerLock: true`, a press on the `target` locks the pointer there. Escape lets go of it, and the next press locks it again. The app lets go of that lock when it is closed.
- A frame system reads what the last tick read, and so the same movement in every frame until the next tick. Turn the camera in a tick, as above, and draw it from the world.
- They are the axes `Input.pointerDeltaX`, `Input.pointerDeltaY`, `Input.pointerWheel`, and `Input.pointerLocked`, which is 1 while the pointer is locked. They reach the game through `Input.Report` as every axis does, so a replay turns the camera as the game did.

## Read two fingers at once

On a touch screen, `pointer.touch(slot)` is one finger on the `target`. The first finger down takes slot 0, and each one after it the lowest slot free, which it keeps until it is lifted. A thumb on the left half moves the hero while one on the right half turns the camera:

```ts
import { Field, Input, Singleton, System } from "arcadekit";

const Hero = Singleton.define(
  "game/Hero",
  { x: Field.f64, yaw: Field.f64 },
  { x: 0, yaw: 0 }
);

const Steer = System.tick("game/Steer", function* () {
  const pointer = yield* Input.Pointer;
  const hero = yield* Singleton.Write(Hero);
  for (let slot = 0; slot < 4; slot++) {
    const finger = pointer.touch(slot);
    if (!finger.held) {
      continue;
    }
    if (finger.x < 400) {
      hero.x += finger.deltaX * 0.01;
    } else {
      hero.yaw -= finger.deltaX * 0.005;
    }
  }
});
```

- A finger has `held`, `pressed`, and `released`, its place `x` and `y` from the top left of the `target`, and `deltaX` and `deltaY`, how far it moved since the previous sample. `pressed` says a new finger took the slot.
- Each finger is still the pointer, as before, so a game that reads only `x`, `y`, and the primary button plays as it did.
- A finger lifted, taken by the browser, or lost when the page loses focus, is released. Give the `target` `touch-action: none` in its CSS, or the browser takes a finger that moves for a scroll.
- Each slot is read through one view, made the first time it is read, so reading the fingers in every tick makes nothing. `Input.touch(slot)` gives the codes of a slot, which `Input.makeManualSource()` presses and moves in a test.

## Write an input system of your own

An input-stage system reads the controls, the devices, and the world, and issues any action. Picking the card under the pointer needs all three:

```ts
import {
  Action,
  Component,
  EntityId,
  Field,
  Input,
  Query,
  System,
} from "arcadekit";
import { Schema } from "effect";

const Card = Component.define("game/Card", {
  left: Field.f32,
  right: Field.f32,
});
const Cards = Query.all(Card);
const PlayCard = Action.define("game/PlayCard", {
  payload: Schema.Struct({ card: EntityId }),
});
const Pick = Input.button("game/Pick", [Input.pointerButton()]);

const Picking = System.input("game/Picking", function* () {
  if (!(yield* Input.Read(Pick)).pressed) {
    return;
  }
  const { x } = yield* Input.Pointer;
  const actions = yield* Action.Actions;
  (yield* Query.View(Cards)).each((card, entity) => {
    if (card.left <= x && x < card.right) {
      actions.enqueue(PlayCard, { card: entity });
    }
  });
});
```

- A control and the devices are read from the stage's sample, the same for every system of the stage, with the app's bindings. An action issued here is logged, and applied at the start of the next tick. The game declares `Pick` with `Input.controls`.
- `Input.Devices` is the sample itself: the buttons that are `down`, the buttons `pressed` and `released` since the previous sample, the `axes`, and the axes that `moved`. It isn't part of the game, so a system of the tick or the frame stage can't require it. A game of several players at one machine reads it, or its controls, and issues actions that carry the player. Players on several machines each report their own controls, which a tick [reads by player](input.md#read-each-players-controls).

## Run the input stage

A driver runs the input stage just before each tick. A tick doesn't read the devices, so a game that steps its app by hand runs `yield* app.input()` before each `yield* app.tick(delta)` that should receive them.

- The stage reads the devices once per run. A frame with no tick due reads nothing, and the presses in between wait for the next tick, so a quick tap between two frames is never lost.
- The world is read-only here, as in the frame stage. A system issues actions with `Actions.enqueue` and changes nothing itself. The app logs the actions and applies them at the start of the next tick.
- The stage reads events and messages through its own reader, each once. It receives what a tick's systems emitted, what its actions emitted, and `Action.Rejected`, so a system that issued an action learns that it was refused. When the stage doesn't run at all, the app keeps what was emitted for it for up to 600 ticks.
- A replay doesn't run the stage, because the log already holds what the devices and the controls reported. A tool that re-runs a game from its log ticks it with `app.tick(delta)` alone. See [replays](replays.md).

The simulation can't tell whether its devices are read. A game played from a keyboard and its replay have the same hash at every tick.

## Choose where device input comes from

`Input.Source` is where device input comes from. By default there is none, which suits a replay, a server, and most tests.

- Having no devices differs from having devices with nothing pressed. With no source, the state stays as last reported. A game fed its reports from a log or from another machine can therefore run under a driver, input stage included, and plays out the same way.
- In a page, `Browser.runMain` provides the page's keyboard, pointer, and gamepads. The pointer is a mouse, a pen, or a finger. `Browser.layer(options)` provides the same devices to a program that starts itself. [Run a game in a page](running-a-game.md#run-a-game-in-a-page) lists the options.
- A held key goes down once, and everything held is released when the page loses focus. Mouse buttons held together are tracked one by one. A key whose code isn't one of `Input.KeyCode` isn't heard. The first time a code comes that the list doesn't have, Effect's logger warns of it, once for each code, since a browser can send one the specification doesn't list yet. A key with no code, or the code `"Unidentified"`, is no key and isn't warned of.
- `App.make` listens to the devices in the app's own scope, and stops when the app is closed. The devices are heard for as long as the app is open, wherever `Browser.layer` is provided. Each app listens for itself. Reading the devices after the app is closed throws an error that says so.
- A test, a tool, or on-screen controls use `Input.makeManualSource()`, or `Test.make`, which makes the game with one. Drive it by hand with `press`, `release`, `tap`, and `move`. See [testing](testing.md).

What reading the devices costs a tick is in [performance](performance.md#idle-ticks-and-frames).

## Read more

- [Input](input.md), for the controls a game declares and reads.
- [`Input`](/reference/arcadekit/Input) and [`Browser`](/reference/arcadekit/Browser/Browser) in the API reference.
- [Ticks and frames](../concepts/ticks-and-frames.md), for the three stages.
