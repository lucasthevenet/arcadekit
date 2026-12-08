/**
 * Stand-ins for what a page gives a game, and a game that flies a ship in
 * one, which the tests of a page share.
 */
import { vi } from "@effect/vitest";
import { Effect } from "effect";
import { Socket } from "effect/socket";

import {
  Commands,
  Component,
  Field,
  Input,
  Plugin,
  Query,
  System,
  Time,
} from "../src/index.ts";

export const Ship = Component.define("br/Ship", {
  x: Field.f32,
  shots: Field.i32,
});
export const Ships = Query.all(Ship).pipe(Query.writes(Ship));

/** Lets what is waiting on a promise or a timer run. */
export const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

// A game steered with the keyboard, through the picture in the world.
export const Steer = System.tick("Steer", function* () {
  const keys = yield* Input.Keyboard;
  const { delta } = yield* Time;
  (yield* Query.View(Ships)).each((ship) => {
    if (keys.down("ArrowLeft")) {
      ship.x -= 10 * delta;
    }
    if (keys.down("ArrowRight")) {
      ship.x += 10 * delta;
    }
    if (keys.pressed("Space")) {
      ship.shots += 1;
    }
  });
});
export const Flying = Plugin.make("Flying", {
  plugins: [Input.plugin],
  systems: [Steer],
  setup: Effect.map(Commands.spawns(Ship), (commands) => {
    commands.spawn(Ship.of({ x: 0, shots: 0 }));
  }),
});

/** An event target that counts who is listening. */
export class Listened extends EventTarget {
  readonly listening = new Map<string, number>();
  box: { left: number; top: number } | undefined;

  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null
  ): void {
    this.listening.set(type, (this.listening.get(type) ?? 0) + 1);
    super.addEventListener(type, listener);
  }

  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null
  ): void {
    this.listening.set(type, (this.listening.get(type) ?? 0) - 1);
    super.removeEventListener(type, listener);
  }

  get total(): number {
    let total = 0;
    for (const count of this.listening.values()) {
      total += count;
    }
    return total;
  }

  getBoundingClientRect = (): { left: number; top: number } =>
    this.box ?? { left: 0, top: 0 };

  /** Sends an event with these fields, and says whether its default was prevented. */
  send(type: string, fields: Record<string, unknown> = {}): boolean {
    const event = Object.assign(
      new globalThis.Event(type, { cancelable: true }),
      fields
    );
    this.dispatchEvent(event);
    return event.defaultPrevented;
  }
}

/** Stand-ins for what a page gives a frame loop, and a way to repaint. */
export const makePage = () => {
  const requested = new Map<number, (now: number) => void>();
  let ids = 0;
  const visibility = new Set<() => void>();
  const document = {
    visibilityState: "visible",
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        visibility.add(listener);
      }
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") {
        visibility.delete(listener);
      }
    },
  };
  const window = new Listened();
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    requested.set(++ids, callback);
    return ids;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    requested.delete(id);
  });
  vi.stubGlobal("document", document);
  // In a page the window is the global object.
  vi.stubGlobal("addEventListener", window.addEventListener.bind(window));
  vi.stubGlobal("removeEventListener", window.removeEventListener.bind(window));
  return {
    requested,
    visibility,
    window,
    repaint(now: number): void {
      const due = Array.from(requested.values());
      requested.clear();
      for (const callback of due) {
        callback(now);
      }
    },
    /** The tab goes out of sight, and whoever watches is told. */
    hide(): void {
      document.visibilityState = "hidden";
      for (const listener of Array.from(visibility)) {
        listener();
      }
    },
    show(): void {
      document.visibilityState = "visible";
      for (const listener of Array.from(visibility)) {
        listener();
      }
    },
  };
};

/**
 * Stand-ins for the workers a page makes from a script in a Blob URL. Each
 * runs its script, and `fire` fires the timer the script set.
 */
export const makeWorkers = () => {
  const scripts = new Map<string, string>();
  const revoked: string[] = [];
  vi.stubGlobal(
    "Blob",
    class {
      constructor(readonly parts: string[]) {}
    }
  );
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:page/${scripts.size}`;
    scripts.set(url, (blob as unknown as { parts: string[] }).parts.join(""));
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revoked.push(url);
  });
  class Worker {
    onmessage: (() => void) | null = null;
    terminated = false;
    /** The period of the script's timer, while one is set. */
    every: number | undefined;
    timer: (() => void) | undefined;
    readonly receive: (event: { data: unknown }) => void;
    constructor(readonly url: string) {
      // The script, with the worker's own postMessage and timer.
      // oxlint-disable-next-line no-implied-eval -- it runs the page's worker script, as a worker would.
      this.receive = new Function(
        "postMessage",
        "setInterval",
        "clearInterval",
        `let onmessage;${scripts.get(url)};return onmessage;`
      )(
        () => this.onmessage?.(),
        (tick: () => void, every: number) => {
          this.timer = tick;
          this.every = every;
        },
        () => {
          this.timer = undefined;
          this.every = undefined;
        }
      );
      made.push(this);
    }
    postMessage(data: unknown): void {
      if (!this.terminated) {
        this.receive({ data });
      }
    }
    terminate(): void {
      this.terminated = true;
      this.timer = undefined;
    }
    fire(): void {
      this.timer?.();
    }
  }
  const made: Worker[] = [];
  vi.stubGlobal("Worker", Worker);
  return { made, scripts, revoked };
};

/**
 * Stand-ins for the page's message channels, whose messages wait until the
 * test delivers them.
 */
export const makeChannels = () => {
  let posted: (() => void)[] = [];
  vi.stubGlobal(
    "MessageChannel",
    class {
      readonly port1 = {
        onmessage: null as (() => void) | null,
        closed: false,
        close(): void {
          this.closed = true;
        },
      };
      readonly port2 = {
        postMessage: (): void => {
          posted.push(() => {
            if (!this.port1.closed) {
              this.port1.onmessage?.();
            }
          });
        },
      };
    }
  );
  return {
    /** Delivers every message posted, and those posted meanwhile. */
    flush(): void {
      while (posted.length > 0) {
        const due = posted;
        posted = [];
        for (const deliver of due) {
          deliver();
        }
      }
    },
  };
};

/** A WebSocket that a test opens and speaks through by hand. */
export class StubSocket implements Socket.WebSocketLike {
  readyState = 0;
  readonly sent: (string | Uint8Array)[] = [];
  private readonly listeners = new Map<
    string,
    Set<(event: Socket.WebSocketEvent) => void>
  >();
  addEventListener(
    type: string,
    listener: (event: Socket.WebSocketEvent) => void
  ): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(
    type: string,
    listener: (event: Socket.WebSocketEvent) => void
  ): void {
    this.listeners.get(type)?.delete(listener);
  }
  private emit(type: string, event: Socket.WebSocketEvent): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }
  say(data: string | Uint8Array): void {
    this.emit("message", { data });
  }
  close(): void {
    this.readyState = 3;
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
}

/** What a page that plays on while it is hidden is given: no gamepads, and no sound. */
export const hiddenOptions = {
  gamepads: () => [],
  sounds: false,
  whenHidden: "play",
} as const;
