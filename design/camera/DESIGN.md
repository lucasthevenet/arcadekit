# Cameras: one node that does everything

Status: **a proposal, waiting for approval.** No library code has changed. [guide.mdx](guide.mdx) is the camera guide as if this already existed. The numbers come from a prototype that ran outside of this repository.

## In short

```ts
const camera = yield* Draw2D.Camera.add("Camera", { zoom: 1.5, limits: park, smoothing: "200 millis", drag: 0.2 })
yield* Node.connect(rover.crashed, () => camera.shake({ amplitude: 14, duration: "500 millis" }))
yield* camera.makeCurrent
const at = yield* Browser.pointer
const goal = at && (yield* camera.screenToWorld(at))
```

- The camera node owns its motion, its shakes and what it last showed. Games hold no camera state and do no camera math.
- The page works out one finished view for each camera and frame. All renderers, the layout of drawn controls and every question use that view.
- `arcadekit/camera`, `Canvas.withCamera` and `h.camera` go away. There is one way to make a camera.

![Before and after](before-after.png)

## Decisions for you

| # | Question | Recommended | The other way |
| --- | --- | --- | --- |
| 1 | What is `smoothing`? | **A time, `"200 millis"`**, the time after which about a third of the way is left. 0 is none, and more is smoother | A speed per second, `5`, as Godot and `Camera2D.follow` have since #975. It is familiar, but a larger "smoothing" is then less smooth, and 0 means "never arrives". `speed: 5` is `"200 millis"` |
| 2 | How is a screen split, or a map drawn? | **`Draw2D.viewport(box)`**: like `Draw2D.layer`, in a part of the surface. It needs one canvas, as the camera test page does today with `Viewport.split`. 2D only for now | Only separate surfaces, placed by CSS. That is less to build, but each part takes a canvas and a graphics context, and a map over the game is HTML |
| 3 | What does a 3D camera get? | **Shake, offset, smoothing, current, rays.** Smoothing is more than Godot has, and chase cameras want it. No limits and no margins, as in Godot | Also a box for the eye to stay in. A game can clamp the place of the node, and it knows better what is in the way |
| 4 | In what unit does a shake push? | **Units of the surface.** It looks equally strong at any zoom and in 3D, as `Camera2D.shake` does today | Units of the world, as `offset`. That is one unit less to know, but a map zoomed out hardly shakes |
| 5 | Does anything of `arcadekit/camera` stay? | **No.** The matrix of a lens moves to `Mat4`, because `Gpu.look` needs it | Keep `Camera2D.make` and `Camera3D.make` for people who draw on a canvas of their own. Then there are two ways again |

Three small things are not in your request, but take the place of what goes: `zoom: "fit"` (was `minimap`), `turns` (was `rotation`) and `Browser.pointer` (was `Viewport.pointer`, and the `(X + 1) / 2 * width` that the guides repeat). `Browser.pointer` is also what makes a tap right with two surfaces: the axes of `Input.pointer` do not say which one they are on.

## What it has

| Godot | Here | Note |
| --- | --- | --- |
| `make_current()`, `is_current()` | `camera.makeCurrent`, `camera.current` | |
| `limit_*` | `limits`, a `Bounds2` | A world smaller than the view is in the middle |
| `position_smoothing_*` | `smoothing` | |
| `drag_*_margin` | `drag`, one number or one for each side | 1 is the edge of the view, as in Godot |
| `offset`, `h_offset`, `v_offset` | `offset` | It can pass the limits, as in Godot |
| `ignore_rotation` | `turns`, the other way around | Upright by default, as in Godot |
| `reset_smoothing()` | `camera.snap` | |
| `get_screen_center_position()` | `camera.pose` | |
| `project_ray_*`, `project_position`, `unproject_position` | `camera.ray`, `camera.screenToWorld`, `camera.worldToScreen` | `worldToScreen` in space gives nothing for a point behind the camera |
| `get_frustum()` | `camera.frustum`, with `sphere` and `box` | `camera.visible` in the plane |
| none | `camera.shake` | In Godot everyone writes it with `offset` |
| `enabled`, `limit_smoothed`, `drag_*_enabled` | left out | A camera that nobody made current is off. The view always slows down into a limit. A margin of 0 is off |

