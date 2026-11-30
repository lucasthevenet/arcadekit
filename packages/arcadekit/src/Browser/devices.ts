import * as Input from "../Input.ts";
import type { GamepadLike, Options, PointerTarget } from "./Browser.ts";

const isPad = (code: string): boolean => code.startsWith("Pad");
const isPointer = (code: string): boolean => code.startsWith("Pointer");

// The CSS pixels a wheel's turn counts for, by its `deltaMode`: a turn in
// pixels, in lines or in pages.
const PIXELS = [1, 40, 800];

/** What a page's document says of its pointer's lock. */
interface Locks extends EventTarget {
  readonly pointerLockElement?: unknown;
  readonly exitPointerLock?: () => void;
}

/** A finger on the target, in the slot it took when it came down. */
class Finger {
  /** Its `pointerId` while it is down, and undefined while the slot is free. */
  id: number | undefined = undefined;
  /** How far it moved since the last sample. */
  movedX = 0;
  movedY = 0;
  private placed = false;
  private x = 0;
  private y = 0;

  constructor(readonly codes: Input.TouchCodes) {}

  /** Moves it to a place. A finger that has just come down moved nowhere. */
  moveTo(x: number, y: number): void {
    if (this.placed) {
      this.movedX += x - this.x;
      this.movedY += y - this.y;
    }
    this.placed = true;
    this.x = x;
    this.y = y;
  }

  lift(): void {
    this.id = undefined;
    this.placed = false;
  }
}

/**
 * Listens to the page's keyboard, pointer and gamepads, for `Browser.layer`'s
 * input source, until stopped.
 *
 * @internal
 */
