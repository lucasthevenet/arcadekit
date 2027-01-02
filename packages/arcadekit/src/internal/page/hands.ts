/**
 * What the players of one machine do with the controls of a page: which control has the focus, what a pointer is over, and
 * what is held. The layout says where the controls are. What a player does is kept until the next beat, so it happens in
 * the order of a tick like everything else that nodes hear.
 */
import * as Effect from "effect/Effect"
import { actions, button, key, pad } from "../../input/actions.js"
import type { Pointer } from "../../input/Devices.js"
import { bind } from "../../input/layer.js"
import { type Claim, holderOf, inside, modalOf } from "../node/routing.js"
import { type Live, type Run, type Tree, within } from "../node/tree.js"
import type { Held, Place } from "./holding.js"
import { hostIn } from "./host.js"
import { meet, type Rect, type Settled } from "./layout.js"
import { seatOf } from "./seats.js"

/**
 * What moves the focus between controls and uses the one that has it. Give a page `UI.DefaultKeys` in its layer, or a table
 * of your own, so that a gamepad works and a player can bind other keys.
 */
export const Keys = actions("UI", {
  Up: button({ repeat: true }), Down: button({ repeat: true }), Left: button({ repeat: true }), Right: button({ repeat: true }),
  Accept: button(), Cancel: button()
})

