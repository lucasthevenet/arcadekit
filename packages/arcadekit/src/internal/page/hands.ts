/**
 * What the players of one machine do with the controls of a page: which control has the focus, what a pointer is over, and
 * what is held. The layout says where the controls are. What a player does is kept until the next beat, so it happens in
 * the order of a tick like everything else that nodes hear.
 */
import * as Effect from "effect/Effect"
import { actions, button, key, pad } from "../../input/actions.js"
import type { Pointer } from "../../input/Devices.js"
import { holderOf, inside, modalOf } from "../node/routing.js"
import { type Live, type Run, type Tree, within } from "../node/tree.js"
import type { Settled } from "./layout.js"

/**
 * What moves the focus between controls and uses the one that has it. List it in the `actions` of the page, so that a
 * gamepad works and a player can bind other keys.
 */
export const Keys = actions("UI", {
  Up: button([key("ArrowUp"), pad("Up")], { repeat: true }),
  Down: button([key("ArrowDown"), pad("Down")], { repeat: true }),
  Left: button([key("ArrowLeft"), pad("Left")], { repeat: true }),
  Right: button([key("ArrowRight"), pad("Right")], { repeat: true }),
  Accept: button([key("Enter"), key("Space"), pad("South")]),
  Cancel: button([key("Escape"), pad("East")])
})

interface Way {
  readonly axis: "x" | "y"
  readonly by: 1 | -1
}
const ways: ReadonlyMap<string, Way> = new Map([
  [Keys.Up.id, { axis: "y", by: -1 }], [Keys.Down.id, { axis: "y", by: 1 }],
  [Keys.Left.id, { axis: "x", by: -1 }], [Keys.Right.id, { axis: "x", by: 1 }]
])
const accept = Keys.Accept.id, moves: ReadonlySet<string> = new Set(ways.keys())
const presses: ReadonlySet<string> = new Set([accept]), turns: ReadonlySet<string> = new Set([accept, Keys.Left.id, Keys.Right.id])

/** What a control says about what is done with it now. */
export interface Now {
  /** It has the focus, and its player uses keys, a gamepad or a screen reader. After a click nothing has to show it. */
  readonly focused: boolean
  /** A mouse or a pen is over it. */
  readonly hovered: boolean
  /** It is pressed and would be used if the player let go now. */
  readonly held: boolean
  readonly disabled: boolean
}

/** The controls of one surface as they were drawn last, back to front. */
interface Picture {
  readonly size: readonly [number, number]
  readonly records: readonly Settled[]
}
interface Hand {
  readonly device: Pointer["device"]
  readonly picture: object
  x: number
  y: number
  over: Settled | undefined
  /** What it went down on, until it lifts. `null` stands for the game. */
  on: Live | null | undefined
  /** Whether it pressed with what presses a button, such as the left button of a mouse. */
  readonly first: boolean
}
interface Kept {
  readonly node: Live
  /** Where it was last, to go on near there when it is gone. */
  readonly rect?: Settled["rect"]
}

const middle = ({ x, y, width, height }: Settled["rect"]) => ({ x: x + width / 2, y: y + height / 2 })
const holds = ({ x, y, width, height }: Settled["rect"], at: { readonly x: number; readonly y: number }) =>
  at.x >= x && at.x < x + width && at.y >= y && at.y < y + height

/** The nearest one of a list that is this way, or nothing. One beside the way counts as farther than it is. */
function next(from: Settled["rect"], all: readonly Settled[], { axis, by }: Way): Settled | undefined {
  const span = ({ x, y, width, height }: Settled["rect"], on: "x" | "y") => on === "x" ? [x, x + width] as const : [y, y + height] as const
  const across = axis === "x" ? "y" : "x", [low, high] = span(from, axis), [left, right] = span(from, across)
  let best: Settled | undefined, least = Infinity
  for (const one of all) {
    const [start, end] = span(one.rect, axis), [first, last] = span(one.rect, across)
    const ahead = by > 0 ? start - high : low - end
    // Two that overlap a little are still one after the other, and two in one row are not.
    if (ahead < -Math.min(high - low, end - start) / 2) continue
    const beside = Math.max(0, first - right, left - last), shared = Math.min(last, right) - Math.max(first, left)
    // Of two that are as near it is the one that is more in the way, and then the first one.
    const far = Math.max(0, ahead) + 2 * beside + 1 - Math.max(0, shared) / Math.max(1e-6, Math.min(last - first, right - left))
    if (far < least - 1e-6) [best, least] = [one, far]
  }
  return best
}

