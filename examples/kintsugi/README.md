# Kintsugi

![Sagi and Tetsu on the lake at dusk](public/cover.webp)

A one-on-one fighting game between two pieces of pottery. Sagi is white porcelain with a fox's mask, quick and far reaching. Tetsu is black raku in lacquered armour, slow and heavy. Every blow that lands cracks the glaze where it hit. Gold poured into the cracks brings health back, and the seam it leaves makes the fighter stronger. The last blow breaks the loser to pieces.

The picture is ray traced in WebGPU, from signed distance fields that crack and mend as the fight goes on. The fight is a deterministic Arcadekit simulation that knows nothing of the picture, so the same rules run against the machine, on one keyboard, in a test and across a network with rollback.

## Play

Run from the repository root with Node 24 and pnpm 11. Use a browser with WebGPU and a graphics card that can use it.

```sh
pnpm install --frozen-lockfile
pnpm --filter @arcadekit/vgpu... run build
pnpm --filter @arcadekit/kintsugi dev
```

| Action | One player | Standard gamepad |
| --- | --- | --- |
| Walk | A / D or left / right | Left stick or D-pad |
| Dash | Space, or tap a direction twice | Right bumper |
| Jump, crouch | W / S or up / down | D-pad or left stick |
| Light, Heavy, Special | J, K, L | Left, top and right face button |
| Mend | I | Bottom face button |
| Grab | U | Left bumper |
| Art | O | Right trigger |
| Pause | Escape | Start |

In a fight the arrows are yours only against the CPU. In Training they move the rival, with the rest of the second player's keys, and in the Rollback lab they do nothing.

Walk away from a blow to block it. Crouch as well to block a low one. How to play in the menu lists the keys of the fight, for two players at one keyboard too, and every move with its startup and damage. Training shows the full frame data. On a touchscreen a stick and buttons appear with the first touch.

Mend is the heart of the game. The first instant of it parries. Held longer, it spends one of three bars of gold to give back the part of the health that can still be saved, and whoever finishes carries one more seam. All three bars buy an Art.

- **Versus CPU** in three strengths. The machine sees the fight late, like a person, and presses the same buttons.
- **Two players** on one keyboard or two gamepads.
- **Training** with hit boxes, frame data and a rival who does as told.
- **Rollback lab** plays across a pretend network whose delay you choose, and shows how far ahead your machine is guessing and how often it guessed wrong.
- **Photo mode** in the pause menu holds the moment and lets a path tracer finish the picture.

## Follow a blow through the game

1. [Controls](src/fight/controls.ts) turn keys and pad buttons into the bits of one integer per tick. The machine in [cpu.ts](src/fight/cpu.ts) makes the same integer, so the rules can't tell them apart.
2. [Duel](src/fight/duel.ts) reads both players with one ECS system, because `$.input` in a shared scene merges everybody's controls and a system's `seats` do not. The [rules](src/fight/rules.ts) are plain functions from one state to the next. Their numbers are data in [moves.ts](src/fight/moves.ts).
3. A blow that lands adds a wound to the state: a place on the body, a seed and a strength. That is all the simulation says about cracks, and enough for every machine to draw the same ones.
4. [Game](src/game/game.ts) holds menus, pause and scores, and opens each match as a session. In the lab it opens an online session instead, and nothing else changes. The far end is [a real session host](src/net/room.ts) in the same page, behind [a slow cable](src/net/link.ts).
5. [The rig](src/rig/puppet.ts) poses 24 pieces of a body from the state alone, with springs for cloth and cords. [The film](src/view/film.ts) adds the camera, the weather and the sparks, and hands the renderer one [shot](src/render/shot.ts) per frame.
6. [The HUD](src/web/hud.ts) and the menus are HTML from the same scenes. Sounds follow the confirmed state, so a rollback never plays one twice.

## How the picture is made

[Renderer](src/render/renderer.ts) runs its own frame graph on the device that `@arcadekit/vgpu` opens.

1. A compute pass bakes every body part into a brick of a 3D texture as a distance field, and bakes it again when a blow breaks a hole in it. The cracks themselves are drawn by the shader. The pose moves the bricks.
2. One pass traces a ray per pixel through the bricks to the fighters, the scenery and the lake, with soft shadows and with reflections in glaze, gold and water.
3. Except on Ultra, the traced picture is smaller than the canvas. Successive frames aim between the pixels, and [resolve.wgsl](src/render/shaders/resolve.wgsl) settles them into a sharp one.
4. Sparks and shards live in GPU buffers and are moved by compute passes. Ripples are a small wave simulation that everything falling into the lake disturbs.
5. Depth of field, motion blur, shafts of light, bloom and film grain finish the frame.
6. [Photo mode](src/render/shaders/path.wgsl) adds a path tracer with real bounces and area lights to these steps, collects a thousand paths per pixel and fades over to the result.

WebGPU gives a page no access to the ray tracing units of a graphics card, so all of this is written as ordinary shaders. An earlier version took about 3.5 ms a frame at 1080p on a GeForce RTX 5090. Slower cards have not been measured. The automatic setting lowers the traced resolution for them, and Settings has fixed steps too.