## How it works

**On each tick**, after every process of the page:

1. Where the node is now.
2. **Drag.** The goal moves only as far as the node needs to be within the margins.
3. **Limits** hold the goal.
4. **Smoothing** takes the view to the goal: `c' = c·q + b·(1 − k) + a·(k − q)`, with `q = e^(−dt/s)` and `k = (1 − q)·s/dt`, for a goal that went from `a` to `b`. This is the exact answer for a goal that moves evenly.

**On each frame** nothing is stored but the answer. The view is between those of two ticks, held by the limits once more, for the size and zoom of this very frame. Then come `offset` and the shake. With neither `smoothing` nor `drag` the view is exactly where its node is drawn.

| State | Its one owner |
| --- | --- |
| Goal, view at the last two ticks, running shakes | the camera node |
| How late it was made current | the camera node. Which one is current is worked out from that and never stored |
| The view it showed last | the camera node. No step reads it |
| The part of the surface | the node with `Draw2D.viewport` |

**What a question gets.** In a handler it is the view that was drawn last, because that is what the player tapped. In a prop or a paint it is the view of the frame that is being drawn.

**Where the math is.** Once, in `arcadekit`. Today the same 2D camera is written in `Canvas.ts`, `Pixi.ts`, `Vgpu.ts`, `flat.ts` and a fifth time in `layout.ts`. Each renderer gets `{ x, y, angle, scale }` and applies it. Three.js still builds its own projection, because its passes read it, so a test compares the two.

## What was measured

Raw output is in [checks.txt](checks.txt).

- **The guide's Eye:** the pictures at both ends of the park and in the middle are the same files, byte for byte, before and after.
- **2D is the same on all renderers:** canvas, pixi, vgpu and gpu in six cases (zoomed, at a limit, shaking, smooth with margins and offset, turned, and all at once in a viewport). 0.000 % of the pixels differ by more than smoothed edges.
- **Picking matches the screen:** in all 24 of those, a landmark is seen within 0.07 units of where the camera says, and picking there gives its place in the world to 0.04 units. In 3D with Three.js, a ray through the pixel passes the middle of a ball of radius 0.1 by 0.003 units, also while shaking.
- **Display rate:** with limits, margins, smoothing and a shake, the view is the same to four digits at 30, 60, 144 and uneven frames per second, at every moment asked.
- **Smoothing at other rates:** a target runs for a second, turns round and stops. The view is where it should be at every rate:

  | | 30 Hz | 60 Hz | 144 Hz | uneven |
  | --- | --- | --- | --- | --- |
  | Godot's way, after 1 s | 245.232 | 240.324 | 237.472 | 242.593 |
  | `Camera2D.follow` today | 240.266 | 237.887 | 236.468 | 238.931 |
  | This design | 235.439 | 235.439 | 235.439 | 235.439 |

  It is also the same for a game that ticks 20, 30, 60 or 144 times per second.
- **A tap counts on one picture.** Real clicks and touches on two surfaces, one of them split in halves, each reach only the camera of the picture they are on. This holds for a tap shorter than a tick, and for a finger while the mouse rests elsewhere.
- **Order matters:** a camera that steps in the turn of its node lags one tick more when its target comes later in the tree (64.56 instead of 59.56 units at 300 per second). Stepping after every process gives 59.56 both ways.
- **What broke:** a camera must not read its props before it was drawn once. ion-rush binds `fov` to the size of the window, and its tests have none. With that rule its tests pass. The real one will also read only what moves it on a tick, and never the lens.
- **The existing tests on the prototype:** 427 of 427 in the browser, the ion-rush page, and 1219 of 1223 others. The 4 look for the `Camera` shape in what canvas draws, which is a group now. They need new expectations.

Not tried: `camera.frustum`, drawn controls in a `Draw2D.viewport`, and the cost per tick and frame (`bench:camera`). [prototype.patch](prototype.patch) is the prototype against b9c975b. It is here to look things up and goes away with this folder.

## What happens to what exists

