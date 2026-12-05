/**
 * A platformer that the tests of input share, and how a test gives an app a
 * source of input worked by hand.
 */
import { Effect } from "effect";

import {
  App,
  Field,
  Frame,
  Input,
  Singleton,
  System,
  Time,
} from "../src/index.ts";

export const withSource =
  (source: Input.Listener) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provide(effect, Input.layer(source));

export const Jump = Input.button("pf/Jump", ["Space", Input.padButton(0, 0)]);
export const Move = Input.axis("pf/Move", {
  negative: ["ArrowLeft", "KeyA"],
  positive: ["ArrowRight", "KeyD"],
  pad: Input.padAxis(0, 0),
});
export const Hero = Singleton.define(
  "pf/Hero",
  { x: Field.f64, y: Field.f64, rise: Field.f64, jumps: Field.i32 },
  { x: 0, y: 0, rise: 0, jumps: 0 }
);
// The rules read what the player does, and no key.
export const Run = System.tick("pf/Run", function* () {
  const hero = yield* Singleton.Write(Hero);
  const { delta } = yield* Time;
  hero.x += 6 * (yield* Input.Read(Move)) * delta;
  if ((yield* Input.Read(Jump)).pressed && hero.y === 0) {
    hero.rise = 12;
    hero.jumps += 1;
  }
  hero.rise -= 30 * delta;
  hero.y = Math.max(0, hero.y + hero.rise * delta);
  if (hero.y === 0) {
    hero.rise = 0;
  }
});
// What draws it flashes once for each press of the jump.
export const flashes: number[] = [];
export const Flash = System.frame("pf/Flash", function* () {
  if ((yield* Input.Read(Jump)).pressed) {
    flashes.push((yield* Frame).count);
  }
});
// A settings menu: R, then the key the jump is to be, with the pad's B.
export const Menu = System.local(() => ({ asking: false }));
export const Settings = System.input("pf/Settings", function* () {
  const menu = yield* System.Kept(Menu);
  const { pressed } = yield* Input.Devices;
  if (!menu.asking) {
    menu.asking = pressed.includes("KeyR");
    return;
  }
  const key = pressed.find(Input.isKeyCode);
  if (key !== undefined) {
    yield* Input.rebind(Jump, [key, Input.padButton(0, 1)]);
    menu.asking = false;
  }
});
export const Controls = Input.controls("pf/Controls", [Jump, Move]);
export const Platformer = App.define({
  plugins: [Controls],
  systems: [Run, Flash, Settings],
});
