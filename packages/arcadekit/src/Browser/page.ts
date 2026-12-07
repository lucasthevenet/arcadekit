import { Effect, Layer, Scheduler } from "effect";

import * as Assets from "../Assets.ts";
import { fetching, fetchingFrom } from "../AssetsFetching.ts";
import * as Driver from "../Driver.ts";
import * as Input from "../Input.ts";
import type { Options } from "./Browser.ts";
import { listen } from "./devices.ts";
import { layerSound } from "./webAudio.ts";

/** Whether the page's document is hidden, as when another tab is shown. */
const hidden = (): boolean => document.visibilityState === "hidden";

/**
 * The page's display, `Browser.display`.
 *
 * @internal
 */
export const display: Driver.DisplayShape = {
  request(callback) {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  },
  hidden,
  onVisibilityChange(listener) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

/**
 * The script of the worker whose timer calls a hidden page's frames. Given a
 * period in milliseconds, it posts a message once per period. Given 0, it
 * stops.
 */
const TICKER =
  "let timer;onmessage=(event)=>{clearInterval(timer);if(event.data>0){timer=setInterval(()=>postMessage(0),event.data)}}";

/** How often a hidden page's frame is due: 60 times a second. */
const PERIOD = 1000 / 60;

/**
 * The page's display with `whenHidden: "play"`. While the page is shown, a
 * frame is due on each repaint. While it is hidden, a frame is due on each
 * tick of a worker's timer, which a hidden page doesn't slow down as it does
 * its own. It is never hidden.
 *
 * It holds the worker, and listens to the page, while it is used: while a
 * loop watches it or a frame is asked of it. So it needs no scope, and a run
 * it is provided to keeps it for as long as the run goes on, whatever the
 * Effect it was provided to.
 */
const playing = (): Driver.DisplayShape => {
  // The callbacks waiting for the next frame, and the repaint asked for
  // them. A hidden page doesn't repaint: a repaint asked for before it was
  // hidden comes once it is shown.
  let waiting: ((now: number) => void)[] = [];
  let repaint: number | undefined;
  let watchers = 0;
  // The worker and its script, while the display is used.
  let held: { readonly worker: Worker; readonly url: string } | undefined;
  const ask = (): void => {
    if (repaint === undefined && waiting.length > 0 && !hidden()) {
      repaint = requestAnimationFrame((now) => {
        repaint = undefined;
        serve(now);
      });
    }
  };
  const follow = (): void => {
    held?.worker.postMessage(hidden() ? PERIOD : 0);
    ask();
  };
  const hold = (): void => {
    if (held !== undefined) {
      return;
    }
    const url = URL.createObjectURL(
      new Blob([TICKER], { type: "text/javascript" })
    );
    const worker = new Worker(url);
    worker.onmessage = () => {
      // A tick posted just before the page was shown comes late.
      if (hidden()) {
        serve(performance.now());
      }
    };
    held = { worker, url };
    document.addEventListener("visibilitychange", follow);
    follow();
  };
  const release = (): void => {
    if (held === undefined || watchers > 0 || waiting.length > 0) {
      return;
    }
    document.removeEventListener("visibilitychange", follow);
    if (repaint !== undefined) {
      cancelAnimationFrame(repaint);
      repaint = undefined;
    }
    held.worker.terminate();
    URL.revokeObjectURL(held.url);
    held = undefined;
  };
  // A callback that asks for the next frame asks in this one, so the worker
  // is let go only when no one asked again.
  const serve = (now: number): void => {
    const due = waiting;
    waiting = [];
    for (const callback of due) {
      callback(now);
    }
    release();
  };
  return {
    request(callback) {
      waiting.push(callback);
      hold();
      ask();
      return () => {
        const at = waiting.indexOf(callback);
        if (at !== -1) {
          waiting.splice(at, 1);
        }
        if (waiting.length === 0 && repaint !== undefined) {
          cancelAnimationFrame(repaint);
          repaint = undefined;
        }
        release();
      };
    },
    hidden: () => false,
    onVisibilityChange: () => {
      watchers++;
      hold();
      let watching = true;
      return () => {
        if (watching) {
          watching = false;
          watchers--;
          release();
        }
      };
    },
  };
};

/**
 * Runs `task` in a task of its own, and returns a function that cancels it.
 * While the page is hidden, the task is a `MessageChannel`'s message, which a
 * hidden page doesn't slow down. A `setTimeout` waits up to a second there.
 */
const immediate = (task: () => void): (() => void) => {
  if (!hidden()) {
    const timer = setTimeout(task, 0);
    return () => clearTimeout(timer);
  }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    task();
  };
  port2.postMessage(undefined);
  return () => port1.close();
};

/**
 * The page's display, and Effect's scheduler, by `whenHidden`:
 * `Browser.layerDisplay`.
 *
 * @internal
 */
export const shown = (
  options: Pick<Options, "whenHidden">
): Layer.Layer<never> =>
  options.whenHidden === "play"
    ? Layer.mergeAll(
        Layer.sync(Driver.Display, playing),
        Layer.succeed(
          Scheduler.Scheduler,
          new Scheduler.MixedScheduler("async", immediate)
        )
      )
    : Driver.layer(display);

/**
 * The page's display and devices, and its sound unless `sounds` is `false`:
 * `Browser.layer`.
 *
 * @internal
 */
export const layer = (options: Options): Layer.Layer<never> => {
  // A path is read against the document's base, as `fetch` reads it, where
  // HttpClient reads it against the page's address. A loader of the game's
  // own, provided around this layer, is kept.
  const loader = Layer.effect(
    Assets.Loader,
    Effect.map(Assets.Loader, (given) =>
      given === fetching
        ? fetchingFrom((url) => new URL(url, document.baseURI).href)
        : given
    )
  );
  const page = Layer.mergeAll(
    loader,
    shown(options),
    Layer.succeed(Input.Source, {
      listen: Effect.gen(function* () {
        const fork = Effect.runForkWith(yield* Effect.context<never>());
        const listening = yield* Effect.acquireRelease(
          Effect.sync(() =>
            listen(options, (message) => fork(Effect.logWarning(message)))
          ),
          (listening) => Effect.sync(listening.stop)
        );
        return listening.listener;
      }),
    })
  ) as Layer.Layer<never>;
  return options.sounds === false
    ? page
    : Layer.merge(
        page,
        // Its sound sleeps while the page's own document is hidden.
        Layer.provide(
          layerSound(options.sounds ?? [], options),
          Layer.merge(Driver.layer(display), loader)
        )
      );
};
