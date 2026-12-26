/**
 * Controls: nodes of a page that have a size, are laid out, and draw themselves with whatever provides
 * `Draw2D.Renderer2D`. Put a HUD or a menu together from them, and show it with `Browser.surface`.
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
 *   make: Effect.fnUntraced(function*() {
 *     const health = yield* Node.state(100)
 *     yield* Node.every("1 second", health.update(n => n - 1))
 *     return { health: health.get }
 *   })
 * }) {}
 *
 * class Status extends Node.Service<Status>()("Status", {
 *   make: Effect.fnUntraced(function*(craft: Node.Observed<typeof Craft>) {
 *     yield* UI.column({ align: { x: "start", y: "end" }, margin: 16, gap: 4 })
 *     yield* UI.Label.add("Title", { text: Effect.map(craft.health, health => `Hull ${health}%`) })
 *     yield* UI.ProgressBar.add("Hull", { label: "Hull", value: Node.between(craft.health), max: 100, minWidth: 180 })
 *   })
 * }) {}
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.fnUntraced(function*() {
 *     const match = yield* Session.add("Match", Session.local(Node.simulation(Craft)))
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
import * as Draw2D from "../browser/Draw2D.js"
import { sizeOf, type Image } from "../browser/pictures.js"
import * as Renderer from "../browser/Renderer.js"
import { pieces } from "../browser/sprites.js"
import { refOf } from "../internal/node/cell.js"
import { Making, pageOf, pathOf } from "../internal/node/tree.js"
import { reading } from "../internal/page/drawing.js"
import type * as Layout from "../internal/page/layout.js"
import { cut, linesOf, metrics, widthOf } from "../internal/page/letters.js"
import * as Node from "../Node.js"
import * as Node2D from "../Node2D.js"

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
export interface Theme {
  readonly text: TextStyle
  /** The fonts of a heading of level 1, 2 and 3. */
  readonly headings: readonly [string, string, string]
  readonly panel: Skin
  /** What a bar runs in. */
  readonly track: Skin
  readonly bar: Skin
  /** The room between two controls of a container. */
  readonly gap: number
  /** The room between the edge of a container that has a skin and what is in it. */
  readonly padding: Edges
}
const plain: Theme = {
  text: { font: "16px sans-serif", color: "#f4f6fb" },
  headings: ["bold 28px sans-serif", "bold 22px sans-serif", "bold 18px sans-serif"],
  panel: { fill: "#1b2233", radius: 8, stroke: { color: "#4a5674", width: 1 } },
  track: { fill: "#0d1220", radius: 6, stroke: { color: "#4a5674", width: 1 } },
  bar: { fill: "#6cb2ff", radius: 6 },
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

/** What it is to a player who does not see it. Decoration cannot have a name. */
export type Role =
  | { readonly role: "image"; readonly label: Bound<string> }
  | { readonly role: "group"; readonly label?: Bound<string> }
  | { readonly role: "none"; readonly label?: never }

export interface Handle {
  /** The room it has, as of the last drawing. What its node draws starts at 0, 0. */
  readonly size: Node.Reading<Size>
}

/** One control as it is on the surface. Everything that has to know where a control is reads this. */
export interface Settled {
  readonly node: Node.Ref
  readonly role: Layout.About["role"]
  /** What it is called, or what it says. */
  readonly name: string
  readonly value?: number
  readonly rect: Rect
}
/** For a test or a tool, which gets the nodes themselves from the layout. */
export const settledOf = ({ node, ...rest }: Layout.Settled): Settled => ({ ...rest, node: refOf(node) })

/** The props of a control when each has been asked for. */
type Now<P> = { readonly [K in keyof P]: P[K] extends infer A ? Exclude<A, Effect.Effect<any, any, any>> : never }
type Draw = Draw2D.Vocabulary<unknown>

interface Kind<P extends Cell> {
  /** What it needs on one axis. It is asked for its height once it knows its width. */
  readonly content?: (now: Now<P>, axis: Layout.Axis, width: number) => Layout.Need
  readonly about: (now: Now<P>) => Layout.About
  /** What it draws behind the nodes below it. */
  readonly draw?: (draw: Draw, key: string, now: Now<P>, size: Size) => Renderer.Content<unknown>
  readonly padding?: (now: Now<P>) => Edges
  readonly flow?: (now: Now<P>) => Layout.Flow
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
  yield* Draw2D.Renderer2D
  const node = yield* Making
  pageOf(node)
  if (node.control) throw new TypeError(`${pathOf(node)} is a control already. Give another one a node of its own, with \`add\``)
  const { align, ...rest } = props, read = reading<object>({ ...rest, alignX: align?.x, alignY: align?.y })
  let now = {} as Now<P>, fixed: Layout.Asked | undefined
  const asked = (all: Now<Omit<Cell, "align">> & { readonly alignX?: Align; readonly alignY?: Align }): Layout.Asked => {
    const { alignX = "fill", alignY = "fill", ...others } = all
    now = others as unknown as Now<P>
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
    about: () => kind.about(now),
    ask() {
      if (fixed) return fixed
      const made = read()
      // Without a prop that is bound the answer stays what it is.
      return Effect.isEffect(made) ? Effect.map(made as Effect.Effect<never>, asked) : fixed = asked(made as never)
    }
  }
  node.control = control
  node.tree.controls = true
  const { draw } = kind
  // The layout has asked for the props just before, so what is drawn is what was laid out.
  if (draw) yield* drawings.draw((renderer, key) => draw(renderer.draw, key, now, control.size))
  return { size: Effect.sync(() => control.size) }
}) as never

