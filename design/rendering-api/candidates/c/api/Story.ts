/** Drive scenes without a browser. A story of a screen also runs the local scenes its views declare. */
import type { Player } from "./unchanged.ts"
import type * as Input from "./Input.ts"
import type * as Scene from "./Scene.ts"
import type * as Session from "./Session.ts"
import type { Placement } from "./View.ts"

export interface Story {
  /** Press a button on the next tick. */
  press(control: Input.Button, player: Player.Id): this
  /** Hold a value until it is held at another. */
  hold<C extends Input.Control>(control: C, value: Input.Value<C>, player: Player.Id): this
  step(ticks?: number): this
  readonly tick: number
  /** The model at this path. Fails the story if nothing lives there. */
  read<const P extends Session.Path>(...path: P): Session.At<P>
  /** The recorded frames and final checkpoint of one simulation in the tree. */
  recording<D extends Scene.Root>(simulation: Scene.Ref<D>): Session.Recording<D>
  checkpoint(simulation: Scene.Ref<Scene.Root>): string
}

type Subject<D extends Scene.Spec, R> = Placement<string, D, R, "at"> | Scene.Logic<D, readonly Scene.Use[], string, R>
export declare function start<D extends Scene.Spec, R>(
  subject: Subject<D, R> & Scene.Mountable<R>, props: Scene.Props<D>, options: { readonly players: readonly Player.Id[]; readonly seed?: number }
): Story