export const listen = (
  options: Options,
  warn: (message: string) => void
): { readonly listener: Input.Listener; readonly stop: () => void } => {
  const state = Input.makeManualSource();
  const page: EventTarget = options.window ?? globalThis;
  const target: PointerTarget = options.target ?? page;
  const prevented = new Set(options.preventDefault ?? []);
  const deadzone = options.deadzone ?? 0.1;
  const gamepads =
    options.gamepads ??
    ((): ArrayLike<GamepadLike | null> =>
      typeof navigator !== "undefined" &&
      typeof navigator.getGamepads === "function"
        ? navigator.getGamepads()
        : []);
  const stops: (() => void)[] = [];
  const on = <E extends Event>(
    where: EventTarget,
    type: string,
    listener: (event: E) => void
  ): void => {
    where.addEventListener(type, listener as EventListener);
    stops.push(() =>
      where.removeEventListener(type, listener as EventListener)
    );
  };
  // The empty code of a virtual keyboard, and the code of a key the browser
  // could not name, are no key a game can name: they are not heard, and
  // nothing is said of them.
  const dropped = new Set(["", "Unidentified"]);
  const heard = (code: string): code is Input.KeyCode => {
    if (Input.isKeyCode(code)) {
      return true;
    }
    if (!dropped.has(code)) {
      dropped.add(code);
      warn(
        `The page sent a key whose code is "${code}", which is none of Input.KeyCode's, and it is not heard: no control and no Input.Keyboard can read it. Input.KeyCode is the UI Events specification's list, and a browser can send a code the list does not have yet. Report the code at https://github.com/lucasthevenet/arcadekit/issues, so that it is added. This is said once for each code.`
      );
    }
    return false;
  };
  on(page, "keydown", (event: KeyboardEvent) => {
    const { code } = event;
    if (!heard(code)) {
      return;
    }
    if (prevented.has(code)) {
      event.preventDefault();
    }
    // A key held down repeats; it went down once.
    if (!event.repeat) {
      state.press(code);
    }
  });
  on(page, "keyup", (event: KeyboardEvent) => {
    const { code } = event;
    if (!heard(code)) {
      return;
    }
    if (prevented.has(code)) {
      event.preventDefault();
    }
    state.release(code);
  });
  // The fingers on the target, by slot. Each takes the lowest slot free when
  // it comes down, and keeps it until it is lifted.
  const fingers: Finger[] = [];
  const fingerOf = (event: PointerEvent): Finger | undefined =>
    event.pointerType === "touch"
      ? fingers.find((finger) => finger.id === event.pointerId)
      : undefined;
  const liftFinger = (event: PointerEvent): void => {
    const finger = fingerOf(event);
    if (finger !== undefined) {
      state.release(finger.codes.down);
      finger.lift();
    }
  };
  // A page that loses the keyboard is not told when a key goes up.
  on(page, "blur", () => {
    state.releaseAll((code) => !isPad(code));
    for (const finger of fingers) {
      finger.lift();
    }
  });
  // How far the pointer moved and the wheel turned since the last sample.
  let movedX = 0;
  let movedY = 0;
  let turned = 0;
  on(target, "wheel", (event: WheelEvent) => {
    turned += event.deltaY * (PIXELS[event.deltaMode] ?? 1);
  });
  // The document is told when the pointer is locked or let go, with an event
  // that doesn't bubble to the window.
  const locks: Locks | undefined =
    typeof document === "undefined" ? undefined : document;
  const locked = (): boolean => (locks?.pointerLockElement ?? null) !== null;
  const readLock = (): void =>
    state.move(Input.pointerLocked, locked() ? 1 : 0);
  readLock();
  if (locks !== undefined) {
    on(locks, "pointerlockchange", readLock);
  }
  const place = (event: PointerEvent): void => {
    const box = target.getBoundingClientRect?.();
    const x = event.clientX - (box?.left ?? 0);
    const y = event.clientY - (box?.top ?? 0);
    state.move(Input.pointerX, x);
    state.move(Input.pointerY, y);
    const finger = fingerOf(event);
    if (finger !== undefined) {
      finger.moveTo(x, y);
      state.move(finger.codes.x, x);
      state.move(finger.codes.y, y);
    }
  };
  // A page reports one press, when the first button goes down, and one
  // release, when the last goes up. A button that changes while another is
  // held comes as a move, and `buttons` says which are down by then: a bit
  // each, in an order of their own.
  const BITS: readonly (readonly [bit: number, button: number])[] = [
    [1, 0],
    [2, 2],
    [4, 1],
    [8, 3],
    [16, 4],
  ];
  // Whether a press on the target began what is held now.
  let held = false;
  const letGo = (): void => {
    held = false;
    state.releaseAll(isPointer);
  };
  /** Syncs the buttons held down with the ones the page reports. */
  const follow = (buttons: number): void => {
    for (const [bit, button] of BITS) {
      const code = Input.pointerButton(button);
      if ((buttons & bit) === 0) {
        state.release(code);
      } else {
        state.press(code);
      }
    }
  };
  on(target, "pointerdown", (event: PointerEvent) => {
    if (event.pointerType === "touch") {
      let finger = fingers.find((one) => one.id === undefined);
      if (finger === undefined) {
        finger = new Finger(Input.touch(fingers.length));
        fingers.push(finger);
      }
      finger.id = event.pointerId;
      state.press(finger.codes.down);
    }
    place(event);
    held = true;
    state.press(Input.pointerButton(event.button));
    if (event.buttons > 0) {
      follow(event.buttons);
    }
    if (options.pointerLock === true && !locked()) {
      // A browser may refuse, as it does a press just after Escape let go of
      // the lock: the pointer stays as it is.
      void Promise.resolve(target.requestPointerLock?.()).catch(() => {});
    }
  });
  // On the page, so that a button let go outside the target is let go.
  on(page, "pointermove", (event: PointerEvent) => {
    place(event);
    // A move made by hand may not say how far it went.
    movedX += event.movementX ?? 0;
    movedY += event.movementY ?? 0;
    if (!held || typeof event.buttons !== "number") {
      return;
    }
    if (event.buttons === 0) {
      // Let go where the page could not hear of it.
      letGo();
    } else {
      follow(event.buttons);
    }
  });
  on(page, "pointerup", (event: PointerEvent) => {
    place(event);
    liftFinger(event);
    state.release(Input.pointerButton(event.button));
    if (event.buttons === 0) {
      letGo();
    } else if (event.buttons > 0) {
      follow(event.buttons);
    }
  });
  on(page, "pointercancel", (event: PointerEvent) => {
    liftFinger(event);
    letGo();
  });

  // Gamepads send no events worth having: they are read when sampled.
  let knownButtons = new Set<Input.PadButtonCode>();
  let knownAxes = new Set<Input.PadAxisCode>();
  const round = (value: number): number =>
    Math.abs(value) < deadzone ? 0 : Math.round(value * 100) / 100;
  const readPads = (): void => {
    const buttons = new Set<Input.PadButtonCode>();
    const axes = new Set<Input.PadAxisCode>();
    const pads = gamepads();
    for (let p = 0; p < pads.length; p++) {
      const pad = pads[p];
      if (pad === null || pad === undefined || !pad.connected) {
        continue;
      }
      for (let b = 0; b < pad.buttons.length; b++) {
        const code = Input.padButton(pad.index, b);
        buttons.add(code);
        if (pad.buttons[b]!.pressed) {
          state.press(code);
        } else {
          state.release(code);
        }
      }
      for (let a = 0; a < pad.axes.length; a++) {
        const code = Input.padAxis(pad.index, a);
        axes.add(code);
        state.move(code, round(pad.axes[a]!));
      }
    }
    // A gamepad that was unplugged lets go of everything.
    for (const code of knownButtons) {
      if (!buttons.has(code)) {
        state.release(code);
      }
    }
    for (const code of knownAxes) {
      if (!axes.has(code)) {
        state.move(code, 0);
      }
    }
    knownButtons = buttons;
    knownAxes = axes;
  };
  let stopped = false;
  return {
    listener: {
      sample() {
        if (stopped) {
          throw new Error(
            "The page's devices were read after they were let go: the app that listened to them was closed. They would say nothing for ever: read them through an app that is open."
          );
        }
        readPads();
        state.move(Input.pointerDeltaX, movedX);
        state.move(Input.pointerDeltaY, movedY);
        state.move(Input.pointerWheel, turned);
        movedX = 0;
        movedY = 0;
        turned = 0;
        for (const finger of fingers) {
          state.move(finger.codes.deltaX, finger.movedX);
          state.move(finger.codes.deltaY, finger.movedY);
          finger.movedX = 0;
          finger.movedY = 0;
        }
        return state.sample();
      },
    },
    stop() {
      stopped = true;
      for (const stop of stops) {
        stop();
      }
      // The lock it took goes with it, so that the pointer shows again.
      if (
        options.pointerLock === true &&
        locks?.pointerLockElement === target
      ) {
        locks.exitPointerLock?.();
      }
    },
  };
};
