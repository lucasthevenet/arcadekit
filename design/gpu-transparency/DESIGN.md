# Transparency in the GPU renderer: an eye sorts rows, not things

Status: **proposed, with a prototype.** This is I18 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Main" below is 821b08b. The prototype is [`prototype.patch`](prototype.patch), and nothing in `packages/` has changed.

## In short

1. An eye paints all rows that let light through far to near, whatever thing they belong to. A game changes nothing to get this.
2. `"add"` and `"multiply"` take part when the page gives their rows. So a pane covers the spark behind it.
3. What has no `at` is painted where `sees` lists it, as today.
4. One public type grows. `sees` can hold a list in the list, which keeps things in an order of the game's own.
5. **One case gets worse until the game changes a line.** A wide mark on the ground is now sorted by its middle. It needs a list of its own, see "What changes for a game of today".

![The same scene from two sides, on main above and with the prototype below](look.png)

Above is main, below is the prototype, and left and right are the two sides. The scene lists smoke, panes, water and sparks in this order. So on main the water and the panes lie over smoke that is in front of them, and sparks shine through panes that should cover them.

## The cause

`Sight.sort` in `sets.ts` sorts the rows of one thing with `"over"`. `Seen.paint` in `frame.ts` then paints one thing after the other, in the order of `sees`. When rows of two lists stand between each other, no order of `sees` is right. For smoke between two panes, both orders are wrong from at least one side.

## What others do

