/** What the compiler checks of a scene that lives in the world of another, and of a collection. */
import { Schema } from "effect"
import { Player, Scene, Session } from "arcadekit"
import { type Entity, World } from "arcadekit/ecs"
import { Body, Shape } from "arcadekit/physics/2d"
import { Derby, DerbyLogic } from "./fixtures/derby/derby.ts"
import { KartLogic } from "./fixtures/derby/kart.ts"
import { Shell, ShellLogic } from "./fixtures/derby/shell.ts"
import { space } from "./fixtures/derby/space.ts"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const equal = <A, B>(_: Equal<A, B>) => {}

// Whoever owns the world supplies it to everything below, so the whole match needs nothing more.
Session.local(DerbyLogic)
// @ts-expect-error nothing above a shell owns the world it lives in
Session.local(ShellLogic, { key: 1, props: { x: 0, y: 0, vx: 0, vy: 0 } })

const Empty = Scene.simulation({ name: "Empty", world: space })
const place = { key: Player.Id.make("0"), props: { x: 0, y: 0, angle: 0 } }
// @ts-expect-error a kart fires shells, and no scene above it holds a collection of them
Session.local(Empty.logic({ children: () => ({ kart: Scene.child(KartLogic, place) }) }))
Session.local(Empty.logic({ children: () => ({ kart: Scene.child(KartLogic, place), shells: Scene.many(ShellLogic) }) }))

const Other = Scene.simulation({ name: "Other", world: World.define({ components: [] }) })
// @ts-expect-error the world of this scene is not the one a shell lives in
Session.local(Other.logic({ children: () => ({ shells: Scene.many(ShellLogic) }) }))

// @ts-expect-error the members of a collection are named by the numbers it gives out, and a kart by its player
Scene.many(KartLogic)
// @ts-expect-error a member starts with the props of its scene
Scene.many(ShellLogic, { start: [{ x: 0 }] })

const Buggy = Scene.simulation({
  name: "Buggy", key: Player.Id, props: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }), within: space, parts: Body.parts
})
const frame = Body.dynamic({ shape: Shape.box(1, 1) })
Buggy.logic({
  uses: [Shell, Derby],
  parts: ({ key, props }) => {
    equal<typeof key, Player.Id>(true)
    return Body.at(frame, props)
  },
  step($) {
    equal<typeof $.parts.pose.x, number>(true)
    equal<typeof $.entity, Entity.Ref>(true)
    // @ts-expect-error parts change with `put`
    $.parts.pose.x = 1
    // @ts-expect-error a resident reads the world, and only the scene that owns it writes there
    void $.write
    // @ts-expect-error a shell flies with a speed
    $.spawn(Shell, { x: 0, y: 0 })
    // @ts-expect-error the match is no collection
    $.spawn(Derby)
    // @ts-expect-error there is no such part
    return $.put({ wheels: 4 })
  }
})
Buggy.logic({
  parts: ({ props }) => Body.at(frame, props),
  // @ts-expect-error a logic lists what it spawns
  step: $ => $.spawn(Shell, { x: 0, y: 0, vx: 0, vy: 0 })
})
// @ts-expect-error a scene that lives somewhere says how it starts there
Buggy.logic({})

const Alone = Scene.simulation({ name: "Alone", key: Schema.Int, model: Schema.Struct({ n: Schema.Int }) })
Alone.logic({
  init: () => ({ n: 0 }),
  step($) {
    equal<typeof $.key, number>(true)
    // @ts-expect-error a scene with no place in a world has no parts
    void $.parts
    // @ts-expect-error and nothing there to tell anything
    void $.tell
    return $
  }
})