/** The arrows and Enter, Space and Escape, with the same on a gamepad: `Input.layer(PadKeys, UI.DefaultKeys)`. */
export const DefaultKeys = bind(Keys, {
  Up: [key("ArrowUp"), pad("Up")],
  Down: [key("ArrowDown"), pad("Down")],
  Left: [key("ArrowLeft"), pad("Left")],
  Right: [key("ArrowRight"), pad("Right")],
  Accept: [key("Enter"), key("Space"), pad("South")],
  Cancel: [key("Escape"), pad("East")]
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
  readonly byNode: ReadonlyMap<Live, Settled>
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
  /** What a finger scrolls, from where, and where it was when that was last measured. */
  pan?: Pan | undefined
  /** What it holds until it lifts. */
  holds?: Held | undefined
}
interface Pan {
  readonly from: Spot
  /** Nothing, while it can still be a press. */
  by: Live | undefined
  last: Spot
  speed: Spot
}
interface Spot {
  readonly x: number
  readonly y: number
}
/** How far a finger goes before it scrolls and does not press, and how far a key scrolls, in units of the surface. */
const slack = 10, stride = 40
interface Kept {
  readonly node: Live
  /** Where it was last, to go on near there when it is gone. */
  readonly rect?: Settled["rect"]
}

const middle = ({ x, y, width, height }: Settled["rect"]) => ({ x: x + width / 2, y: y + height / 2 })
const holds = ({ x, y, width, height }: Settled["rect"], at: Spot) =>
  at.x >= x && at.x < x + width && at.y >= y && at.y < y + height

/** A place in a control, from where that begins. */
function placeIn({ rect: { x, y, width, height }, flips }: Settled, left: number, top: number): Place {
  const at = { x: width > 0 ? (left - x) / width : 0.5, y: height > 0 ? (top - y) / height : 0.5 }
  return { x: flips.x ? 1 - at.x : at.x, y: flips.y ? 1 - at.y : at.y }
}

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

/** Every node that a control is scrolled in, from the inside out. */
function* scrollers(one: Settled, find: (node: Live) => Settled | undefined): Generator<Settled> {
  for (let at = one.scroller && find(one.scroller); at; at = at.scroller && find(at.scroller)) yield at
}

/** When the event of a device was that makes something happen right now. A press that comes of it was at that time. */
export interface Caused {
  time: number | undefined
  /** The time that is this many ticks before the end of the beat that runs. */
  readonly at: (ago: number) => number | undefined
}

export class Hands {
  private readonly pictures = new Map<object, Picture>()
  private readonly hands = new Map<number, Hand>()
  /** The control that has the focus, for the root and for each node that holds back `Keys`. */
  private readonly kept = new Map<Live, Kept>()
  private readonly waiting: { readonly node: Live; readonly run: () => Run; readonly time: number | undefined }[] = []
  /** Something was given the focus that no layout has seen yet. */
  private fresh: Live | undefined
  /** The control that `Keys.Accept` holds. */
  private keyed: Live | undefined
  /** What that control holds. */
  private keyHolds: Held | undefined
  /** Whether the focus shows. */
  private shows = true
  /** The field that a player writes in, which is always to be seen. */
  private writing: Live | undefined
  /** Whether the control with the focus stays in sight, which is until a player scrolls away from it. */
  private follows = true
  /** What goes on scrolling after a finger let go of it, in units per second. */
  private readonly gliding = new Map<Live, Spot>()
  /** The node outside of which nothing can be used. */
  modal: Live | undefined
  /** The node that holds back `Keys`. The focus stays in it. */
  scope: Live | undefined
  /** What scrolls and can have the focus itself. */
  scrolling: ReadonlySet<Live> = new Set()
  /** The control that has the focus. */
  focused: Live | undefined
  /** The keys that it takes from everything else, also when it is in no menu, and those that move the focus in `scope`. */
  claim: Claim | undefined
  /** Whether a player did anything here, so that the page may take the focus of the browser. */
  used = false

  constructor(private readonly tree: () => Tree, private readonly player: string, private readonly caused: Caused) {}

  /** The page that these are the hands of. */
  private get host() {
    return hostIn(this.tree())!
  }
  /** The control of a node as it was drawn last. */
  private record(node: Live): Settled | undefined {
    for (const { byNode } of this.pictures.values()) {
      const found = byNode.get(node)
      if (found) return found
    }
    return undefined
  }

  /** What the next layout keeps in sight. */
  get keep(): Live | undefined {
    return this.follows ? this.fresh ?? this.focused : undefined
  }

  inert(node: Live) {
    return this.modal !== undefined && !inside(node, this.modal)
  }
  /** Whether the node that holds back `Keys` uses them itself, for the cursor of a menu in HTML. */
  private get taken() {
    return this.scope !== undefined && this.host.cursors.has(this.scope)
  }
  /** Whether Tab stops at a control. Beside a cursor that is only a field. */
  stops({ node, acts }: Settled) {
    return !this.scope || inside(node, this.scope) && (!this.taken || acts?.write !== undefined)
  }
  private usable = (one: Settled) => one.acts !== undefined && !one.disabled && !one.node.freed && !this.inert(one.node)

  /** What the element of a control says to hold what the control does. */
  mark({ node, holds }: Settled): string | undefined {
    return holds && this.host.holding.mark({ source: "", node: node.id }, holds)
  }
  /** Start to hold what a control holds, for a pointer at this place on it or for a key of this player. */
  private begin({ node, holds, disabled }: Settled, at?: Place, by?: string, time?: number): Held | undefined {
    return holds && !disabled ? this.host.holding.begin({ source: "", node: node.id }, holds, at, by, time) : undefined
  }
  private drop(id: number) {
    this.hands.get(id)?.holds?.end()
    this.hands.delete(id)
  }

  now(node: Live, disabled: boolean): Now {
    const hands = [...this.hands.values()].filter(({ over, pan }) => over?.node === node && !pan?.by)
    return {
      focused: this.focused === node && (this.shows || this.writing === node),
      hovered: hands.some(({ device, on }) => device !== "touch" && (on === undefined || on === node)) && !this.inert(node),
      held: !disabled && (this.keyed === node || this.host.holding.has(node.id) || hands.some(({ on, first }) => first && on === node)) && !this.inert(node),
      disabled
    }
  }

  // -------------------------------------------------------------------------------------------------------------------
  // What is on the page
  // -------------------------------------------------------------------------------------------------------------------

  /** Take over where a layout has just put the controls of a surface. */
  show(picture: object, root: Live, size: Picture["size"], records: readonly Settled[]) {
    this.pictures.set(picture, { size, records, byNode: new Map(records.map(one => [one.node, one])) })
    // A control can move under a pointer that rests.
    for (const hand of this.hands.values()) if (hand.picture === picture) hand.over = this.at(picture, hand.x, hand.y)
    if (this.fresh && inside(this.fresh, root)) this.fresh = undefined
    this.settle()
  }
  hide(picture: object) {
    this.pictures.delete(picture)
    for (const [id, hand] of this.hands) if (hand.picture === picture) this.drop(id)
  }

  /** What takes a pointer there: the control on top that can be used or has something behind it. */
  at(picture: object, x: number, y: number): Settled | undefined {
    return this.pictures.get(picture)?.records.findLast(one => (one.solid || one.acts) && !one.node.freed && one.seen && holds(one.seen, { x, y }))
  }

  /** The controls that the focus can go to, in the order of the tree. */
  private reachable(): readonly Settled[] {
    const { taken } = this
    return [...this.pictures.values()].flatMap(({ records }) => {
      const open = records.filter(one => this.usable(one)), served = new Set<Live>()
      for (const one of open) for (const { node } of scrollers(one, node => this.record(node))) served.add(node)
      // What scrolls and holds nothing that could take the focus takes it itself, or keys could not show all of it.
      return [...open, ...records.filter(one => this.scrolls(one) && !served.has(one.node))]
        .filter(one => this.stops(one) && (!taken || one.node === this.writing)).toSorted((a, b) => a.order - b.order)
    })
  }
  /** Whether there is more in it than it shows. */
  scrolls({ node, scrolled }: Settled) {
    return scrolled !== undefined && (scrolled.most.x > 0 || scrolled.most.y > 0) && !node.freed && !this.inert(node)
  }
  /**
   * Where the focus goes from a control. What scrolls is left only when nothing in it is that way. What it cuts off can
   * be reached from inside, where the focus then brings it into sight, and not from outside.
   */
  private toward(from: Settled, way: Way): Settled | undefined {
    const find = (node: Live) => this.record(node), all = this.reachable().filter(({ node }) => node !== from.node)
    let { rect } = from
    for (const around of [...scrollers(from, find), undefined]) {
      const found = next(rect, all.flatMap(one => {
        let left: Rect | undefined = one.rect, within = around === undefined
        for (const { node, rect } of scrollers(one, find)) {
          if (within = node === around?.node) break
          left = left && meet(left, rect)
        }
        return (within || !around) && left && left.width > 0 && left.height > 0 ? [{ ...one, rect: left }] : []
      }), way)
      if (found) return found
      const edge = around?.seen
      if (edge) {
        const near = (at: number, long: number, from: number, room: number) => Math.max(from, Math.min(at, from + room - long))
        rect = { ...rect, x: near(rect.x, rect.width, edge.x, edge.width), y: near(rect.y, rect.height, edge.y, edge.height) }
      }
    }
    return undefined
  }

  /** Find out what has the focus now. Nodes come, go and hold back input between two drawings. */
  settle() {
    const tree = this.tree()
    // The page can be in the making still.
    if (!this.host.controls || !tree.root) return
    const holder = holderOf(tree, accept)
    this.modal = modalOf(tree)
    for (const { on, holds } of this.hands.values()) if (holds && on && (this.record(on)?.disabled ?? !this.record(on))) holds.end()
    this.scope = holder?.node
    for (const scope of this.kept.keys()) if (scope.freed) this.kept.delete(scope)
    const place = this.scope ?? tree.root, before = this.kept.get(place), all = this.reachable()
    this.scrolling = new Set(all.filter(({ scrolled }) => scrolled).map(({ node }) => node))
    let found = all.find(({ node }) => node === before?.node)
    if (!found && this.scope && !(before && before.node === this.fresh && !before.node.freed)) {
      const from = before?.rect && middle(before.rect)
      const far = ({ rect }: Settled) => from ? Math.hypot(middle(rect).x - from.x, middle(rect).y - from.y) : 0
      found = all.reduce<Settled | undefined>((best, one) => best && far(best) <= far(one) ? best : one, undefined)
    }
    if (found && this.scope && found.node !== this.focused) this.follows = true
    if (found) this.kept.set(place, { node: found.node, rect: found.rect })
    else if (before && before.node !== this.fresh) this.kept.delete(place)
    this.focused = found?.node
    if (!found) return void (this.claim = undefined)
    const { node } = found, actions = found.scrolled ? moves : found.acts!.value ? turns : presses
    this.claim = { node, actions, player: holder?.player, waiting: [{ node, actions }, ...this.scope ? [{ node: this.scope, actions: moves }] : []] }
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
    this.follows = true
    this.writing = this.record(node)?.acts?.write && node
    this.settle()
  }
  /** The same for one that the browser gave its focus, such as with Tab. */
  reach(node: Live) {
    this.shows = this.used = true
    this.focus(node)
  }
  /** The browser gave its focus to something else. In a menu that has nothing else to do with the keys it stays. */
  leave() {
    if (this.writing) this.shows = false
    this.writing = undefined
    if (this.scope) return
    this.kept.delete(this.tree().root)
    this.settle()
  }

  private later(node: Live, run: () => Run, time?: number) {
    this.waiting.push({ node, run, time })
  }
  /** Use a control, as a click does. */
  use(node: Live, time?: number) {
    if (this.record(node)?.acts?.write) this.focus(node)
    else this.press(node, time)
  }
  /** The same for a field, where it is done with Enter. */
  press(node: Live, time?: number) {
    const acts = this.record(node)?.acts, player = seatOf(node)?.toString() ?? this.player
    if (acts) this.later(node, () => acts.press(player), time)
  }
  /** Give the value of a control that has one. */
  set(node: Live, value: number) {
    const acts = this.record(node)?.acts
    if (acts?.value) this.later(node, () => acts.value!.set(value))
  }

  /** Put a text into a field. */
  write(node: Live, text: string) {
    const write = this.record(node)?.acts?.write
    if (write) this.later(node, () => write(text))
  }
  /** Whether something is still to be done to a control. */
  busy(node: Live) {
    return this.waiting.some(one => one.node === node)
  }

  /** Say where a pointer is on a surface, in parts of its size. It is true for one that belongs to a control. */
  point(picture: object | null, { id, type, device, buttons, x, y, time }: Pointer): boolean {
    const was = this.hands.get(id), held = was?.on
    if (type === "cancel") {
      this.drop(id)
      return held !== undefined && held !== null
    }
    const size = picture && this.pictures.get(picture)?.size
    if (!picture || !size) {
      if (held === undefined) this.hands.delete(id)
      else if (was) was.over = undefined
      if (type === "up") this.drop(id)
      return held !== undefined && held !== null
    }
    return this.move(picture, { id, type, device, buttons, x: x * size[0], y: y * size[1], ...(time !== undefined && { time }) })
  }

  /** The same for a pointer that is on a surface, in its units. */
  move(picture: object, { id, type, device, buttons, x, y, time }: Pointer): boolean {
    const was = this.hands.get(id), held = was?.on, over = this.at(picture, x, y)
    if (type === "down") {
      this.used = true
      this.shows = false
      const first = device === "touch" || (buttons & 1) !== 0
      const from = { x, y }, pan = device === "touch" && !over?.acts?.value && !over?.holds ? { from, by: undefined, last: from, speed: { x: 0, y: 0 } } : undefined
      this.hands.set(id, { device, picture, x, y, over, on: over?.node ?? null, first, pan })
      // A finger stops what still moves.
      this.gliding.clear()
      if (!over) return false
      if (first) this.hands.get(id)!.holds = this.begin(over, placeIn(over, x, y), undefined, time)
      if (first && this.usable(over)) {
        // A finger can be about to scroll, and the focus on a field opens the keyboard of a phone.
        const waits = device === "touch" && over.acts!.write
        if (this.scope && inside(over.node, this.scope) && !waits) this.focus(over.node)
        // It is under the pointer, so it does not move away from there.
        this.follows = false
        this.drag(over, x, y)
      }
      return true
    }
    if (held && type === "move" && was!.pan && this.pan(was!, x, y)) return true
    if (held && was!.pan?.by) {
      if (type === "up") {
        this.gliding.set(was!.pan.by, was!.pan.speed)
        this.hands.delete(id)
      }
      return true
    }
    if (held && type === "move" && was!.first) {
      const one = this.record(held)
      if (one) this.drag(one, x, y)
      if (one) was!.holds?.move(placeIn(one, x, y))
    }
    if (type === "up") was?.holds?.end()
    if (held && type === "up" && was!.first && over?.node === held) this.use(held, time)
    if (type === "up" && device === "touch") this.hands.delete(id)
    // A mouse that is already down when it comes here belongs to where it went down.
    else this.hands.set(id, {
      device, picture, x, y, over, on: type === "up" ? undefined : was ? held : buttons === 0 ? undefined : null, first: was?.first ?? false,
      pan: was?.pan, holds: type === "up" ? undefined : was?.holds
    })
    return held !== undefined && held !== null
  }

  /** Move what scrolls around a control, or the control itself if it does. It is false when nothing there can go that way. */
  private slide(over: Settled, { x, y }: Spot): boolean {
    const chain = [over, ...scrollers(over, node => this.record(node))]
    // A wheel that only goes up and down is all that some mice have.
    const flat = x === 0 && !chain.some(({ scrolled }) => scrolled?.along.y)
    for (const { node, scrolled, zoom, flips } of chain) {
      if (!scrolled || this.inert(node)) continue
      // What is in it goes as far as the finger, however large it is drawn.
      const own = (axis: "x" | "y", by: number) => zoom[axis] > 0 ? (flips[axis] ? -by : by) / zoom[axis] : 0
      const { offset, most } = scrolled, near = (axis: "x" | "y", by: number) => Math.max(0, Math.min(offset[axis] + own(axis, by), most[axis]))
      const next = { x: near("x", flat ? y : x), y: near("y", y) }
      if (next.x === offset.x && next.y === offset.y) continue
      scrolled.offset = next
      this.follows = false
      return true
    }
    return false
  }
  /** Turn a wheel at a place, by parts of the size of the surface. It is true when that is a matter of the controls. */
  wheel(picture: object, at: Spot, by: Spot): boolean {
    const size = this.pictures.get(picture)?.size
    return size !== undefined && this.turn(picture, { x: at.x * size[0], y: at.y * size[1] }, { x: by.x * size[0], y: by.y * size[1] })
  }
  /** The same in units of the surface. */
  turn(picture: object, at: Spot, by: Spot): boolean {
    const over = this.at(picture, at.x, at.y)
    if (over) this.slide(over, by)
    return over !== undefined
  }
  /** Scroll with a finger once it went far enough. Until then it can still press. */
  private pan(hand: Hand, x: number, y: number): boolean {
    const pan = hand.pan!, over = this.record(hand.on!)
    if (!over) return false
    if (!pan.by) {
      if (Math.hypot(x - pan.from.x, y - pan.from.y) < slack) return false
      const found = [over, ...scrollers(over, node => this.record(node))].find(one => this.scrolls(one))
      if (!found) return false
      pan.by = found.node
    }
    const by = this.record(pan.by)
    if (by) this.slide(by, { x: hand.x - x, y: hand.y - y })
    hand.x = x
    hand.y = y
    hand.over = undefined
    return true
  }
  /** Measure how fast fingers scroll, and let what they left go on and come to rest. */
  private glide(dt: number) {
    for (const { pan, x, y } of this.hands.values()) if (pan?.by) {
      const now = { x: (pan.last.x - x) / dt, y: (pan.last.y - y) / dt }
      pan.speed = { x: (pan.speed.x + now.x) / 2, y: (pan.speed.y + now.y) / 2 }
      pan.last = { x, y }
    }
    for (const [node, { x, y }] of this.gliding) {
      const one = this.record(node), less = Math.exp(-3 * dt)
      if (Math.hypot(x, y) < 5 || !one || !this.slide(one, { x: x * dt, y: y * dt })) this.gliding.delete(node)
      else this.gliding.set(node, { x: x * less, y: y * less })
    }
  }

  private drag(one: Settled, x: number, y: number) {
    const value = one.acts?.value
    // While a scale leaves nothing of it, a pointer is at no part of it.
    if (value && one.rect.width > 0) this.later(one.node, () => value.at(placeIn(one, x, y).x))
  }

  private release() {
    this.keyHolds?.end()
    this.keyed = this.keyHolds = undefined
  }

  /** The window lost the focus, so nothing is held any more. */
  clear() {
    for (const id of this.hands.keys()) this.drop(id)
    this.release()
  }

  /** Do what the players did since the last beat, and then what their keys say in this one. */
  readonly beat: Run = Effect.suspend(() => {
    const tree = this.tree()
    if (!this.host.controls) return Effect.void
    const run = (node: Live, what: () => Run, time?: number) => Effect.suspend(() => {
      const one = this.record(node)
      if (!one || !this.usable(one)) return Effect.void
      this.caused.time = time
      return Effect.ensuring(within(node, what), Effect.sync(() => { this.caused.time = undefined }))
    })
    const clicked = Effect.forEach(this.waiting.splice(0), one => run(one.node, one.run, one.time), { discard: true })
    const { events, players, level } = tree.beat!, { claim, scope } = this
    this.glide(tree.dt)
    if (!players.some(({ id }) => level(id, accept) > 0)) this.release()
    return Effect.andThen(clicked, Effect.forEach(events, ({ player, action, data }) => {
      if (!claim || claim.player !== undefined && claim.player !== player) return Effect.void
      if (action !== accept && !ways.has(action) || !tree.hears(claim.node, player, action)) return Effect.void
      const node = this.focused, one = node && this.record(node), acts = one?.acts, way = ways.get(action)
      if (!node || !one) return Effect.void
      if (way && one.scrolled && this.slide(one, { x: 0, y: 0, [way.axis]: way.by * stride })) {
        this.shows = this.used = true
        return Effect.void
      }
      if (way && !(acts?.value && way.axis === "x")) {
        if (!scope) return Effect.void
        const to = this.toward(one, way)
        if (to) this.focus(to.node)
        this.shows = this.used = true
        return Effect.void
      }
      if (!acts) return Effect.void
      this.shows = this.used = true
      if (way) return run(node, () => acts.value!.step(way.by))
      this.release()
      this.keyed = node
      const time = typeof data === "number" ? this.caused.at(data) : undefined
      if (this.usable(one)) this.keyHolds = this.begin(one, undefined, player, time)
      return run(node, () => acts.press(player), time)
    }, { discard: true }))
  })
}