export class Hands {
  private readonly pictures = new Map<object, Picture>()
  private readonly hands = new Map<number, Hand>()
  /** The control that has the focus, for the root and for each node that holds back `Keys`. */
  private readonly kept = new Map<Live, Kept>()
  private readonly waiting: { readonly node: Live; readonly run: () => Run }[] = []
  /** Something was given the focus that no layout has seen yet. */
  private fresh: Live | undefined
  /** The control that `Keys.Accept` holds. */
  private keyed: Live | undefined
  /** Whether the focus shows. */
  private shows = true
  /** The node outside of which nothing can be used. */
  modal: Live | undefined
  /** The node that holds back `Keys`. The focus stays in it. */
  scope: Live | undefined
  /** The control that has the focus. */
  focused: Live | undefined
  /** Whether a player did anything here, so that the page may take the focus of the browser. */
  used = false

  constructor(private readonly tree: () => Tree, private readonly player: string) {}

  /** The control of a node as it was drawn last. */
  private record(node: Live): Settled | undefined {
    for (const { records } of this.pictures.values()) {
      const found = records.find(one => one.node === node)
      if (found) return found
    }
    return undefined
  }

  inert(node: Live) {
    return this.modal !== undefined && !inside(node, this.modal)
  }
  private usable = (one: Settled) => one.acts !== undefined && !one.disabled && !one.node.freed && !this.inert(one.node)

