/**
 * Controls: nodes of a page that have a size, are laid out, and draw themselves with whatever provides
 * `Draw2D.Renderer2D`. Put a HUD or a menu together from them, and show it with `Browser.surface`.
 *
 * A player uses them with a pointer, with the keys of {@link Keys}, or with Tab and a screen reader, for which the page has
 * an element at the place of each control.
 *
 * A container gives each control in it a cell, and the control says how it lies in there with `align`, `margin` and
 * `grow`. A control that is in no container has the whole picture as its cell. When a `Node2D` place carries it, or it
 * follows something that has one, it is at that point, such as a name over a tank. Nodes in between that are no controls
 * change nothing, so the members of a `Node.group` or a `Node.follow` in a column are its rows.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Browser, Canvas } from "arcadekit/browser"
 * import { UI } from "arcadekit/ui"
 *
 * class Craft extends Node.Service<Craft>()("Craft", {
 *   make: Effect.gen(function*() {
 *     const health = yield* Node.state(100)
 *     yield* Node.every("1 second", health.update(n => n - 1))
 *     return { health: health.get }
 *   })
 * }) {}
 *
 * class Status extends Node.Service<Status>()("Status", {
 *   make: Effect.fn(function*(craft: Node.Observed<typeof Craft>) {
 *     yield* UI.column({ align: { x: "start", y: "end" }, margin: 16, gap: 4 })
 *     yield* UI.Label.add("Title", { text: Effect.map(craft.health, health => `Hull ${health}%`) })
 *     yield* UI.ProgressBar.add("Hull", { label: "Hull", value: Node.between(craft.health), max: 100, minWidth: 180 })
 *   })
 * }) {}
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Session.add("Match", Node.simulation(Craft))
 *     yield* Node.follow(Craft, Status, { in: match })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Browser.surface(Page, { size: "fill" }), document.body).pipe(
 *   Effect.provide(Canvas.layer), Effect.scoped
 * )
 * ```
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { Html as Tags } from "effect/ui/html"
import * as Draw2D from "../browser/Draw2D.js"
import { sizeOf, type Image } from "../browser/pictures.js"
import * as Renderer from "../browser/Renderer.js"
import { pieces } from "../browser/sprites.js"
import type { Action, Axis, Pressable, Vector } from "../input/actions.js"
import { refOf } from "../internal/node/cell.js"
import { Channel, Making, pathOf, type Run } from "../internal/node/tree.js"
import { reading } from "../internal/page/drawing.js"
import { cursor as menuCursor } from "../internal/page/cursors.js"
import type { Now as Used } from "../internal/page/hands.js"
import type { Holds } from "../internal/page/holding.js"
import { hostOf } from "../internal/page/host.js"
import type * as Layout from "../internal/page/layout.js"
import { cut, linesOf, metrics, widthOf } from "../internal/page/letters.js"
import { pagedOf } from "../internal/page/paged.js"
import { type Drawn as Content, type HtmlHelper, type HtmlNeeds, htmlViews } from "../internal/page/screen.js"
import type * as Vec2 from "../math/Vec2.js"
import * as Node from "../Node.js"
import * as Node2D from "../Node2D.js"
import type * as Player from "../Player.js"

export { type Cursor, type Rows } from "../internal/page/cursors.js"
export { DefaultKeys, Keys } from "../internal/page/hands.js"

/**
 * Declare the cursor of a menu that a view shows in HTML. The node that is made owns it. {@link Keys} move it, and the
 * newest menu has them, not the game behind it. In a view, `h.item` says which element stands for which item, so that a mouse,
 * a finger, Tab and a screen reader use the same cursor.
 *
 * Up and Down go to the next row, and round at the ends. They keep their column, also through a shorter row. Left and Right
 * go along a row of several items, and turn an item that has its row for itself. In the branch of a seat it hears that seat,
 * and else everybody at this machine.
 *
 * The node holds back all of `Keys`, and `Keys.Cancel` is one of them. Hear that in this node or below it, because a node
 * above it does not. Controls that are drawn there are left to pointers, and only a field among them can get the focus.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 * import { UI } from "arcadekit/ui"
 *
 * class Title extends Node.Service<Title>()("Title", {
 *   make: Effect.gen(function*() {
 *     const last = yield* Node.state("")
 *     const menu = yield* UI.cursor(["play", "options"])
 *     yield* Node.connect(menu.chosen, ({ id }) => last.set(id))
 *     return { menu, last: last.get }
 *   })
 * }) {}
 * export const TitleView = Browser.node(Title, (h, { menu }) => h.nav(
 *   h.button.attrs(h.item(menu, "play")).children("Play"),
 *   h.button.attrs(h.item(menu, "options")).children("Options")
 * ))
 * ```
 *
 * @category Menus
 * @since 1.0.0-alpha.3
 */
export const cursor = menuCursor

/** In logical units of the surface, like everything that `Draw2D` draws. */
export interface Size {
  readonly width: number
  readonly height: number
}
export interface Rect extends Size {
  readonly x: number
  readonly y: number
}
type Bound<A> = Renderer.Bound<A>

// ---------------------------------------------------------------------------------------------------------------------
// Where a control lies
// ---------------------------------------------------------------------------------------------------------------------

/** What a control does with the room it is given on one axis. */
export type Align = "fill" | "start" | "center" | "end"
export type Edges = number | { readonly left?: number; readonly right?: number; readonly top?: number; readonly bottom?: number }

/** What every control can say about its place. Whatever holds it gives it a cell, and this says how it lies in there. */
export interface Cell {
  /** How it lies in its cell. `"fill"` both ways unless this says otherwise. */
  readonly align?: { readonly x?: Bound<Align>; readonly y?: Bound<Align> }
  /** The share of the free room that its cell takes along a row or a column. Zero unless this says otherwise. */
  readonly grow?: Bound<number>
  /** Room that stays free around it, in its cell. */
  readonly margin?: Bound<Edges>
  readonly minWidth?: Bound<number>
  readonly minHeight?: Bound<number>
  /** A text that would be wider ends in an ellipsis, or breaks when it may wrap. */
  readonly maxWidth?: Bound<number>
  readonly maxHeight?: Bound<number>
  /** One that is not visible takes no room, and neither it nor what is below it is drawn. */
  readonly visible?: Bound<boolean>
  /** How many times as large it is drawn, with all that is in it, from its middle. It keeps its room, and a pointer meets what is drawn. */
  readonly scale?: Bound<number | Vec2.Vec2>
}

