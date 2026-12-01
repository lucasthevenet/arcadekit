import { Context } from "effect";

import type * as Action from "./Action.ts";
import type { Bridge, Sent } from "./View.ts";

/**
 * The actions a UI has sent, for the input stage. Publishing is `View.Port`,
 * which a system of the input stage cannot require.
 * @internal
 */
export class Intake extends Context.Service<
  Intake,
  { readonly take: () => readonly Sent[] }
>()("arcadekit/View.Intake") {}

/**
 * The events a UI listens to, for the app to hand it once each frame is
 * drawn. `tell` hands the UI what the ticks emitted of them since the frame
 * before, and reads nothing when the UI listens to none. It is undefined
 * where no UI is there, and the app then keeps no event for it.
 * @internal
 */
export class Outlet extends Context.Service<
  Outlet,
  { readonly tell: (() => void) | undefined }
>()("arcadekit/View.Outlet") {}

/** @internal What the UI of an app is handed its bridge by, if it has a UI. */
export type Mount = (ui: Bridge<Action.Any>) => void | (() => void);

/** @internal The UI an app hands its bridge to: `Driver.start` and `Test.make` provide it. */
export const Ui = Context.Reference<Mount | undefined>("arcadekit/View.Ui", {
  defaultValue: () => undefined,
});