## Where the library ended

Arcadekit carried the rules, sessions, rollback, input, menus and sound. These limits shaped the rest, and each has an issue for its solution.

| Limit | What Kintsugi does |
| --- | --- |
| `@arcadekit/vgpu` opens one render pass on the canvas, without depth. It has no nodes for compute or offscreen passes. [#898](https://github.com/lucasthevenet/arcadekit/issues/898) | [screen.ts](src/render/screen.ts) runs the whole frame graph in `beforeRender` and draws the result as one effect. |
| `beforeRender` is not given the model or the time. [#898](https://github.com/lucasthevenet/arcadekit/issues/898) | The view leaves a function that makes the picture, and the hook calls it. |
| A view also runs once per tick without drawing, and can't tell. A film that moves on in it loses its cuts and splashes. [#902](https://github.com/lucasthevenet/arcadekit/issues/902) | Because of that function, the film moves on only when a frame is drawn. |
| A panel keeps the size and shape it was made with. [#900](https://github.com/lucasthevenet/arcadekit/issues/900) | `beforeRender` resizes the surface to the element. |
| The adapter does not pass a surface format or color space on to vgpu. [#899](https://github.com/lucasthevenet/arcadekit/issues/899) | The picture is standard dynamic range in sRGB. |
| Arcadekit does not measure the time the graphics card needs. `h.cost` is time on the processor. vgpu's `timer` can, on a device opened with `timestamp-query`. [#903](https://github.com/lucasthevenet/arcadekit/issues/903) | [screen.ts](src/render/screen.ts) times the queue and feeds `Quality.adaptive`. |
| `h.lerp` reads the view's own model, not a session seen through `h.get` or `h.predicted`. [#904](https://github.com/lucasthevenet/arcadekit/issues/904) | [projector.ts](src/view/projector.ts) keeps the previous tick itself. |
| `Session.online` always predicts 12 ticks at most. Past about 83 ms each way, a player's own buttons arrive too late. [#905](https://github.com/lucasthevenet/arcadekit/issues/905) | The lab's delay ends there. |
| `Transport.join` learns the room and the seats, not the props of the session. [#907](https://github.com/lucasthevenet/arcadekit/issues/907) | The room name carries the fighters. |
| Only a local session can be frozen. [#908](https://github.com/lucasthevenet/arcadekit/issues/908) | In the lab, the pause menu says that the far end does not wait. |
| There is no WebRTC transport. [#909](https://github.com/lucasthevenet/arcadekit/issues/909) | Kintsugi has no online matches between two homes, only the lab. |
| An audio bus has a gain and a limit of voices, but no effects. [#911](https://github.com/lucasthevenet/arcadekit/issues/911) | [scripts/audio](scripts/audio) renders the echo into the sounds themselves. |
| Checking, copying and freezing the model costs about 0.1 ms a tick here. The rules need less than 0.02 ms, and a rollback pays for every tick again. [#913](https://github.com/lucasthevenet/arcadekit/issues/913) | The state holds only what the rules read, with a cap on every list. |

Two limits belong to WebGPU and vgpu. Hardware ray tracing is out of reach, and a WGSL module may not declare bindings, so [vite.config.ts](vite.config.ts) pastes the shader files together instead.

## Test and customize

After the library build, run these independently from the repository root.

```sh
pnpm --filter @arcadekit/kintsugi test
pnpm --filter @arcadekit/kintsugi typecheck
pnpm --filter @arcadekit/kintsugi build
pnpm --filter @arcadekit/kintsugi preview    # serves what build made
```

The [rules](test/rules.test.ts), the [machine](test/cpu.test.ts) and the [menus](test/game.test.ts) are tested without a browser. The [rollback test](test/rollback.test.ts) plays a match at two ends of a bad network and compares them. The [browser test](../../test/kintsugi.e2e.mjs) builds the package and draws a duel with software WebGPU.

Three scripts look at the picture without anybody playing. Set `GPU=1` to use the graphics card and the installed Chrome.

```sh
cd examples/kintsugi
node scripts/shot.mjs out.png "a=kick:9" "a=kick:16"    # frozen moments, as one sheet (needs ffmpeg)
node scripts/play.mjs out Enter Enter wait:2000 shot     # the real page, played by a list of keys
GPU=1 node scripts/speed.mjs                             # what a frame costs
```

To change a move, edit its entry in `moves.ts`. The hit boxes, the machine, the move list and the length of the animation follow. To add a fighter, begin with its [parts](src/rig/sagi.ts) and the [painter](src/render/shaders/skin-sagi.wgsl) of its glaze.

Everything here is made in code: the fighters, the lake, the drawings in the menus, and the sounds and music, which [scripts/audio](scripts/audio) renders. The typefaces are Kaisei Tokumin, Yuji Boku and Instrument Sans under the SIL Open Font License. The licences are [next to them](public/fonts).
