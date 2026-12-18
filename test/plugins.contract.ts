import { Context, Effect, Layer, Schema } from "effect"
import { Plugin } from "arcadekit/plugins"
import { Resource } from "arcadekit/ecs"
import { Height, festival } from "../examples/plugins/plugins.ts"
const { world } = festival(2).plan
const initial: number = world.initial().resource(Height)
void initial
// @ts-expect-error not registered by these plugins
world.initial().resource(Resource.make("Cloud", Schema.String, () => "white"))
// @ts-expect-error invalid capability
Plugin.define({ id: "bad", version: 1, capabilities: ["magic"] })
// @ts-expect-error deterministic configuration must be JSON
Plugin.define({ id: "bad", version: 1, config: { host: () => 0 } })
class Host extends Context.Service<Host, string>()("Host") {}
class Hud extends Context.Service<Hud, string>()("Hud") {}
const layer = Plugin.assemble([{ id: "hud", version: 1, layer: Layer.effect(Hud, Host) }]).layer
// @ts-expect-error external service still required
Effect.runPromise(Hud.pipe(Effect.provide(layer)))
