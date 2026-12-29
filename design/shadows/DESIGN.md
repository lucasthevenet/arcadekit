# Shadows and spot lights in Three: a light says what its shadow is for

Status: **proposed, with a prototype that works.** This is C15 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" below is fe83f91. [The prototype](prototype.patch) is a patch with tests, guide and changeset. Nothing in `packages/` changes yet.

A number is measured in Chromium with a software renderer, unless it says "estimate", or "read", which means read in the source of three 0.187.

## In short

1. A light that has a `shadow` throws one. `castShadow` stays on the things that stand in its way.
2. A sun has a direction, `from`, and no place. Its shadows are around its node, as far as `shadow.reach`, and follow the node in whole pixels of the map.
3. `Draw3D.SpotLight` is new. It shines along -z of its node, as a camera looks, or at a point with `lookAt`.
4. A lamp that throws a shadow has to say its `reach`. Its light and its shadows end there together.
5. `mapSize`, `softness` and `bias` have defaults that are worked out from each other. A game that names only the reach gets no dark stripes.
6. **This breaks callers.** Every sun has to write `from` for `position`. The compiler points at each of them.

![A board, a player at x = 5000, a spot light, a point light, a torch in a hand, and a board with soft shadows](look.png)

## The cause

One type, `Light`, serves three kinds of light, and three has settings that no prop reaches.

- **A place stands for a direction.** The sun shines from its position to the origin. In the node of a player, it turns as the player walks: (0, -.71, -.71) at x = 0 and (-.99, -.1, -.1) at x = 100. So no new prop could let the shadow follow.
- **The size of the area is a secret.** It is 10 by 10 units around the origin. A post at x = 6 throws nothing, and nothing says why. The dominoes reach through `beforeRender` by the name of an object to change it.
- **The settings hang together, and each is alone.** three takes its normal bias in units of the world and its blur in pixels. After a change of the area, the map or the blur, the bias is wrong.

## The API

```ts
interface Light {
  readonly color?: number
  readonly intensity?: number // At 0 it is off: no map is drawn, and nothing compiles when it comes back
}
export interface Shadow {
  readonly mapSize?: number   // Pixels along each side. 1024, or 512 for each of the six maps of a point light
  readonly softness?: number  // Width of the edge in units of the world. About three pixels by default
  readonly bias?: number      // Times what the pixels and the softness call for. 1 by default
}
export interface SunShadow extends Shadow {
  readonly reach: number      // How far around its node there are shadows
}

export interface AmbientLight extends Light {}
export interface DirectionalLight extends Light {
  readonly from: Vec3         // Where the sun stands, as a direction of the world
  readonly shadow?: SunShadow | undefined
}
interface Placed extends Light { readonly position?: Vec3 }
/** Without a shadow a lamp may shine without an end. */
type Reaching =
  | { readonly reach?: number | undefined; readonly shadow?: undefined }
  | { readonly reach: number; readonly shadow?: Shadow | undefined }
export type PointLight = Placed & Reaching
export type SpotLight = Placed & Reaching & {
  readonly rotation?: Vec3
  readonly quaternion?: readonly [x: number, y: number, z: number, w: number]
  readonly lookAt?: Vec3      // A point of the world. Otherwise it shines along -z of its node
  readonly angle?: number     // From the middle of the cone to its edge, in radians. 0.5 by default
  readonly penumbra?: number  // The share of the cone that fades out, 0 to 1. 0.3 by default
}

// Three.Draw. Draw3D has a node for each, where every prop can be bound.
readonly ambientLight: (key: string, props?: AmbientLight) => Node
readonly directionalLight: (key: string, props: DirectionalLight) => Node
readonly pointLight: (key: string, props?: PointLight) => Node
readonly spotLight: (key: string, props?: SpotLight) => Node

// Three.Settings
readonly shadows?: boolean    // Now true by default. With false no light throws a shadow, for a slow card
```

