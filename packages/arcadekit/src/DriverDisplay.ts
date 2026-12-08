import { Context } from "effect";

import type { DisplayShape } from "./Driver.ts";

/**
 * A display for environments without a screen: a 60 frames per second timer,
 * never hidden. It holds no state.
 */
const timerDisplay: DisplayShape = {
  request(callback) {
    const id = setTimeout(() => callback(performance.now()), 1000 / 60);
    return () => clearTimeout(id);
  },
  hidden: () => false,
  onVisibilityChange: () => () => {},
};

/**
 * The screen a frame loop follows, `Driver.Display`: the timer unless one is
 * provided.
 *
 * @internal
 */
export const Display: Context.Reference<DisplayShape> =
  Context.Reference<DisplayShape>("arcadekit/Driver.Display", {
    defaultValue: () => timerDisplay,
  });

/**
 * The listeners of a display that passes on what another tells it. It
 * watches that one once, while it has listeners, and tells them all of every
 * change it hears of.
 */
const relay = (
  first: DisplayShape | undefined
): {
  readonly watch: (listener: () => void) => () => void;
  readonly tell: () => void;
  readonly from: (next: DisplayShape | undefined) => void;
} => {
  let source = first;
  const listeners = new Set<() => void>();
  let unwatch: (() => void) | undefined;
  const tell = (): void => {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };
  return {
    watch(listener) {
      // Wrapped, so that the same function given twice is two listeners.
      const own = (): void => listener();
      listeners.add(own);
      unwatch ??= source?.onVisibilityChange(tell);
      return () => {
        if (listeners.delete(own) && listeners.size === 0) {
          unwatch?.();
          unwatch = undefined;
        }
      };
    },
    tell,
    from(next) {
      unwatch?.();
      source = next;
      unwatch = listeners.size > 0 ? next?.onVisibilityChange(tell) : undefined;
    },
  };
};

/**
 * The display of one run, made from the one provided to it: hidden while that
 * one is, as a hidden tab hides it, and while the run is set aside. The run's
 * loop and the app it plays watch it, and it watches the provided one once,
 * so the run lets go of the provided one when they let go of it.
 *
 * @internal
 */
export const ownDisplay = (
  provided: DisplayShape
): {
  readonly display: DisplayShape;
  readonly aside: boolean;
  readonly setAside: (aside: boolean) => void;
} => {
  let aside = false;
  const told = relay(provided);
  return {
    display: {
      request: (callback) => provided.request(callback),
      hidden: () => aside || provided.hidden(),
      onVisibilityChange: told.watch,
    },
    get aside() {
      return aside;
    },
    setAside(value) {
      if (aside !== value) {
        aside = value;
        told.tell();
      }
    },
  };
};

/**
 * The display an app's plugins and systems read as `Driver.Display`: that of
 * the run that plays the app, which the run's loop points it at with `follow`
 * as it begins, and at none as it ends. Played by no run, it is never hidden,
 * watches nothing, and its frames are those of `provided`, the display the
 * app was made with.
 *
 * @internal
 */
export const following = (
  provided: DisplayShape
): {
  readonly display: DisplayShape;
  readonly follow: (run: DisplayShape | undefined) => void;
} => {
  let run: DisplayShape | undefined;
  const told = relay(undefined);
  const hidden = (): boolean => run?.hidden() === true;
  return {
    display: {
      request: (callback) => (run ?? provided).request(callback),
      hidden,
      onVisibilityChange: told.watch,
    },
    follow(next) {
      if (next === run) {
        return;
      }
      const was = hidden();
      run = next;
      told.from(next);
      if (hidden() !== was) {
        told.tell();
      }
    },
  };
};

/**
 * Of each app, what points the display its plugins read at the display of
 * the run that plays it: `App.make` keeps it here, and a driver's loop calls
 * it.
 *
 * @internal
 */
export const followers = new WeakMap<
  object,
  (run: DisplayShape | undefined) => void
>();

/**
 * Calls `shown` each time `display` is shown again after it was hidden, and
 * returns what stops it.
 *
 * @internal
 */
export const whenShown = (
  display: DisplayShape,
  shown: () => void
): (() => void) => {
  let hidden = display.hidden();
  return display.onVisibilityChange(() => {
    const now = display.hidden();
    if (hidden && !now) {
      shown();
    }
    hidden = now;
  });
};