const painted = (draw: Draw, key: string, skin: Skin, { width, height }: Size): readonly unknown[] => {
  if (width <= 0 || height <= 0) return []
  if ("fill" in skin) return [draw.rect(key, { x: 0, y: 0, width, height, ...skin })]
  const { image, region, insets } = skin
  return image === undefined ? []
    : pieces({ image, region, insets, x: 0, y: 0, width, height }).map((piece, i) => draw.sprite(`${key}/${i}`, piece))
}

/**
 * Make this node a control. Every class below is written with it, and a control of your own is too. `size` is the least it
 * needs. The node draws itself with `Draw2D` or `Canvas.paint`, as any other does.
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
 *   make: Effect.fnUntraced(function*({ on }: { readonly on: Node.Reading<boolean> }) {
 *     yield* UI.control({
 *       role: "image", label: Effect.map(on, on => on ? "On" : "Off"), size: { width: 16, height: 16 }, align: { x: "start", y: "center" }
 *     })
 *     yield* Draw2D.Circle.add("Bulb", { x: 8, y: 8, radius: 8, fill: Effect.map(on, on => on ? "gold" : "#444") })
 *   })
 * }) {}
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const control = (options: Cell & Role & { readonly size?: Bound<Size> }): Effect.Effect<Handle, never, Drawn> => {
  interface All extends Cell {
    readonly role: Role["role"]
    readonly label?: Bound<string>
    readonly size?: Bound<Size>
  }
  return become<All>(options, {
    about: ({ role, label = "" }) => ({ role, name: label }),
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
}
const beside: Readonly<Record<Align, number>> = { fill: 0, start: 0, center: 0.5, end: 1 }

/** A text. Its lines lie as `align` says that the label does, and in the middle of a room that is higher than they are. */
export class Label extends Node.Service<Label>()("Label", {
  make: (props: LabelProps): Effect.Effect<void, never, Drawn> => Effect.gen(function*() {
    const theme = yield* Theme, { heading, wrap = false } = props
    type Own = Now<LabelProps>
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
      about: ({ text }) => ({ role: heading ? "heading" : "text", name: text }),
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
    about: ({ label, value }) => ({ role: "progressbar", name: label, value }),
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

// ---------------------------------------------------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------------------------------------------------

export interface ContainerProps extends Cell {
  /** The room between its edge and what is in it. That of the theme when it has a skin, and none without one. */
  readonly padding?: Bound<Edges>
  /** What is painted behind it. `"panel"` is the one of the theme. */
  readonly skin?: Bound<Skin | "panel" | undefined>
  /** What a screen reader calls it. */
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
export type Arrange<Props> = (props: Props) => Effect.Effect<Handle, never, Drawn>
/** The same for a part of a node, which needs no class of its own. */
export interface Container<Props> {
  /**
   * Add a container. It holds the controls that `inside` adds, and does not own them: state, handlers, timers and
   * `Node.free` in there are those of the node that writes it. It gives what `inside` gives.
   */
  readonly add: <A, R = never>(name: string, props: Props, inside: Effect.Effect<A, never, R>) =>
    Effect.Effect<A, never, R | Node.Current | Drawn>
}

const container = <P extends ContainerProps>(flow: (now: Now<P>, theme: Theme) => Layout.Flow): Arrange<P> => props =>
  Effect.flatMap(Theme, theme => become<P>(props, {
    about: ({ label = "" }: Now<ContainerProps>) => ({ role: "group", name: label }),
    flow: now => flow(now, theme),
    padding: ({ padding, skin }: Now<ContainerProps>) => padding ?? (skin ? theme.padding : 0),
    draw: (draw, key, { skin }: Now<ContainerProps>, size) => skin ? painted(draw, key, skin === "panel" ? theme.panel : skin, size) : null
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
 *   make: Effect.fnUntraced(function*() {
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
