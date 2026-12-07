/**
 * The `@arcadekit/effect-ui` entry point, which plays arcadekit games in an
 * Effect UI app.
 *
 *   import { Bridge, Canvas } from "@arcadekit/effect-ui"
 *
 * `Bridge` makes what the UI and the game share, and `Canvas` the canvas that
 * plays runs on a bridge's stage. Each module has its own entry point too,
 * such as `@arcadekit/effect-ui/Bridge`.
 * `arcadekit`, `effect` and `@effect/ui` are peer dependencies, so an app has
 * one copy of each.
 */
export * as Bridge from "./Bridge.ts";
export * as Canvas from "./Canvas.ts";