// ---------------------------------------------------------------------------------------------------------------------
// Look
// ---------------------------------------------------------------------------------------------------------------------

export interface TextStyle {
  /** A CSS font, such as `"16px sans-serif"`. */
  readonly font: string
  readonly color: string
}
/** What is painted behind a control: a colour, or a picture whose borders keep their size. */
export type Skin =
  | { readonly fill: string; readonly radius?: number; readonly stroke?: { readonly color: string; readonly width: number } }
  | {
    /** Nothing is drawn while it is still loading. */
    readonly image: CanvasImageSource | undefined
    readonly region: readonly [x: number, y: number, width: number, height: number]
    /** The borders, in pixels of the picture. */
    readonly insets: readonly [top: number, right: number, bottom: number, left: number]
  }
/** What is painted behind a control that can be used. What is left out looks as `normal`. */
export interface Skins {
  readonly normal: Skin
  /** While a mouse or a pen is over it. */
  readonly hovered?: Skin
  /** While it is pressed. */
  readonly held?: Skin
  /** While it cannot be used. Without this it is drawn at half its opacity then, with everything in it. */
  readonly disabled?: Skin
}
export interface Theme {
  readonly text: TextStyle
  /** The fonts of a heading of level 1, 2 and 3. */
  readonly headings: readonly [string, string, string]
  readonly panel: Skin
  /** A button, and the knob of a slider. */
  readonly button: Skins
  /** A line around the control that has the focus. */
  readonly focus: { readonly color: string; readonly width: number }
  /** What a player writes in, with the colour of what it says while it is empty. */
  readonly field: { readonly skin: Skin; readonly placeholder: string }
  /** What a bar runs in. */
  readonly track: Skin
  readonly bar: Skin
  /** Shows how far something is scrolled, at its edge. */
  readonly thumb: Skin
  /** The room between two controls of a container. */
  readonly gap: number
  /** The room between the edge of a container that has a skin and what is in it. */
  readonly padding: Edges
}
const plain: Theme = {
  text: { font: "16px sans-serif", color: "#f4f6fb" },
  headings: ["bold 28px sans-serif", "bold 22px sans-serif", "bold 18px sans-serif"],
  panel: { fill: "#1b2233", radius: 8, stroke: { color: "#4a5674", width: 1 } },
  button: {
    normal: { fill: "#2b3a5c", radius: 8, stroke: { color: "#5b6b92", width: 1 } },
    hovered: { fill: "#374a75", radius: 8, stroke: { color: "#8092bd", width: 1 } },
    held: { fill: "#1f2b47", radius: 8, stroke: { color: "#5b6b92", width: 1 } }
  },
  focus: { color: "#ffd166", width: 2 },
  field: { skin: { fill: "#0d1220", radius: 8, stroke: { color: "#5b6b92", width: 1 } }, placeholder: "#8a94ad" },
  track: { fill: "#0d1220", radius: 6, stroke: { color: "#4a5674", width: 1 } },
  bar: { fill: "#6cb2ff", radius: 6 },
  thumb: { fill: "#8092bd", radius: 2 },
  gap: 8, padding: 12
}
/**
 * How controls look that do not say so themselves. A part of the page gets another one as it gets any service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { UI } from "arcadekit/ui"
 *
 * const large = Effect.map(UI.Theme, theme => ({ ...theme, text: { ...theme.text, font: "24px serif" } }))
 *
 * export const title = UI.Column.add("Title", {}, UI.Label.add("Name", { text: "Canyon" })).pipe(
 *   Effect.provideServiceEffect(UI.Theme, large)
 * )
 * ```
 *
 * @category Look
 * @since 1.0.0-alpha.3
 */
export const Theme: Context.Reference<Theme> = Context.Reference<Theme>("arcadekit/ui/UI/Theme", { defaultValue: () => plain })

// ---------------------------------------------------------------------------------------------------------------------
// What a control is made of
// ---------------------------------------------------------------------------------------------------------------------

/** A control needs a page and something that draws. A game with one in it does not compile. */
type Drawn = Node.Making | Node.OnPage | Draw2D.Renderer2D

/** What it is to a player who does not see it. What can be used needs a name, and decoration cannot have one. */
export type Role =
  | {
    readonly role: "button"
    readonly label: Bound<string>
    readonly disabled?: Bound<boolean>
    /** The button of the game that it holds for as long as a player presses it. */
    readonly hold?: Pressable
  }
  | {
    readonly role: "image"
    readonly label: Bound<string>
    /** The vector that it holds while a pointer is down on it, such as a stick: from its middle, and 1 at an edge. */
    readonly hold: Action<string, Vector>
    readonly along?: never
  }
  | {
    readonly role: "image"
    readonly label: Bound<string>
    /** The axis that it holds while a pointer is down on it, such as a wheel or a lever. */
    readonly hold?: Action<string, Axis>
    /** Which way the axis runs: 0 is in the middle, and 1 at the right edge or, with `"y"`, at the lower one. */
    readonly along?: "x" | "y"
  }
  | { readonly role: "group"; readonly label?: Bound<string> }
  | { readonly role: "none"; readonly label?: never }

/** What is done with a control now. */
export interface Now extends Used {}

export interface Handle {
  /** The room it has, as of the last drawing. What its node draws starts at 0, 0. */
  readonly size: Node.Reading<Size>
  readonly now: Node.Reading<Now>
  /**
   * It was used: with a click, a tap, `Keys.Accept`, or by a screen reader. It says who did it. A pointer belongs to the
   * seat whose branch the control is in, or else to the first one at the machine. Only a button is ever used.
   */
  readonly pressed: Node.Heard<Player.Id>
  /** Give it the focus. */
  readonly focus: Effect.Effect<void, never, Node.Current | Node.OnPage>
}
/** What a container says of itself. */
export interface Sized extends Pick<Handle, "size"> {}