- **Godot** [sorts see-through objects by the position of their node](https://docs.godotengine.org/en/stable/tutorials/3d/3d_rendering_limitations.html). `render_priority` of a material and `sorting_offset` of a node override it. Its docs say that objects that overlap can still come out wrong.
- **three.js** sorts objects by `groupOrder`, `renderOrder`, depth and then id (`RenderList.js`, 0.187). An `InstancedMesh` is one object there, so its instances are not sorted against anything else.

We take the rule from both. The far one is painted first, by where it stands. We sort rows and not objects, because here one thing holds thousands of rows. We do not take the numbers for priority. They would be a second place that says the order, next to `sees`, and the whole game has to agree on them.

## What a game writes

```ts
sees: { camera: [ground, smoke, panes, sparks] }             // Sorted between each other, in whatever order they are listed.
sees: { camera: [ground, lake, smoke, panes, haze] }         // The lake has no `each`, so it comes first. The haze of `Gpu.rows` comes last.
sees: { camera: [ground, [tracks], [stains], smoke, panes] } // Marks on the ground keep their order from every side.
```

| Question | Answer |
| --- | --- |
| Where does a row stand? | At its `at`, not at its corners. The depth is along the view, as on main, so orthographic cameras work too |
| A spark behind glass | Is covered. In front of the glass it shines over it |
| A lake of one piece | It has no `at`. List it first, and all smoke is in front of it |
| Smoke before and behind a lake | Cut the lake into tiles, each a row. The picture above does that |
| Rows of `Gpu.rows` | Only the card knows them. They are painted where `sees` lists them, as on main |
| This one first, or this one last | `[[marks], smoke, panes]` or `[smoke, panes, [marker]]`. Solid things still hide a marker |
| The same depth | The order in `sees`, then the order of the rows. It does not depend on the last picture, so a still picture cannot flicker |
| Two eyes that see the same thing | Each has its own `sees`, so each can have its own order |

**The one trap.** What has no `at` parts what is before it from what is after it. In `[smoke, haze, panes]` smoke and panes are not sorted between each other. An inner list in the middle does the same. The guide says to put such things first or last.

## What changes for a game of today

| In `sees` today | What happens | What to do |
| --- | --- | --- |
| Several lists with `at` that let light through | They are sorted between each other | Nothing. This is what the issue asks for |
| Tracks and stains on the ground, in lists with `at` | They can swap when the camera turns | `[tracks], [stains]` |
| A wide mark in a list with `at`, and smoke above its far half | The middle of the mark is nearer than the smoke, so the mark covers it. Main had it right if the mark came first | `[marks]` |
| Things without `at`, or from `Gpu.rows` | The same as today | Nothing |

No game or example in this repository has two such things in one eye, so nothing here has to change. One test does. In `gpu-images.test.ts` a flare in front of a pane was covered by half, because `sees` listed it first. It now shines over the pane.

## Public types that change

```ts
readonly sees: { readonly [K in …]: readonly (Thing | readonly Thing[])[] }   // was readonly Thing[]
```

The comments of `sees` and `blend` change with it. Marks on the ground are why any change is needed. On main two lists keep the order of `sees`, and sorting takes that away, so a game needs a way to ask for it.

## Data shape

```ts
// plan.ts, once per picture. Replaces `draws` of an eye. The first layer has all that is solid.
interface Layer { readonly sorted: boolean; readonly draws: readonly ThingDrawing[] }
function layersOf(sees: Sees): ThingNode[][]            // A new layer at each inner list and at each thing without an `at`.
const needsOrder = (layer: readonly ThingNode[]) => …   // It has "over", or both "add" and "multiply".

// sets.ts. `Sight` was both of these at once, with a branch for "over". It keeps what they share.
interface Painting { solid; changed; prepare(view): readonly Counted[]; paint(pass): void; rest(); destroy() }
class Counted implements Painting {}                    // One thing, culled on the card and drawn from a kept bundle, as today.

// sorted.ts, new. One sorted layer in one eye.
class Sorted implements Painting {}
interface Run { readonly part: Part; readonly mesh: Mesh; readonly start: number; count: number }
```

| State | Owner | Written |
| --- | --- | --- |
| Which things are sorted together | `Plan` | Once per picture |
| The rows of a thing in painted order (`seen`, on the card) | `Sight` | When the order changes |
| The runs | `Sorted` | When the order changes |
| The order of the last picture | Nobody. Main kept it in `Sight.sorted` | |

## What happens in a frame

1. An eye in which nothing has changed is not touched, as today.
2. If only a light changed, or edges that shift, the order stays and only the drawing is repeated.
3. Otherwise `Sorted.prepare` leaves out the rows that the eye does not see. It writes one number for each other row, the depth above and its place below. The number stays under 2^53, so a `Float64Array` holds it exactly.
4. `Float64Array.sort` without a comparator puts them in order. The place settles ties.
5. One walk hands each row to the `seen` list of its thing. It begins a **run** when something else has to come in between. A run is one `drawIndexed` that starts at its place in `seen` with `firstInstance`.
6. Rows with `"add"` join the last run of their thing if only `"add"` came since, because sums come out the same in any order. The same holds for `"multiply"`. So two lists of sparks between two panes are two draws and not hundreds.

No shader, pipeline or bind group changes. Solid things, and lights without `"over"` near them, keep their culling on the card and their bundles. `behind` and `moved` work as before, in the same passes. Each row can have its own mesh.

## What it costs

Time in the page from `present` until the commands are sent. The real renderer on Chromium, with a camera that turns a little in each picture. Two runs of 20 pictures for each side, main and prototype in turns. Each cell has the median of both runs in ms.

| Picture | Draws | Main | Prototype |
| --- | --- | --- | --- |
| 10,000 solid rows | kept bundle | 0.6, 0.5 | 0.5, 0.5 |
| 60 solid things | kept bundles | 0.9, 0.8 | 0.9, 1.0 |
| 10,000 `"add"` | kept bundle | 0.4, 0.5 | 0.6, 0.5 |
| 10,000 `"over"`, one thing | 1 | 2.2, 2.0 | 2.5, 2.8 |
| The same, and the camera jumps each time | 1 | 4.5, 4.1 | 2.4, 2.4 |
| 5,000 + 5,000 `"over"`, one group behind the other | 2 | 2.6, 2.3 | 2.3, 2.2 |
| 5,000 + 5,000 `"over"`, mixed at random | 4,997 | 1.9, 1.9 | **3.6, 3.5** |
| 5,000 + 5,000 `"over"`, strictly in turns | 10,000 | 1.2, 1.1 | **4.4, 4.2** |
| Mixed at random, still camera, edges that shift | 5,154 | 1.1, 1.0 | 1.5, 1.4 |
| 9,900 `"add"` + 100 `"over"` | 201 | 0.6, 0.5 | **2.5, 2.5** |
| The same, with `[sparks]` in a list of its own | 1 | 0.6, 0.5 | 0.6, 0.5 |

- **What limits it.** For things apart it is the work on the rows. In Node, 10,000 rows took 1.3 ms, of which 0.6 were the sort. For things in turns the draw calls come on top, and the worst case has one for each row.
- **One thing with `"over"`** is 0.3 to 0.8 ms slower while the camera creeps, because main starts from the order of the last picture. After a jump it is about 2 ms faster.
- **A game without `"over"` pays nothing** that can be measured.
- **Sparks pay once glass is in the same eye**, about 2 ms for 10,000. A game with very many can give them a list of their own. Then the card culls them again, but they no longer sort against the glass.
- **The card.** The time until it was done was 160 to 200 ms for each big picture on both sides. This machine paints on the processor, so that says nothing about 10,000 draws on a real card.

## Limits

- **Rows that cut through each other**, or are large, are painted whole. Getting that right needs an order per pixel.
- **Rows of a shader** have one place in the order.
- **Each eye sorts for itself.** Two players on one screen will pay twice. That is not measured.
- **No marker over solid things.** That needs an option for depth, which belongs to I19.
- **Reversed depth (I19) turns the order around**, because the depth here comes from the matrix of the eye. Whoever builds I19 has to turn the sign in `sorted.ts`. The new tests should fail if they forget.
- **Particles (I16)** in a list with an `at` are rows like any other, so they are sorted. Soft edges near other things are not part of this.

## How it was chosen

Three designs were made apart from each other, each with a prototype that passes the same two cases. The questions they were compared by were written down before. A fourth run, which had made none of them, read all the code and compared how each sorts 1,200 random pictures with a plain painter. All three were right every time. That did not cover how they group things, which the tests do. All runs used models of one vendor, so a mistake that they share would not show.

| Design | What it did | Verdict |
| --- | --- | --- |
| **B** | A list inside of `sees` | **The base.** It says the order in the one place that already does, and each eye can have another. The fewest lines, and the fastest with many things |
| **C** | The same split, with an option `whole` on a thing | From it comes keeping the order when only a light changed. The name does not say anything about order |
| **A** | An option `order: "sees"` on a thing, and a merge of sorted lists | It keeps the most of what is there. But `Sight` keeps two jobs, and `"add"` next to `"multiply"` is not sorted. From it come the tests with a camera that goes around |

The judge picked B too, with the same graft. It also pointed out that a wide mark now goes wrong unless the game acts, which none of the three had said to a game author.

If you prefer an option on a thing to a list in `sees`, take the name `order: "sees"`. The rest of the design stays the same.

Also not taken:

| Alternative | Why not |
| --- | --- |
| Sort only `"over"` between things | Cheaper for sparks. But a spark behind glass stays wrong from one side |
| Sort things by their middle, as Godot does | A list can have panes on both sides of the smoke |
| Order per pixel, by weights or by peeling | No sort, and it takes `Gpu.rows`. But weights are a guess that two panes already show, and peeling paints the scene once per layer. Both change every shader with `blend` |
| Sort on the card | Two things have two pipelines, and the card cannot switch between them. It needs one shader for all things |

## What was checked

On the prototype in the patch:

| Check | Result |
| --- | --- |
| New tests, 22 | All pass. On main 21 fail, some of them only because main takes no list in `sees` |
| Whole `browser-gpu`, 88 tests | 87 pass. "Gpu measures what a picture costs the card" fails, as it does on main |
| Whole `browser-gpu-weak`, a card with low limits | 88 of 88 pass |
| `renderers`, `gpu-cost` and `fill` in all browser projects | 92 of 92 pass |
| Unit tests of the package, both type checks, docs build, `sabotage:check` | Pass |
| Ten rules broken on purpose | Each is caught by at least one new test |

The new tests paint random scenes of up to five things and compare pixels with a painter in the test that adds up the light row by row. They do so in perspective and orthographic, from both sides, and with a camera that goes around.

**Not checked:** a real graphics card, Firefox, Safari, two players on one screen, and how often the worst mix happens in a real game.

"Gpu brings a picture back on a new device after a loss" failed once while design B was tested and once for C, each time on a busy machine. It did not come back in 100 losses, nor in the runs above. Watch it when this is built.

## How to build it

1. **Split `Sight`** into what is shared and `Counted`. No picture changes, and all tests of today pass as they are.
2. **Add layers and `Sorted`**, with the type of `sees`, the guide, the changeset and the tests. The changeset names the marks on the ground, because no type error will.

The patch has both steps. Apply it to 821b08b with `git apply design/gpu-transparency/prototype.patch`.