| Today | Then |
| --- | --- |
| `Camera2D.make`, `Options`, `Camera` | Internal. `visible`, `worldToScreen` and `screenToWorld` are on the node |
| `Camera2D.follow` | `smoothing`, and `drag` for `deadZone` |
| `Camera2D.shake` | `camera.shake`, which keeps the time itself |
| `Camera2D.minimap` | `{ limits, zoom: "fit" }` |
| `Camera3D.make` | `Draw3D.Camera`. The matrices move to `Mat4.lookAt`, `Mat4.perspective` and `Mat4.orthographic`, which `Gpu.look` uses too |
| `Viewport.make`, `center`, `contains`, `split` | Removed. A box is `{ x, y, width, height }` as everywhere else |
| `Viewport.fit`, `Viewport.pointer` | `zoom: "fit"` and `Browser.pointer` |
| `Canvas.withCamera`, `h.camera` | Removed. What a node paints is already under the camera of its picture |
| `Visibility.visible`, `Visibility.frustum` | `Bounds2.intersects(yield* camera.visible, box)` and `camera.frustum` |
| `Gpu.look` | Unchanged. It is an eye for images and has no picture. It could use this later |

## Edge cases

| Case | What happens |
| --- | --- |
| Before the first frame | A camera does not step, because it does not know its size. The first frame shows it at rest at its node |
| Its node jumps | It glides there. Nothing is guessed from the distance. `snap` cuts |
| The current camera is freed | The one that was current before it, else the first in the tree. It kept following, so it is in place |
| Its node is nowhere | It is skipped, and starts anew at its node when that is back |
| No camera | As today: 2D from the corner, 3D from 0, 0, 5 |
| The surface changes its size | The next frame holds the limits with the new size |
| The screen is faster than the game | A tap waits for the next tick, and a frame or two can be drawn before that. The answer is then that much newer than the tap |
| Viewports that overlap | Both have the pointer. Ask the one on top first |
| Two surfaces show one camera | Each is right on the screen. Margins and questions go by the one drawn last, so give each its own camera |
| Several shakes | The strongest counts at each moment. Ten hits do not throw the picture away |
| A hidden page | The clock stops, and so do smoothing and shakes |

## The two shapes

**A. The camera node owns it all.** This is the proposal.

**B. Thin nodes that work together:** a place that glides, a place with limits, a picture with a shake. It lets a pet glide behind its owner too. But only one order of those steps is right, limits and margins need the zoom and the size of the view, and nobody owns the question "what is under this finger". That is the wiring that `Eye` does today.

## How it was chosen

Three designs were made independently. All three chose A, a step per tick, answers from the last view drawn, and the end of `arcadekit/camera`. A fourth reader compared them with the source and picked the third one (C) as the base, because it keeps the least state and is the only one that gets a tap right with several surfaces.

| Part | From | Instead of |
| --- | --- | --- |
| The API, `Browser.pointer`, a current camera that is worked out | C | `use` and `drop` with a stored choice (A), which two surfaces would overwrite. The pointer axes with the size of the screen (B), where one tap counts on both surfaces |
| Smoothing that is exact for a moving goal, the place of the step in a tick | B | A step that is exact only at rest (C). The turn of the node (A) |
| The test that holds the lens of three.js to that of the core | A | |
| The names `makeCurrent`, `worldToScreen`, `screenToWorld` | B | `use` and shorter names |
| `Draw2D.viewport` | the prototype | A box on the camera (A), which moves when the camera changes. An option of `layer` (B), which changes 29 files. Surfaces only (C) |

Two choices go against that reader, who would split a screen with surfaces only and shake in units of the world. They are decisions 2 and 4. The readers were models of one vendor, so this is no check from the outside.

## The work after approval

1. The camera nodes, one view for all stages and layout, `Draw2D.viewport`, `Browser.pointer`, with the checks above as tests in `test:browser`.
2. Remove what goes. Move the `camera`, `quality` and `sprites` test pages, the example of the guide, the benches and `test:camera` to the node.
3. ion-rush: its two lines of `sin` and `cos` become `camera.shake`, compared on screen.
4. The guide, the migration page, the skill reference, the README and a changeset.