/** One control as it is on the surface. Everything that has to know where a control is reads this. */
export interface Settled {
  readonly node: Node.Ref
  readonly role: Layout.About["role"]
  /** What it is called, or what it says. */
  readonly name: string
  /** The number of a bar or a slider, or what is written in a field. */
  readonly value?: number | string
  readonly rect: Rect
  /** The part of it that is in sight, if it is in something that scrolls. All of it otherwise. */
  readonly seen: Rect | undefined
  readonly now: Now
}
/** For a test or a tool, which gets the nodes themselves from the layout. */
export const settledOf = ({ node, role, name, value, rect, seen, disabled = false }: Layout.Settled): Settled => ({
  node: refOf(node), role, name, ...(value !== undefined && { value }), rect, seen, now: hostOf(node).hands.now(node, disabled)
})

/** The props of a control when each has been asked for. */
type Said<P> = { readonly [K in keyof P]: P[K] extends infer A ? Exclude<A, Effect.Effect<any, any, any>> : never }
type Draw = Draw2D.Vocabulary<unknown>

interface Kind<P extends Cell> {
  /** What it needs on one axis. It is asked for its height once it knows its width. */
  readonly content?: (now: Said<P>, axis: Layout.Axis, width: number) => Layout.Need
  readonly about: (now: Said<P>) => Layout.About
  /** What it draws behind the nodes below it. */
  readonly draw?: (draw: Draw, key: string, now: Said<P>, size: Size, used: Now) => Renderer.Content<unknown>
  /** What a player can do with it, when it is one that can be used. `press` tells whoever listens. */
  readonly scrolled?: Layout.Scrolled
  /** What a pointer on it holds until it lifts. */
  readonly holds?: Holds | undefined
  /** What becomes of all that is drawn below it. */
  readonly around?: (draw: Draw, key: string, shapes: readonly unknown[], size: Size) => readonly unknown[]
  /** Whether the browser shows something in it. That is drawn over the rest where a canvas can do so. */
  readonly native?: true
  readonly acts?: (now: () => Said<P>, press: (player: string) => Run, size: () => Size) => Layout.Acts
  readonly padding?: (now: Said<P>) => Edges
  readonly flow?: (now: Said<P>) => Layout.Flow
}

const drawings = Renderer.nodes(Draw2D.Renderer2D)
const none: Layout.Need = [0, 0]

function amount(name: string, value: number, most = Infinity) {
  if (!(value >= 0 && value <= most)) throw new RangeError(`Invalid ${name} ${value}`)
  return value
}
const sides = (name: string, edges: Edges): Record<Layout.Axis, Layout.Sides> => {
  const all = typeof edges === "number" ? { left: edges, right: edges, top: edges, bottom: edges } : edges
  const { left = 0, right = 0, top = 0, bottom = 0 } = all
  if (![left, right, top, bottom].every(Number.isFinite)) throw new RangeError(`Invalid ${name} ${JSON.stringify(edges)}`)
  return { x: [left, right], y: [top, bottom] }
}

/** Make the node that is being made a control. */
const become = <P extends Cell>(props: P, kind: Kind<P>): Effect.Effect<Handle, never, Drawn> => Effect.gen(function*() {
  const renderer = yield* Draw2D.Renderer2D, node = yield* Making, host = hostOf(node), { hands } = host, { focus } = yield* Theme, pressed = new Channel<Player.Id>()
  if (pagedOf(node).control) throw new TypeError(`${pathOf(node)} is a control already. Give another one a node of its own, with \`add\``)
  const { align, scale, ...rest } = props, read = reading<object>({ ...rest, alignX: align?.x, alignY: align?.y })
  let now = {} as Said<P>, fixed: Layout.Asked | undefined
  const asked = (all: Said<Omit<Cell, "align">> & { readonly alignX?: Align; readonly alignY?: Align }): Layout.Asked => {
    const { alignX = "fill", alignY = "fill", ...others } = all
    now = others as unknown as Said<P>
    return {
      visible: all.visible ?? true, align: { x: alignX, y: alignY }, grow: amount("grow", all.grow ?? 0),
      margin: sides("margin", all.margin ?? 0), padding: sides("padding", kind.padding?.(now) ?? 0),
      least: { x: amount("minWidth", all.minWidth ?? 0), y: amount("minHeight", all.minHeight ?? 0) },
      most: { x: amount("maxWidth", all.maxWidth ?? Infinity), y: amount("maxHeight", all.maxHeight ?? Infinity) },
      flow: kind.flow?.(now), content: (axis, width) => kind.content?.(now, axis, width) ?? none
    }
  }
  const control: Layout.Laid = {
    space: Node2D.space, arranges: kind.flow !== undefined, at: undefined, size: { width: 0, height: 0 },
    about: () => kind.about(now), acts: kind.acts?.(() => now, player => pressed.tell(player), () => control.size), scrolled: kind.scrolled, holds: kind.holds,
    ask() {
      if (fixed) return fixed
      const made = read()
      // Without a prop that is bound the answer stays what it is.
      return Effect.isEffect(made) ? Effect.map(made as Effect.Effect<never>, asked) : fixed = asked(made as never)
    }
  }
  pagedOf(node).control = control
  if (scale !== undefined) {
    yield* Draw2D.item({ scale, pivot: Effect.sync(() => ({ x: control.size.width / 2, y: control.size.height / 2 })) })
  }
  host.controls = true
  const { draw } = kind, used = () => hands.now(node, kind.about(now).disabled === true)
  // The layout has asked for the props just before, so what is drawn is what was laid out.
  if (draw || kind.acts || kind.scrolled || kind.native) yield* drawings.draw((renderer, key) => {
    const state = used(), own = draw?.(renderer.draw, key, now, control.size, state) ?? [], element = kind.native && host.elements?.(node)
    const made = element && renderer.draw.element
      ? [...Array.isArray(own) ? own : [own], renderer.draw.element(`${key}/element`, { x: 0, y: 0, ...control.size, element })] : own
    return state.focused ? [...Array.isArray(made) ? made : [made], around(renderer.draw, `${key}/focus`, control.size, focus)] : made
  })
  const { around: surround } = kind, { key: name } = Draw2D.Renderer2D
  if (surround) pagedOf(node).drawings.push({
    _tag: "Around", by: { name, renderer }, around: (key, shapes) => surround(renderer.draw as Draw, key, shapes, control.size)
  })
  return {
    size: Effect.sync(() => control.size), now: Effect.sync(used), pressed: { "~arcadekit/Node/Signal": pressed },
    focus: Effect.sync(() => hands.focus(node))
  }
}) as never