  now(node: Live, disabled: boolean): Now {
    const hands = [...this.hands.values()].filter(({ over }) => over?.node === node)
    return {
      focused: this.shows && this.focused === node,
      hovered: hands.some(({ device, on }) => device !== "touch" && (on === undefined || on === node)) && !this.inert(node),
      held: !disabled && (this.keyed === node || hands.some(({ on, first }) => first && on === node)) && !this.inert(node),
      disabled
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What is on the page
  // -------------------------------------------------------------------------------------------------------------------

  /** Take over where a layout has just put the controls of a surface. */
  show(picture: object, root: Live, size: Picture["size"], records: readonly Settled[]) {
    this.pictures.set(picture, { size, records })
    // A control can move under a pointer that rests.
    for (const hand of this.hands.values()) if (hand.picture === picture) hand.over = this.at(picture, hand.x, hand.y)
    if (this.fresh && inside(this.fresh, root)) this.fresh = undefined
    this.settle()
  }
  hide(picture: object) {
    this.pictures.delete(picture)
    for (const [id, hand] of this.hands) if (hand.picture === picture) this.hands.delete(id)
  }

  /** What takes a pointer there: the control on top that can be used or has something behind it. */
  at(picture: object, x: number, y: number): Settled | undefined {
    return this.pictures.get(picture)?.records.findLast(one => (one.solid || one.acts) && !one.node.freed && holds(one.rect, { x, y }))
  }

  /** The controls that the focus can go to, in the order of the tree. */
  private reachable(): readonly Settled[] {
    const { scope } = this
    return [...this.pictures.values()].flatMap(({ records }) =>
      records.filter(one => this.usable(one) && (!scope || inside(one.node, scope))).toSorted((a, b) => a.order - b.order))
  }

  /** Find out what has the focus now. Nodes come, go and hold back input between two drawings. */
  settle() {
    const tree = this.tree()
    // The page can be in the making still.
    if (!tree.controls || !tree.root) return
    const holder = holderOf(tree, accept)
    this.modal = modalOf(tree)
    this.scope = holder?.node
    for (const scope of this.kept.keys()) if (scope.freed) this.kept.delete(scope)
    const place = this.scope ?? tree.root, before = this.kept.get(place), all = this.reachable()
    let found = all.find(({ node }) => node === before?.node)
    if (!found && this.scope && !(before && before.node === this.fresh && !before.node.freed)) {
      const from = before?.rect && middle(before.rect)
      const far = ({ rect }: Settled) => from ? Math.hypot(middle(rect).x - from.x, middle(rect).y - from.y) : 0
      found = all.reduce<Settled | undefined>((best, one) => best && far(best) <= far(one) ? best : one, undefined)
    }
    if (found) this.kept.set(place, { node: found.node, rect: found.rect })
    else if (before && before.node !== this.fresh) this.kept.delete(place)
    this.focused = found?.node
    tree.focus = found && {
      node: found.node, player: holder?.player, scope: this.scope, uses: found.acts!.value ? turns : presses, moves
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What a player does
  // -------------------------------------------------------------------------------------------------------------------

  /** Give a control the focus. One that is not in front gets it once what is in front is gone. */
  focus(node: Live) {
    let scope: Live = node
    while (scope.parent && !scope.captures.some(({ actions }) => actions === "all" || actions.has(accept))) scope = scope.parent
    this.kept.set(scope, { node })
    this.fresh = this.record(node) ? undefined : node
    this.settle()
  }
  /** The same for one that the browser gave its focus, such as with Tab. */
  reach(node: Live) {
    this.shows = this.used = true
    this.focus(node)
  }
  /** The browser gave its focus to something else. In a menu that has nothing else to do with the keys it stays. */
  leave() {
    if (this.scope) return
    this.kept.delete(this.tree().root)
    this.settle()
  }

  private later(node: Live, run: () => Run) {
    this.waiting.push({ node, run })
  }
  /** Use a control, as a click does. */
  use(node: Live, player = this.player) {
    const acts = this.record(node)?.acts
    if (acts) this.later(node, () => acts.press(player))
  }
  /** Give the value of a control that has one. */
  set(node: Live, value: number) {
    const acts = this.record(node)?.acts
    if (acts?.value) this.later(node, () => acts.value!.set(value))
  }

  /** Say where a pointer is on a surface, in parts of its size. It is true for one that belongs to a control. */
  point(picture: object | null, { id, type, device, buttons, on: at }: Pointer): boolean {
    const was = this.hands.get(id), held = was?.on
    if (type === "cancel") {
      this.hands.delete(id)
      return held !== undefined && held !== null
    }
    const size = picture && this.pictures.get(picture)?.size
    if (!picture || !size || !at) {
      if (held === undefined) this.hands.delete(id)
      else if (was) was.over = undefined
      if (type === "up") this.hands.delete(id)
      return held !== undefined && held !== null
    }
    return this.move(picture, { id, type, device, buttons, x: at.x * size[0], y: at.y * size[1] })
  }

  /** The same for a pointer that is on a surface, in its units. */
  move(picture: object, { id, type, device, buttons, x, y }: Pointer): boolean {
    const was = this.hands.get(id), held = was?.on, over = this.at(picture, x, y)
    if (type === "down") {
      this.used = true
      this.shows = false
      const first = device === "touch" || (buttons & 1) !== 0
      this.hands.set(id, { device, picture, x, y, over, on: over?.node ?? null, first })
      if (!over) return false
      if (first && this.usable(over)) {
        if (this.scope && inside(over.node, this.scope)) this.focus(over.node)
        this.drag(over, x)
      }
      return true
    }
    if (held && type === "move" && was!.first) {
      const one = this.record(held)
      if (one) this.drag(one, x)
    }
    if (held && type === "up" && was!.first && over?.node === held) this.use(held)
    if (type === "up" && device === "touch") this.hands.delete(id)
    // A mouse that is already down when it comes here belongs to where it went down.
    else this.hands.set(id, {
      device, picture, x, y, over, on: type === "up" ? undefined : was ? held : buttons === 0 ? undefined : null, first: was?.first ?? false
    })
    return held !== undefined && held !== null
  }
  private drag({ node, acts, rect }: Settled, x: number) {
    const value = acts?.value
    if (value) this.later(node, () => value.at(rect.width > 0 ? (x - rect.x) / rect.width : 0))
  }

  /** The window lost the focus, so nothing is held any more. */
  clear() {
    this.hands.clear()
    this.keyed = undefined
  }

  /** Do what the players did since the last beat, and then what their keys say in this one. */
  readonly beat: Run = Effect.suspend(() => {
    const tree = this.tree()
    if (!tree.controls) return Effect.void
    const run = (node: Live, what: () => Run) => Effect.suspend(() => {
      const one = this.record(node)
      return one && this.usable(one) ? within(node, what) : Effect.void
    })
    const clicked = Effect.forEach(this.waiting.splice(0), one => run(one.node, one.run), { discard: true })
    const { events, roster, level } = tree.beat!, { focus } = tree
    if (!roster.some(player => level(player, accept) > 0)) this.keyed = undefined
    return Effect.andThen(clicked, Effect.forEach(events, ({ player, action }) => {
      if (!focus || focus.player !== undefined && focus.player !== player) return Effect.void
      if (action !== accept && !ways.has(action) || !tree.hears(focus.node, player, action)) return Effect.void
      const node = this.focused, one = node && this.record(node), acts = one?.acts, way = ways.get(action)
      if (!node || !acts) return Effect.void
      if (way && !(acts.value && way.axis === "x")) {
        if (!focus.scope) return Effect.void
        const to = next(one.rect, this.reachable().filter(other => other !== one), way)
        if (to) this.focus(to.node)
        this.shows = this.used = true
        return Effect.void
      }
      this.shows = this.used = true
      if (way) return run(node, () => acts.value!.step(way.by))
      this.keyed = node
      return run(node, () => acts.press(player))
    }, { discard: true }))
  })
}
