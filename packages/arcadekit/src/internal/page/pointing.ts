/** Where the pointer of a page is, for a node that asks. The controls of a page have hands of their own. */
import type { Pointer } from "../../input/Devices.js"
import type { Live } from "../node/tree.js"

interface Spot { readonly x: number; readonly y: number }
/** A place in what a surface is drawn on, from 0 to 1. */
interface Aim extends Spot { readonly on: object }
interface Finger { readonly landed: Aim; at: Aim }

export class Pointing {
  /** What each surface shows, and how large it is. */
  private readonly surfaces = new WeakMap<object, { readonly root: Live; readonly size: readonly [number, number] }>()
  /** The fingers that are down, in the order they came. The first one is the one that counts, as for `Input.pointer`. */
  private readonly fingers = new Map<number, Finger>()
  /** Where a finger went down that has lifted since the last tick, which has not heard of the tap yet. */
  private lifted: Aim | undefined
  /** Where the mouse is. */
  private rests: Aim | undefined

  /** This surface shows this node now. */
  shows(on: object, root: Live, size: readonly [number, number]) {
    this.surfaces.set(on, { root, size })
  }

  /** What the game hears of a pointer, on a surface or on none. */
  hear(on: object | null, { id, type, device, x, y }: Pointer) {
    const at = on ? { on, x, y } : undefined, finger = this.fingers.get(id)
    if (device !== "touch") this.rests = type === "cancel" ? undefined : at
    else if (type === "up" || type === "cancel") {
      if (finger && type === "up") this.lifted = finger.landed
      this.fingers.delete(id)
    } else if (at && type === "down") this.fingers.set(id, { landed: at, at })
    else if (at && finger) finger.at = at
  }

  /** The tick is over, and has heard of every tap. */
  heard() {
    this.lifted = undefined
  }

  /** Where the pointer is on the surface that shows this node, in units of that. */
  on(root: Live): Spot | undefined {
    const [finger] = this.fingers.values(), at = finger?.at ?? this.lifted ?? this.rests, surface = at && this.surfaces.get(at.on)
    return surface?.root === root ? { x: at!.x * surface.size[0], y: at!.y * surface.size[1] } : undefined
  }
}