/** Show that a control has the focus, with a line that does not touch it. */
const around = (draw: Draw, key: string, { width, height }: Size, stroke: Theme["focus"]) => {
  const out = stroke.width + 2
  return draw.rect(key, { x: -out, y: -out, width: width + 2 * out, height: height + 2 * out, radius: 10, fill: "transparent", stroke })
}

const painted = (draw: Draw, key: string, skin: Skin, { width, height, x = 0, y = 0 }: Size & Partial<Rect>): readonly unknown[] => {
  if (width <= 0 || height <= 0) return []
  if ("fill" in skin) return [draw.rect(key, { x, y, width, height, ...skin })]
  const { image, region, insets } = skin
  return image === undefined ? []
    : pieces({ image, region, insets, x, y, width, height }).map((piece, i) => draw.sprite(`${key}/${i}`, piece))
}

/** Draw this node and what is in it at half its opacity while it cannot be used, unless its skin shows that. */
const dimmed = ({ button }: Theme, disabled: Bound<boolean> = false, skins: Bound<Partial<Skins>> = {}): Effect.Effect<void, never, Drawn> => {
  // Most of them never are, and asking a thousand of them in each frame takes its time.
  if (disabled === false) return Effect.void
  const read = reading<{ readonly off: boolean; readonly skins: Partial<Skins> }>({ off: disabled, skins })
  const opacity = ({ off, skins }: { readonly off: boolean; readonly skins: Partial<Skins> }) =>
    off && !(skins.disabled ?? button.disabled) ? 0.5 : 1
  return Draw2D.item({ opacity: Effect.suspend(() => {
    const now = read()
    return Effect.isEffect(now) ? Effect.map(now, opacity) : Effect.succeed(opacity(now))
  }) })
}
const skinOf = ({ normal, ...skins }: Skins, { disabled, held, hovered }: Now) =>
  (disabled ? skins.disabled : held ? skins.held ?? skins.hovered : hovered ? skins.hovered : undefined) ?? normal

/**
 * Make this node a control. Every class below is written with it, and a control of your own is too. `size` is the least it
 * needs. The node draws itself with `Draw2D` or `Canvas.paint`, as any other does.
 *
 * One with the role of a button can be used. Its handle says when it was, and what to show of it. The page draws a line
 * around it while it has the focus.
 *
 * It says nothing about where the controls below it go. Each of them has all of its room as a cell.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 * import { UI } from "arcadekit/ui"
 *
 * export class Lamp extends Node.Service<Lamp>()("Lamp", {
 *   make: Effect.fn(function*({ on }: { readonly on: Node.Reading<boolean> }) {
 *     yield* UI.control({
 *       role: "image", label: Effect.map(on, on => on ? "On" : "Off"), size: { width: 16, height: 16 }, align: { x: "start", y: "center" }
 *     })
 *     yield* Draw2D.Circle.add("Bulb", { x: 8, y: 8, radius: 8, fill: Effect.map(on, on => on ? "gold" : "#444") })
 *   })
 * }) {}
 *
 * export class Swatch extends Node.Service<Swatch>()("Swatch", {
 *   make: Effect.fn(function*({ color }: { readonly color: string }) {
 *     const { now, pressed } = yield* UI.control({ role: "button", label: `Paint it ${color}`, size: { width: 32, height: 32 } })
 *     yield* Draw2D.Circle.add("Drop", { x: 16, y: 16, radius: Effect.map(now, ({ hovered }) => hovered ? 15 : 12), fill: color })
 *     return { pressed }
 *   })
 * }) {}
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const control = (options: Cell & Role & { readonly size?: Bound<Size> }): Effect.Effect<Handle, never, Drawn> => {
  const { hold: action, along, ...rest } = options as Cell & { readonly hold?: Holds["action"]; readonly along?: "x" | "y" }
  interface All extends Cell {
    readonly role: Role["role"]
    readonly label?: Bound<string>
    readonly disabled?: Bound<boolean>
    readonly size?: Bound<Size>
  }
  return become<All>(rest as All, {
    holds: action && { action, along },
    ...(options.role === "button" && { acts: (_, press) => ({ press }) }),
    about: ({ role, label = "", disabled = false }) => ({ role, name: label, disabled, solid: action !== undefined }),
    content: ({ size = { width: 0, height: 0 } }, axis) => {
      const needs = amount(axis === "x" ? "width" : "height", axis === "x" ? size.width : size.height)
      return [needs, needs]
    }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Controls without children
// ---------------------------------------------------------------------------------------------------------------------

export interface LabelProps extends Cell {
  readonly text: Bound<string>
  readonly style?: Bound<Partial<TextStyle>>
  /** Break lines at the width it is given. Without this it has one line, and one more for each line break in the text. */
  readonly wrap?: boolean
  /** A heading of this level, to a screen reader and in its look. */
  readonly heading?: 1 | 2 | 3
  /** Let a screen reader say it each time it changes, such as what became of something that the player did. */
  readonly live?: boolean
}
const beside: Readonly<Record<Align, number>> = { fill: 0, start: 0, center: 0.5, end: 1 }