`Three` exports each type that says `export`. `Three.Light` goes away. `reach` is the word that `@arcadekit/gpu` has for how far the shadows of its sun go. `shadows` stays because `Quality.presets` turns it off for slow cards.

## What a game writes

```ts
// A sun over a small board.
yield* Draw3D.DirectionalLight.add("Sun", { from: [-0.2, 0.4, 0.23], shadow: { reach: 0.34 } })

// A sun over a world, in the view of the player. The torch turns with the player.
class HeroView extends Node.Service<HeroView>()("HeroView", {
  make: Effect.fn(function*(hero: Node.Observed<typeof Hero>) {
    yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 3, 2], intensity: 2, shadow: { reach: 40, mapSize: 2048 } })
    yield* Draw3D.SpotLight.add("Torch", {
      position: [0.4, 1.2, -0.3], reach: 25, angle: 0.4, intensity: Effect.map(hero.torch, on => on ? 200 : 0), shadow: {}
    })
  })
}) {}

// A lamp in a room, and a sun with soft shadows.
yield* Draw3D.SpotLight.add("Lamp", { position: [0, 3.8, 0], lookAt: [0, 0, 0], reach: 8, angle: 0.9, intensity: 60, shadow: {} })
yield* Draw3D.DirectionalLight.add("Haze", { from: [1, 3, 2], shadow: { reach: 15, softness: 0.6 } })
```

**The one trap.** With several players, a sun in the view of each is as many suns. Then the sun gets a node of its own, which follows the player who watches with `Node3D.bind`. The guide and the JSDoc in the patch say so.

## How it works

- **Following.** `Sun` in `lights.ts` overrides `updateMatrixWorld`. At that moment the node is placed and three has not read the light yet. It puts the middle of the map at the node, rounded to whole pixels along the axes of the light.
- **Bias.** With an edge that reaches `r` pixels to each side, a sample reads the map up to `r + √2` pixels away. The library lifts a surface by that much along its normal, times `bias`. A flat surface is then clear of itself at any slope.
- **Both sides in the map.** three keeps only the far sides of things in the map, because its lights have no bias. With a bias, light then gets in at the foot of a ball. Our bias is right for near sides too, so shapes and loaded models put both in. A plane that faces the light now throws a shadow as well.
- **Softness.** three takes 5 samples for an edge, which shows as grain when the edge is many pixels wide. So a wide `softness` halves the default `mapSize` until an edge reaches at most 4 pixels to each side. A `mapSize` that is given stays.
- **The map of a sun** goes 4 reaches towards the sun and 2 away from it. With the sun at 45 degrees, something higher than about 2.5 reaches throws no shadow. A deeper map costs draws under a low sun: 450 instead of 225 at 10 degrees in a world of 6,400 trees, and nothing more from 45 degrees up.
- **The first map** of a light is drawn even while it is off. So switching it on compiles nothing.

| File | Change |
| --- | --- |
| `lights.ts` | The types, `Sun`, `Spot`, and one function that turns the props into what three takes |
| `Three.ts`, `Draw3D.ts` | `spotLight` and `SpotLight`, and `shadows` is on by default |
| `materials.ts`, `gltf.ts` | Both sides go into the map |

## How callers move

| Today | Then |
| --- | --- |
| A sun with `position: [1, 2, 3]` | `from: [1, 2, 3]` |
| The same with `castShadow: true` | `shadow: { reach: 5 }` covers the same area |
| `shadowSize: 1024` | `shadow: { mapSize: 1024 }` |
| `shadowBias` | Nothing |
| A `PointLight` with `castShadow: true` | `reach: 15, shadow: {}`, with how far it should shine |
| `visible: false` on a light | `intensity: 0` |
| `Three.configure({ shadows: true })` | Nothing. It is the default |
| `beforeRender` that sets the shadow camera | Nothing. It would be written over |

The patch moves every caller in this repository. The dominoes lose their `beforeRender`.

## Limits

