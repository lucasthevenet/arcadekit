import * as Game from "../Game.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"

interface Shape {
  readonly x: number
  readonly y: number
  readonly fill: string
}
interface Circle extends Shape { readonly radius: number }
interface Rect extends Shape { readonly width: number; readonly height: number }
interface Text extends Shape { readonly value: string; readonly font: string }

export type Node =
  | (Circle & { readonly _tag: "Circle"; readonly key: string })
  | (Rect & { readonly _tag: "Rect"; readonly key: string })
  | (Text & { readonly _tag: "Text"; readonly key: string })

const draw = {
  circle: (key: string, props: Circle): Node => ({ ...props, key, _tag: "Circle" }),
  rect: (key: string, props: Rect): Node => ({ ...props, key, _tag: "Rect" }),
  text: (key: string, props: Text): Node => ({ ...props, key, _tag: "Text" })
}

export interface Frame<D extends Scene.Spec> extends Scene.State<D> {
  readonly alpha: number
  readonly dropped: number
  readonly backlog: number
  readonly lerp: (read: (model: Scene.Model<D>) => number) => number
}

export type Bindings<D extends Scene.Spec> = {
  readonly [K in keyof Scene.Controls<D>]?: Scene.Controls<D>[K] extends number ? Input.Keys : Input.Key
}

export interface View<D extends Scene.Spec> {
  readonly size: readonly [number, number]
  readonly bindings?: Bindings<D>
  readonly onPress?: Readonly<Record<string, Scene.Intent<D>>>
  readonly view: (h: typeof draw, frame: Frame<D>) => Node | readonly Node[]
}

export interface Screen<D extends Scene.Spec, E = never, R = never> extends View<D> {
  readonly game: Game.Game<D, E, R>
}

export function game<D extends Scene.Spec, E, R>(program: Game.Game<D, E, R>) {
  return {
    make(view: View<D>): Screen<D, E, R> {
      if (!view.size.every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid canvas size")
      return { ...view, game: program }
    }
  }
}

export function scene<D extends Scene.Spec>(definition: Scene.Scene<D>) {
  return game(Game.fromScene(definition))
}

/** Draw one interpolated frame. No state is written back to the simulation. */
export function render<D extends Scene.Spec>(
  ctx: CanvasRenderingContext2D, screen: View<D>, frame: Frame<D>
) {
  const output = screen.view(draw, frame)
  const nodes: readonly Node[] = Array.isArray(output) ? output : [output]
  const keys = new Set<string>()
  ctx.clearRect(0, 0, ...screen.size)
  for (const node of nodes) {
    if (keys.has(node.key)) throw new TypeError(`Duplicate canvas key ${node.key}`)
    keys.add(node.key)
    ctx.fillStyle = node.fill
    switch (node._tag) {
      case "Circle":
        ctx.beginPath()
        ctx.arc(node.x, node.y, node.radius, 0, 2 * Math.PI)
        ctx.fill()
        break
      case "Rect":
        ctx.fillRect(node.x, node.y, node.width, node.height)
        break
      case "Text":
        ctx.font = node.font
        ctx.fillText(node.value, node.x, node.y)
        break
    }
  }
}