/** A text. Its lines lie as `align` says that the label does, and in the middle of a room that is higher than they are. */
export class Label extends Node.Service<Label>()("Label", {
  make: (props: LabelProps): Effect.Effect<void, never, Drawn> => Effect.gen(function*() {
    const theme = yield* Theme, { heading, wrap = false, live = false } = props
    type Own = Said<LabelProps>
    const styled = ({ style }: Own): TextStyle =>
      ({ ...theme.text, ...(heading && { font: theme.headings[heading - 1]! }), ...style })
    const high = (font: string) => {
      const { above, below } = metrics(font)
      return above + below
    }
    // It breaks the same text again and again, for its height and for each drawing.
    let broken: { readonly text: string; readonly font: string; readonly width: number; readonly lines: readonly string[] } | undefined
    const lines = (font: string, text: string, width: number) => {
      if (!wrap) return linesOf(font, text)
      if (broken?.text !== text || broken.font !== font || broken.width !== width) {
        broken = { text, font, width, lines: linesOf(font, text, width) }
      }
      return broken.lines
    }
    yield* become<LabelProps & { readonly lies: Bound<Align> }>({ ...props, lies: props.align?.x ?? "fill" }, {
      about: ({ text }) => ({ role: heading ? "heading" : "text", name: text, live, ...(heading && { level: heading }) }),
      content(now, axis, width) {
        const { font } = styled(now)
        if (axis === "x") {
          const wish = Math.max(...linesOf(font, now.text).map(line => widthOf(font, line)))
          return [wrap ? 0 : wish, wish]
        }
        const height = lines(font, now.text, width).length * high(font)
        return [height, height]
      },
      draw(draw, key, now, { width, height }) {
        const { font, color } = styled(now), line = high(font), all = lines(font, now.text, width)
        const count = Math.max(1, Math.min(all.length, Math.floor((height + 0.01) / line)))
        const top = Math.max(0, (height - count * line) / 2) + metrics(font).above
        return all.slice(0, count).map((text, i) => {
          const value = cut(font, text, width, i === count - 1 && all.length > count)
          const x = (width - widthOf(font, value)) * beside[now.lies]
          return value ? draw.text(`${key}/${i}`, { x, y: top + i * line, value, font, fill: color }) : null
        })
      }
    })
  }) as never
}) {}

export interface TextureRectProps extends Cell {
  /** A picture, such as one that `Node.load` gives. It takes no room while it is still loading. */
  readonly image: Bound<CanvasImageSource | undefined>
  /** `"contain"` shows all of it, `"cover"` leaves no room free, and `"stretch"` gives up its shape. `"contain"` by default. */
  readonly fit?: "stretch" | "contain" | "cover"
  /** What it shows, or `null` when it only decorates. */
  readonly label: Bound<string> | null
}
/** A picture. It is as large as its pixels when there is room, and is made smaller when there is not. */
export class TextureRect extends Node.Service<TextureRect>()("TextureRect", {
  make: (props: TextureRectProps): Effect.Effect<void, never, Drawn> => Effect.asVoid(become(props, {
    about: ({ label }) => label === null ? { role: "none", name: "" } : { role: "image", name: label },
    content({ image }, axis, width) {
      if (image === undefined) return none
      const [wide, high] = sizeOf(image as Image)
      return [0, axis === "x" ? wide : wide > 0 ? width * high / wide : 0]
    },
    draw(draw, key, { image, fit = "contain" }, { width, height }) {
      const [wide, high] = image === undefined ? [0, 0] : sizeOf(image as Image)
      if (image === undefined || !(wide > 0 && high > 0 && width > 0 && height > 0)) return null
      switch (fit) {
        case "stretch": return draw.image(key, { image, x: 0, y: 0, width, height })
        case "contain": {
          const scale = Math.min(width / wide, height / high)
          return draw.image(key, {
            image, x: (width - wide * scale) / 2, y: (height - high * scale) / 2, width: wide * scale, height: high * scale
          })
        }
        case "cover": {
          const scale = Math.max(width / wide, height / high), w = width / scale, h = height / scale
          return draw.sprite(key, { image, region: [(wide - w) / 2, (high - h) / 2, w, h], x: 0, y: 0, width, height })
        }
        default: {
          const unknown: never = fit
          throw new TypeError(`Unknown fit ${String(unknown)}`)
        }
      }
    }
  }))
}) {}

export interface ProgressBarProps extends Cell {
  readonly label: Bound<string>
  readonly value: Bound<number>
  /** What `value` is when the bar is full. 1 by default. */
  readonly max?: Bound<number>
  readonly track?: Bound<Skin>
  readonly bar?: Bound<Skin>
}
/** How much there is of something, such as health. A `value` outside of 0 to `max` is drawn as the nearer end. */
export class ProgressBar extends Node.Service<ProgressBar>()("ProgressBar", {
  make: (props: ProgressBarProps): Effect.Effect<void, never, Drawn> => Effect.flatMap(Theme, theme => Effect.asVoid(become(props, {
    about: ({ label, value, max = 1 }) => ({ role: "progressbar", name: label, value, range: { min: 0, max } }),
    content: (_, axis) => axis === "x" ? [0, 120] : [12, 12],
    draw(draw, key, { value, max = 1, track = theme.track, bar = theme.bar }, size) {
      const part = Math.min(1, Math.max(0, value / max))
      if (Number.isNaN(part)) throw new RangeError(`Invalid value ${value} of ${max}`)
      const back = painted(draw, `${key}/track`, track, size), front = part > 0 ? painted(draw, `${key}/bar`, bar, size) : []
      // The bar keeps the shape of a full one, so its corners fit those of the track.
      return front.length === 0 ? back
        : [...back, draw.clip(`${key}/part`, { x: 0, y: 0, width: size.width * part, height: size.height }, front)]
    }
  })))
}) {}

/**
 * A value that a control shows and changes. It belongs to whoever made it, and the control has no copy. What `Node.state`
 * gives is one, and so is a pair of Effects that reads and sets something of a service.
 */
export interface Value<A> {
  readonly get: Node.Reading<A>
  readonly set: (value: A) => Effect.Effect<void, never, Node.Current | Node.OnPage>
}