- **Shadows of a sun end in a hard line** at the reach. Choose one that is larger than what the camera shows, or hide the end in fog.
- **Low things.** With the usual edge and a reach of 20, a plate throws a shadow from a height of 0.1 on. With a softness of 1 it is 0.7. A lower `bias` helps only a little: 0.75 is still clean, and at 0.5 things begin to darken themselves.
- **Edges are equally wide everywhere**, and not narrow at the foot of a thing.
- **A thin dark line where things meet**, such as in the corners of a room. It comes with both sides in the map. At most 462 of 160,000 pixels were too dark, against 151 with only the far sides.
- **The softness is a guide.** From 2% to 98% dark, an edge is about 0.8 of it.
- **A lamp gets the bias of its full reach** everywhere. So do not give a lamp in a room a reach of 100.
- **A sun that crosses the sky** turns its map, so edges crawl while it moves.
- **A material that the game brings**, as with `h.mesh`, keeps its own `shadowSide`. The guide says to set it to both.
- **Lights in a glTF model** keep the settings of three.
- **A very wide cone** spreads its map thin. Use a point light.

## Cascades later

`SunShadow` can get an optional `cascades`, and no caller has to change. `reach`, `mapSize`, `softness` and `bias` name no camera and no single map, so they keep their meaning. three ships the shaders for two maps in its `SunLight`. That light has one bias and one blur for both maps, so the wide map would decide them (read).

## How it was chosen

| Design | Why not |
| --- | --- |
| **Add `shadowNormalBias`, `shadowReach` and `shadowSoftness` to `Light`** | The smallest change. The game then has to work out the bias again after every other change, and the sun still turns with the player |
| **A node for the area**, such as `Draw3D.ShadowArea` | A second thing to place, and it can be missing. The light has a node already |
| **Use `SunLight` of three** | It fits its maps to the camera, so the game cannot say how far. On the board a pixel was 0.13 units wide, against 0.00066 |
| **A bias in pixels** | Built twice. A value that was right went wrong when only the map got larger: 73% and 82% of the surface was dark at 2048 pixels. As a multiple, 0.8 to 1 stayed at 0.00% up to 4096 |
| **`from` is optional**, straight above | Built twice. An old `{ position, intensity }` that comes from a variable then compiles, and the sun is in another place |
| **Every lamp has to say its `reach`** | Built once. Today's lamps without a shadow need no change this way |
| **`size` for the map** | Beside `reach`, it reads as the size of the area |
| **Only the far sides in the map**, as three does | Built in all three. Light got in at the foot of round things |

Three designs were made apart from each other and built. All three came to `from`, to shadows around the node, and to a `shadow` on the light. A reviewer who had made none of them ran all three and chose the same base. The multiple for the bias, the required `from` and the lamp types come from another one than the base. The √2 and both sides in the map come from measurements after that.

## What was checked

| Check | Result |
| --- | --- |
| Area | A reach of 5 covers posts at -4 to 4, and at 4 to 12 when its node is at 8. The sun keeps its direction |
| Crawling | 40 steps of less than a pixel change 0 of 160,000 pixels near x = 0 and x = 1,000, and at most 5 at 20,000. Without whole steps it was about 4,000 |
| Dark stripes | 0.00% of double-sided hills, with the sun at 15 to 90 degrees, reach 0.34 to 60, 256 to 4096 pixels, softness 0 to 1, and for both lamps. With a bias of 0 it was 69% to 100% |
| Both sides | Balls, boxes, cylinders and plates darken 0 pixels on themselves in 25 cases, and let in no more light than with the far sides |
| Off and on | A light that starts off compiles nothing when it goes on. Without its `shadow` it gives the map back |
| Wrong numbers | Each is a `RangeError` that names the prop. A map that the card cannot make gets smaller, once |
| Tests | In the patch: 1,726 of 1,726 unit tests, 106 of 106 browser tests of three and of the renderers, the lighting and 3D physics runs, both type checks and the docs build. Six browser cases are new. The one for the foot of a ball fails when the map holds only the far sides |

Not checked: a real graphics card, how long a frame takes, Firefox and Safari, and a game played by a person.