export interface SliderProps extends Cell {
  readonly label: Bound<string>
  readonly value: Value<number>
  /** 0 by default. */
  readonly min?: number
  /** 1 by default. */
  readonly max?: number
  /** What the value goes up and down by, counted from `min`. Without this a pointer sets any value, and a key a twentieth more or less. */
  readonly step?: number
  readonly disabled?: Bound<boolean>
}
const knob = { width: 18, height: 20 }, rail = 6
/** Sets a number between two others, with a pointer or with `Keys.Left` and `Keys.Right`. */
export class Slider extends Node.Service<Slider>()("Slider", {
  make: ({ value, min = 0, max = 1, step, ...props }: SliderProps): Effect.Effect<void, never, Drawn> => Effect.gen(function*() {
    if (!(min < max) || !Number.isFinite(max - min)) throw new RangeError(`Invalid range from ${min} to ${max}`)
    if (step !== undefined && !(step > 0)) throw new RangeError(`Invalid step ${step}`)
    const theme = yield* Theme
    interface All extends Cell {
      readonly label: Bound<string>
      readonly current: Node.Reading<number>
      readonly disabled?: Bound<boolean>
    }
    yield* dimmed(theme, props.disabled)
    const held = (to: number) => {
      const near = step === undefined ? to : min + Math.round((to - min) / step) * step
      // Adding up steps leaves an error in the last digits.
      return Number(Math.min(max, Math.max(min, near)).toPrecision(12))
    }
    yield* become<All>({ ...props, current: value.get }, {
      about: ({ label, current, disabled = false }) => ({ role: "slider", name: label, value: current, disabled, range: { min, max, step } }),
      content: (_, axis) => axis === "x" ? [3 * knob.width, 160] : [knob.height, knob.height],
      acts(now, press, size) {
        const set = (to: number) => Number.isFinite(to) && held(to) !== now().current ? value.set(held(to)) : Effect.void
        return {
          press,
          value: {
            set, step: by => set(now().current + by * (step ?? (max - min) / 20)),
            // The middle of the knob goes to the pointer, and it stops at both ends.
            at: part => {
              const width = size().width, room = width - knob.width
              return set(min + (max - min) * (room > 0 ? (part * width - knob.width / 2) / room : 0))
            }
          }
        }
      },
      draw(draw, key, { current }, { width, height }, used) {
        const part = Math.min(1, Math.max(0, (current - min) / (max - min))), room = Math.max(0, width - knob.width)
        if (Number.isNaN(part)) throw new RangeError(`Invalid value ${current}`)
        const y = (height - rail) / 2, x = room * part, bar = { x: 0, y, width, height: rail }, right = x + knob.width - 1
        const track = (key: string) => painted(draw, key, theme.track, bar)
        return [
          // Nothing is drawn under the knob, because that can be seen through.
          draw.clip(`${key}/left`, { ...bar, width: x + 1 }, [...track(`${key}/run`), ...painted(draw, `${key}/bar`, theme.bar, bar)]),
          draw.clip(`${key}/right`, { ...bar, x: right, width: Math.max(0, width - right) }, track(`${key}/rest`)),
          ...painted(draw, `${key}/knob`, skinOf(theme.button, used), { ...knob, x, y: (height - knob.height) / 2 })
        ]
      }
    })
  }) as never
}) {}

export interface TextFieldProps extends Cell {
  readonly label: Bound<string>
  /** It changes while a player writes. A `set` that keeps something else than what it is given changes the text too. */
  readonly value: Value<string>
  /** What it says while it is empty. */
  readonly placeholder?: Bound<string>
  /** `"text"` by default. A phone shows the keyboard that fits. */
  readonly type?: "text" | "password" | "email" | "search"
  /** The most letters, as a string counts them. */
  readonly maxLength?: number
  /** What the browser may fill in, such as `"nickname"` or `"current-password"`. Nothing by default. */
  readonly autocomplete?: string
  readonly disabled?: Bound<boolean>
}
/**
 * One line that a player writes in. It is an `<input>` of the page in a skin that is drawn, so the caret, the selection,
 * the clipboard, the keyboard of a phone and methods for writing other scripts are those of the browser.
 *
 * While it has the focus, the game does not hear what is written. In a menu, up, down and Escape still do what they do
 * there. `submitted` hears Enter, and `Keys.Accept` of a gamepad.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { UI } from "arcadekit/ui"
 *
 * export class Name extends Node.Service<Name>()("Name", {
 *   make: Effect.gen(function*() {
 *     const name = yield* Node.state("Ada")
 *     yield* UI.column({ align: { x: "center", y: "center" }, skin: "panel", label: "Your name" })
 *     const field = yield* UI.TextField.add("Name", { label: "Your name", value: name, maxLength: 20, autocomplete: "nickname" })
 *     yield* Node.connect(field.submitted, () => Effect.flatMap(name.get, name => Effect.log(`Hello ${name}`)))
 *   })
 * }) {}
 * ```
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export class TextField extends Node.Service<TextField>()("TextField", {
  make: ({ value, type = "text", maxLength, autocomplete, ...props }: TextFieldProps): Effect.Effect<
    { readonly submitted: Handle["pressed"]; readonly focus: Handle["focus"] }, never, Drawn
  > => Effect.gen(function*() {
    if (maxLength !== undefined && !(Number.isSafeInteger(maxLength) && maxLength >= 0)) throw new RangeError(`Invalid maxLength ${maxLength}`)
    const { text, field, padding } = yield* Theme, { above, below } = metrics(text.font), room = sides("padding", padding)
    interface All extends Omit<TextFieldProps, "value"> {
      readonly current: Node.Reading<string>
    }
    yield* dimmed(yield* Theme, props.disabled)
    const { pressed, focus } = yield* become<All>({ ...props, current: value.get }, {
      about: ({ label, current, placeholder = "", disabled = false }) => ({
        role: "textbox", name: label, value: current, disabled, field: { type, placeholder, maxLength, autocomplete, padding: room, text }
      }),
      content: (_, axis) => {
        const own = axis === "x" ? 200 : above + below + room.y[0] + room.y[1]
        return [axis === "x" ? 60 : own, own]
      },
      native: true,
      acts: (now, press) => ({
        press, write: to => {
          const text = to.slice(0, maxLength)
          return text === now().current ? Effect.void : value.set(text)
        }
      }),
      draw(draw, key, { current, placeholder }, size) {
        const box = painted(draw, key, field.skin, size), wide = size.width - room.x[0] - room.x[1]
        const says = current === "" && placeholder ? cut(text.font, placeholder, wide) : ""
        return says === "" ? box : [...box, draw.text(`${key}/says`, {
          x: room.x[0], y: (size.height - above - below) / 2 + above, value: says, font: text.font, fill: field.placeholder
        })]
      }
    })
    return { submitted: pressed, focus }
  }) as never
}) {}

const htmlView = htmlViews(Tags.component as never)
/**
 * A part of this node that is HTML, for what a page does better than a drawing: an article with links, a table to copy
 * from, a picker of the browser. It has the size that its cell gives it, and scrolls when there is more in it. It is
 * needed only for that. Every other control is there for a screen reader already.
 *
 * The view is one of `Browser.node`, of the node that writes this: it reads what that one has, and an Effect that `on` is
 * given runs in there. The styles of the page count in it, and it begins with the font and the colour of the theme.
 *
 * It is drawn at its place among the controls where the browser can draw it in a canvas. Elsewhere it lies over the canvas,
 * with a hole where another control covers it, and hides what is only drawn there.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { UI } from "arcadekit/ui"
 *
 * export class News extends Node.Service<News>()("News", {
 *   make: Effect.gen(function*() {
 *     const likes = yield* Node.state(0)
 *     yield* UI.Html.add("Article", { margin: 24, maxWidth: 480 }, Effect.fn(function*(h) {
 *       return h.article(
 *         h.h2("The canyon opens"),
 *         h.p("Read the ", h.a.attr("href", "https://example.com/notes").children("notes"), "."),
 *         h.button.on("click", likes.update(n => n + 1)).children(`${yield* likes.get} likes`)
 *       )
 *     }))
 *   })
 * }) {}
 * ```
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export const Html: {
  readonly add: <A extends Content<unknown> | Effect.Effect<Content<unknown>, never, any>>(
    name: string, props: Cell, view: (h: HtmlHelper) => A
  ) => Effect.Effect<void, never, Node.Current | Drawn | HtmlNeeds<A> | (A extends Effect.Effect<any, any, infer R> ? Node.Deferred<R> : never)>
} = {
  add: (name, props, view) => Effect.gen(function*() {
    const of = yield* Making, { text } = yield* Theme
    const island: Layout.Island = { view: htmlView({ key: name } as never, view as never), of, text }
    // The browser knows how large it is, and the layout does not. So it takes the room that there is.
    yield* Node.box(name, become(props, { native: true, about: () => ({ role: "html", name, solid: true, island }) }), Effect.void)
  }) as never
}

// ---------------------------------------------------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------------------------------------------------

export interface ContainerProps extends Cell {
  /** The room between its edge and what is in it. That of the theme when it has a skin, and none without one. */
  readonly padding?: Bound<Edges>
  /** What is painted behind it. `"panel"` is the one of the theme. With one, it keeps a pointer from what is behind it. */
  readonly skin?: Bound<Skin | "panel" | undefined>
  /** What a screen reader calls it. One in a node that captures everything is a dialog, and needs it. */
  readonly label?: Bound<string>
}
export interface LineProps extends ContainerProps {
  /** The room between two of its controls. That of the theme unless this says otherwise. */
  readonly gap?: Bound<number>
}
export interface GridProps extends LineProps {
  readonly columns: Bound<number>
}

/** How a node arranges the controls below it. */
export type Arrange<Props> = (props: Props) => Effect.Effect<Sized, never, Drawn>
/** The same for a part of a node, which needs no class of its own. */
export interface Container<Props> {
  /**
   * Add a container. It holds the controls that `inside` adds, and does not own them: state, handlers, timers and
   * `Node.free` in there are those of the node that writes it. It gives what `inside` gives.
   */
  readonly add: <A, R = never>(name: string, props: Props, inside: Effect.Effect<A, never, R>) =>
    Effect.Effect<A, never, R | Node.Current | Drawn>
}

const container = <P extends ContainerProps>(flow: (now: Said<P>, theme: Theme) => Layout.Flow): Arrange<P> => props =>
  Effect.flatMap(Theme, theme => become<P>(props, {
    about: ({ label = "", skin }: Said<ContainerProps>) => ({ role: "group", name: label, solid: skin !== undefined }),
    flow: now => flow(now, theme),
    padding: ({ padding, skin }: Said<ContainerProps>) => padding ?? (skin ? theme.padding : 0),
    draw: (draw, key, { skin }: Said<ContainerProps>, size) => skin ? painted(draw, key, skin === "panel" ? theme.panel : skin, size) : null
  }))
const part = <P>(arrange: Arrange<P>): Container<P> =>
  ({ add: (name, props, inside) => Node.box(name, arrange(props), inside) as never })

/**
 * Arrange the controls below this node one under the other. Give {@link Column} the same props to do it with a part of a
 * node.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { UI } from "arcadekit/ui"
 *
 * export class Scores extends Node.Service<Scores>()("Scores", {
 *   make: Effect.gen(function*() {
 *     yield* UI.column({ align: { x: "end", y: "start" }, margin: 16, skin: "panel", label: "Scores" })
 *     yield* UI.Label.add("Title", { text: "Scores", heading: 2 })
 *     yield* UI.Row.add("First", { gap: 24 }, Effect.gen(function*() {
 *       yield* UI.Label.add("Name", { text: "Ada", grow: 1 })
 *       yield* UI.Label.add("Points", { text: "12" })
 *     }))
 *   })
 * }) {}
 * ```
 *
 * @category Containers
 * @since 1.0.0-alpha.3
 */
export const column: Arrange<LineProps> =
  container<LineProps>(({ gap }, theme) => ({ _tag: "Line", along: "y", gap: amount("gap", gap ?? theme.gap) }))
/**
 * Arrange the controls below this node one beside the other.
 *
 * @category Containers
 * @since 1.0.0-alpha.3
 */
export const row: Arrange<LineProps> =
  container<LineProps>(({ gap }, theme) => ({ _tag: "Line", along: "x", gap: amount("gap", gap ?? theme.gap) }))
/**
 * Arrange the controls below this node in rows of `columns`. A column is as wide as the widest control in it.
 *
 * @category Containers
 * @since 1.0.0-alpha.3
 */
export const grid: Arrange<GridProps> = container<GridProps>(({ columns, gap }, theme) => {
  if (!Number.isSafeInteger(columns) || columns < 1) throw new RangeError(`Invalid columns ${columns}`)
  return { _tag: "Grid", columns, gap: amount("gap", gap ?? theme.gap) }
})
/**
 * Give all controls below this node the same cell, one over the other.
 *
 * @category Containers
 * @since 1.0.0-alpha.3
 */
export const stack: Arrange<ContainerProps> = container<ContainerProps>(() => ({ _tag: "Stack" }))

/** Controls one under the other, as a part of this node. */
export const Column: Container<LineProps> = part(column)
/** Controls one beside the other, as a part of this node. */
export const Row: Container<LineProps> = part(row)
/** Controls in rows of `columns`, as a part of this node. */
export const Grid: Container<GridProps> = part(grid)
/** Controls one over the other, as a part of this node. */
export const Stack: Container<ContainerProps> = part(stack)

export interface ScrollProps extends ContainerProps {
  /** What a screen reader calls it. */
  readonly label: Bound<string>
  /** Which way it scrolls. `"y"` by default. */
  readonly axis?: "x" | "y" | "both"
}
const wide = 4
/**
 * Show a part of the controls below this node, and scroll the rest into it. They are over each other as in a
 * {@link stack}, so put them into a {@link Column} to have them one under the other. Give it a size from outside: a cell,
 * `grow` in a column, or `maxHeight`. Without one it is as large as what is in it.
 *
 * A wheel, a finger, and the focus scroll it. How far it is scrolled is its own.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { UI } from "arcadekit/ui"
 *
 * export class Credits extends Node.Service<Credits>()("Credits", {
 *   make: Effect.fn(function*({ names }: { readonly names: readonly string[] }) {
 *     yield* UI.scroll({ label: "Credits", skin: "panel", maxHeight: 240, align: { x: "center", y: "center" } })
 *     yield* UI.Column.add("Names", {}, Effect.forEach(names, (text, i) => UI.Label.add(`Name ${i}`, { text }), { discard: true }))
 *   })
 * }) {}
 * ```
 *
 * @category Containers
 * @since 1.0.0-alpha.3
 */
export const scroll: Arrange<ScrollProps> = ({ axis = "y", ...props }) => Effect.flatMap(Theme, theme => Effect.suspend(() => {
  const start = { x: 0, y: 0 }
  const scrolled: Layout.Scrolled = { along: { x: axis !== "y", y: axis !== "x" }, offset: start, most: start, room: start }
  return become<Omit<ScrollProps, "axis">>(props, {
    // It takes a finger between two of its controls, so nothing goes through it.
    about: ({ label }) => ({ role: "group", name: label, solid: true }),
    scrolled, flow: () => ({ _tag: "Scroll", by: scrolled }),
    // What is cut at the edge leaves room for the line around the control that has the focus.
    padding: ({ padding, skin }) => padding ?? (skin ? theme.padding : theme.focus.width + 2),
    draw: (draw, key, { skin }, size) => skin ? painted(draw, key, skin === "panel" ? theme.panel : skin, size) : null,
    around(draw, key, shapes, size) {
      const { width, height } = size, { offset, most, room } = scrolled
      const thumb = (along: "x" | "y", long: number) => {
        const all = room[along] + most[along], part = Math.max(16, long * room[along] / all)
        return { at: (long - part) * offset[along] / most[along], long: part }
      }
      const right = most.y > 0 && thumb("y", height), below = most.x > 0 && thumb("x", width)
      return [
        draw.clip(key, { x: 0, y: 0, width, height }, shapes),
        ...right ? painted(draw, `${key}/y`, theme.thumb, { x: width - wide, y: right.at, width: wide, height: right.long }) : [],
        ...below ? painted(draw, `${key}/x`, theme.thumb, { x: below.at, y: height - wide, width: below.long, height: wide }) : []
      ]
    }
  })
}))
/** A part of a node that scrolls. */
export const Scroll: Container<ScrollProps> = part(scroll)

// ---------------------------------------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------------------------------------

export interface ButtonProps extends Cell {
  /** What it is called. It is written on the button, unless there is something inside. */
  readonly label: Bound<string>
  readonly disabled?: Bound<boolean>
  /**
   * The button of the game that it holds, such as a brake: from when a pointer goes down on it until that pointer lifts,
   * wherever it goes, or for as long as `Keys.Accept` is down. Use `pressed` for something that happens once.
   */
  readonly hold?: Pressable
  /** What is painted behind it, for as far as that differs from the theme. */
  readonly skins?: Bound<Partial<Skins>>
  /** The room between its edge and what is in it. That of the theme by default. */
  readonly padding?: Bound<Edges>
}
/**
 * A button, as a part of this node. What `inside` adds is drawn on it in place of its label, one over the other, such as an
 * icon in a row. A player hears its label all the same.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Seat } from "arcadekit"
 * import { Draw2D } from "arcadekit/browser"
 * import { UI } from "arcadekit/ui"
 *
 * export class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
 *   make: Effect.gen(function*() {
 *     // Nothing else hears the player now, and the focus stays in here until this node ends.
 *     yield* Seat.anyone.capture("all")
 *     yield* Draw2D.layer
 *     yield* UI.column({ align: { x: "center", y: "center" }, skin: "panel", label: "Paused" })
 *     yield* UI.Label.add("Title", { text: "Paused", heading: 1 })
 *     const resume = yield* UI.Button.add("Resume", { label: "Go on" })
 *     yield* Node.connect(resume.pressed, () => Node.free)
 *   })
 * }) {}
 * ```
 *
 * @category Controls
 * @since 1.0.0-alpha.3
 */
export const Button: {
  readonly add: <R = never>(name: string, props: ButtonProps, inside?: Effect.Effect<unknown, never, R>) =>
    Effect.Effect<Pick<Handle, "now" | "pressed" | "focus">, never, R | Node.Current | Drawn>
} = {
  add: (name, { hold: action, ...props }, inside) => Effect.gen(function*() {
    const theme = yield* Theme, skins = ({ skins }: Said<ButtonProps>): Skins => ({ ...theme.button, ...skins })
    let handle: Handle | undefined
    const own = Effect.andThen(dimmed(theme, props.disabled, props.skins), Effect.map(become<ButtonProps>(props, {
      about: ({ label, disabled = false }) => ({ role: "button", name: label, disabled }),
      flow: () => ({ _tag: "Stack" }), padding: ({ padding }) => padding ?? theme.padding,
      acts: (_, press) => ({ press }), holds: action && { action },
      draw(draw, key, now, size, used) {
        return painted(draw, key, skinOf(skins(now), used), size)
      }
    }), made => { handle = made }))
    const written = Label.add("Label", { text: props.label, align: { x: "center" } })
    yield* Node.box(name, own, (inside ?? written) as Effect.Effect<unknown, never, Drawn>)
    return handle!
  }) as never
}
