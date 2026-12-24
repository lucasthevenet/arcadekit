# Running the examples

Run these checks from the [workspace root](../README.md) after installing dependencies. Choose the script for the example you want to check. Browser builds write to the root `dist/` directory. For network testing, see the service commands for Rally Bay, Windward Cup and Lantern Reef below.

Each folder holds one project: its scene, views, art and the `play-*` script that runs or builds it. A browser build in `<name>/play-<name>.mjs` writes `dist/<name>.html`. [`shared/`](shared) holds the HTML page helpers and the local server for the network examples.

## Pair a renderer with HTML controls

Start with [Domino Run](dominoes/dominoes-view.ts) for Three.js or [Orbit Survey](spatial/spatial-canvas.ts) for Canvas. Both place a renderer inside an Effect UI layout with `h.viewport(Board)`. Pass that view and a container to `Browser.run`. The board, HUD and buttons are views of one scene.

| Task | Example |
| --- | --- |
| Put a renderer and HTML on the same child | [Training and online tracks in Rally](rally/rally-track.ts) |
| Draw one simulation with two cameras | [Sky and overview in Star Census](quality/quality-view.ts) |
| Keep a display setting out of the replay | [Camera zoom in Alpine Post](level/level-canvas.ts) |
| Use the same actions for clicks and keyboard shortcuts | [The boost of Wind Sprint](audio/feedback-canvas.ts) |
| Send a click with data to a simulation | [Buoys in The Last Ferry](dialogue/dialogue-view.ts) |
| Rebind controls during a game | [Keyboard picker in Gate Rush](input/input-canvas.ts) |
| Read a live score from a transport | [Scoreboard in Peg Drop](profiling/profiling-view.ts) |
| Operate a test server independently of the game | [Server panel in Rally](rally/rally-view.ts) |

## `pnpm run example`

[The console example](race/play.ts) queues boosts at ticks 1, 2 and 31. The middle boost is refused. The runner finishes at tick 76, and a score service prints the result. No graphics or external services are required.

## `pnpm run example:relay`

The [root scene](relay/relay.ts) selects a lobby, a race, a pause menu or the results. The screens emit Confirmed, the race emits Finished, and only the root knows what comes next. The [relay example](relay/play-relay.ts) starts in the lobby, pauses the race for 20 ticks, reaches the results at tick 99 and returns to the lobby. The race itself still takes 76 ticks.

## `pnpm run example:save`

The [save example](relay/play-save.ts) closes a paused match, restores the parent, paused race and menu in a new scope and saves the result as a second revision.

## `pnpm run example:replay`

The [replay example](race/play-replay.ts) moves the first boost from tick 1 to tick 3 on a separate timeline. Inspecting tick 31 explains why the runner finishes 12 ticks later.

## `pnpm run example:inspector`

The [inspector example](inspector/inspector.ts) builds a self-contained `dist/inspector.html`. Open it in a browser, send a parcel with Space and pause to inspect it in **World**. Press X with the game focused to see a rejected dispatch in **Activity**.

## `pnpm run example:input`

[Gate Rush](input/input.ts) builds a self-contained `dist/input.html`. Steer two ships with A/D and the arrows, a mouse or pen, two fingers or two gamepads. Press Space to start or pause. Swap the keyboard controls during a run.

## `pnpm run example:spatial`

[Orbit Survey](spatial/spatial.ts) builds `dist/spatial.html`. Click or drag to find nearby satellites and moons. Pause the orbits, adjust the radius and switch between a grid and a bounding volume hierarchy (BVH).

## `pnpm run example:navigation`

[Harbor Pilot](navigation/navigation.ts) builds a self-contained `dist/navigation.html`. Place a buoy in the narrow channel on the dotted route, then set sail. Move the flag or block a passage while underway to see the boat replan. With the map focused, use the arrows and Enter to edit, Space to sail or pause and R to reset.

## `pnpm run example:ai`

[Pollen Patrol](ai/ai.ts) builds `dist/ai.html`. Choose a flower and trigger rain while the bee carries nectar. Watch the active behavior switch to shelter, then finish delivery when the weather clears. With the meadow focused, use 1–3 to select a flower, R to change the weather, Space to pause and N to advance one tick.

## `pnpm run example:level`

[Alpine Post](level/level.ts) builds a self-contained `dist/level.html` from [five Tiled maps](level/levels). Drive east to collect the mail. Reverse to watch unloaded sections return with their letters still collected. The track shows scheduled and active sections. Zoom changes the view while the train determines which sections load. With the game focused, use the arrow keys to travel, Space to stop and R to reset.

## `pnpm run example:inventory`

[Moonbrew](inventory/inventory.ts) builds a self-contained `dist/inventory.html`. Gather ingredients and brew three orders. Select a stack in the satchel, then choose another slot to move, merge or swap it. **Split one** moves a single unit. **Return one** gives an ingredient back to the garden. Deliver each order to earn its coins.

## `pnpm run example:abilities`

[Skybloom](abilities/abilities.ts) builds a self-contained `dist/abilities.html`. Water each floating island with Rain, then channel Sunbeam to grow its tree. Spend nine sunlight on Bloom to restore the garden. Tap an island or aim with the arrow keys. Cast with the buttons or 1–3, cancel Sunbeam with Escape and restart with R.

## `pnpm run example:dialogue`

[The Last Ferry](dialogue/dialogue.ts) builds a self-contained `dist/dialogue.html`. Talk to Moss, relight three buoys and guide the ferry to Moon Cove or Bellwick Village. Each route has its own signal sequence and ending. Tap the replies and buoys, or use 1–2 to reply, A–C to signal and R to restart.

## `pnpm run example:progression`

[Reef Runner](progression/progression.ts) builds a self-contained `dist/progression.html`. Collect pearls, spend skill points and reach the vault at level 5 before your air runs out. Tap glowing tiles and upgrades, or move with the arrow keys or WASD. Use 1–3 for Fins, Tank and Magnet, Q/E/Z/C for diagonal moves with Fins and R to restart. Reassign points mid-dive to try a different route. Changing tanks preserves the air already spent.

## `pnpm run example:turns`

[Orchard Draft](turns/turns.ts) builds `dist/turns.html`. Predict the fruit that will remain, then pick one fruit each. A correct prediction earns four extra points. The trailing player picks first in the next round. Tap the cards or use 1–3, Enter to continue and R to restart.

## `pnpm run example:timers`

[Starfall](timers/timers.ts) builds `dist/timers.html`. Tap a star or press its letter before it fades. Changing the sky leaves the star sequence intact. Press Escape to pause.

## `pnpm run example:constraints`

[Bell Walk](constraints/constraints.ts) builds `dist/constraints.html`. Hold an arrow key, A/D or an on-screen arrow to walk the hiker up two steps. Push the hanging bell and walk back through its swing. R resets the trail.

## `pnpm run example:animation`

[Puffin Post](animation/animation.ts) builds `dist/animation.html`. Tap the scene or press Space when the letter is in the striped zone. A marker at the top of the jump checks whether the puffin caught the letter.

## `pnpm run example:timeline`

[Moonrise Crossing](timeline/timeline.ts) builds `dist/timeline.html`. Pause the crossing, scrub the playhead or skip to the harbor. The moon, sail and lights run on independent tracks.

## `pnpm run example:camera`

[Twin Trails](camera/camera.ts) builds `dist/camera.html`. Guide two rovers from their own cameras or the shared minimap.

## `pnpm run example:sprites`

[Cloud Cart](sprites/sprites.ts) builds `dist/sprites.html`. Switch rails to collect stars along a scrolling mountain route.

## `pnpm run example:lighting`

[Lantern Hill](lighting/lighting.ts) builds `dist/lighting.html`. The [Effect UI controls](lighting/lighting-view.ts) change the lighting and camera distance of a [Three.js windmill](lighting/lighting-three.ts). Its camera panel feeds a depth-aware outline and a quarter-resolution glow.

## `pnpm run example:particles`

[Night Bloom](particles/particles.ts) builds `dist/particles.html`. Draw a trail of sparks and trigger bursts.

## `pnpm run example:quality`

[Star Census](quality/quality.ts) builds `dist/quality.html`. Pan across a star field and simulate rendering costs. The main canvas adapts its resolution while the [second camera](quality/quality-view.ts) tracks the visible region at a fixed resolution.

## `pnpm run example:accessibility`

[Bell Garden](accessibility/accessibility.ts) builds `dist/accessibility.html`. Play a melody in English or Arabic with sound on or off.

## `pnpm run example:commands`

[Trail Radio](commands/commands.ts) owns a forecast command and a keyed subscription. The example builds `dist/commands.html`. Change routes to cancel a forecast or disconnect a simulated radio feed.

## `pnpm run example:plugins`

[Kite Festival](plugins/plugins.ts) builds `dist/plugins.html`. Save and restore a flight with matching wind and kite plugins.

## `pnpm run example:worker`

[Little Current](worker/worker.ts) builds `dist/worker.html` with a bundled worker. Guide the shoal while its simulation runs off the main thread.

## `pnpm run example:outbox`

[Parcel Pier](outbox/outbox.ts) builds `dist/outbox.html`. Simulate a lost reply and recover the same delivery after a reload.

## `pnpm run example:pong`

[Lumen Court](pong/court.ts) builds `dist/pong.html`. Turn the paddle with a click, tap or Space. One module holds the simulation, the canvas view that draws the court and the HTML page that displays the score. The turn action reverses the paddle on the tick it is pressed.

## `pnpm run example:rally`

[Slipstream](rally/rally.ts) builds `dist/rally.html`. Boost during matchmaking, cancel a search or connection, then join, leave and reconnect. The root binds one arena. Its [browser view](rally/rally-track.ts) places that child as it switches between local practice and a hosted match. The [entry point](rally/rally-view.ts) provides the party, matchmaking and a local test server.

## `pnpm run example:server`

[Rally Bay](server/server.ts) builds `dist/server.html` for offline play against the computer. For live WebSockets, run `pnpm run serve:server` and open `http://127.0.0.1:3000` in one or two tabs. Drag on the court or use the arrow keys to move. Press Space to serve. The first player to five points wins. The [page](server/server-view.ts) draws the ball where it predicts it and counts a point once the match has confirmed it.

## `pnpm run example:rooms`

[Windward Cup](rooms/rooms.ts) builds `dist/rooms.html` for solo racing. Run `pnpm run serve:rooms` for live rooms at `http://127.0.0.1:3000`. Use **Quick match** in two tabs or open a **Private room** and follow its player and spectator links. Both skippers must be ready. Press Space or tap **Trim sail** when the needle enters the green zone. Try **Drop link** and **Reconnect** during a race.

## `pnpm run example:replication`

[Lantern Reef](replication/replication.ts) builds `dist/replication.html` for offline play. Run `pnpm run serve:replication` and open `http://127.0.0.1:3000` in two tabs for live play. Tap to steer or use WASD and the arrow keys. Find five specimens matching your private targets to score. Toggle **Interpolate** to see the ten updates per second, or **Spectate** to see the public view. Extra tabs join as spectators.

## `pnpm run example:testing`

[Echo Pass](testing/testing.ts) builds `dist/testing.html`. Hold Space or touch the course to climb through eight hoops. Release to dive. Change the connection to **Storm** to see the blue plane follow delayed, lossy updates. **Run checks** exercises 64 generated flights and a full autopilot run. Select **Lower speed limit** to try an intentionally false property and see the shortest failing sequence the runner found.

## `pnpm run example:profiling`

[Peg Drop](profiling/profiling-view.ts) builds `dist/profiling.html`. Tap the board to drop a marble or press Space for a burst of 20. In **Profile**, click a slow tick to inspect its systems, toggle **Collisions** and follow the score packets on **Network**. The scoreboard uses a local transport pair and works offline.

## `pnpm run example:multiplayer` and `pnpm run example:multiplayer:web`

The [multiplayer example](multiplayer/play-multiplayer.ts) delays one player's first packet, then compares the host and both clients after rollback. The [interactive version](rollback/rollback.ts) builds `dist/rollback.html`. Adjust the delay, drive with A, D and Space, then pause and step through a correction. Its three sessions run locally.

## `pnpm run example:ecs`

The [courier example](couriers/play-couriers.ts) dispatches two parcels, saves the world at tick 3 and delivers them at ticks 4 and 6 after restoring.

## `pnpm run example:collisions`

The [snowball example](snowballs/play-snowballs.ts) tosses three balls that reach the same wall on tick 4. The first two wear it down and the third flies on, because [one system](snowballs/snowballs.ts) visits the balls and the walls and sees each hit before the next. It also restores a checkpoint on tick 3, before the hits.

## `pnpm run example:physics`

The [physics example](landing/play-physics.ts) restores a falling ball halfway through a sensor crossing and detects the landing on tick 60.

## `pnpm run example:physics3d`

[Domino Run](dominoes/dominoes.ts) builds a self-contained `dist/dominoes.html`. The [Three.js board](dominoes/dominoes-three.ts) and [Effect UI controls](dominoes/dominoes-view.ts) share one game. Tap the board to tip the first of 57 tiles, switch cameras and watch the collision count. With the board focused, Space starts the chain and R resets it.

## `pnpm run example:assets`

The [asset example](assets/play-assets.ts) verifies and loads a course, finishes the sprint on tick 379 and prints the size of its checkpoint. All its sources are inline, so it works offline.

## `pnpm run example:audio`

The [audio example](audio/play-audio.ts) runs Wind Sprint on a silent mixer and reports what played, then shows that closing the tree releases every voice and lease. [Its simulation](audio/cues.ts) emits what happened and the local scene above it turns each confirmed message into a cue; [its views](audio/feedback-canvas.ts) draw the track on a canvas with the HUD in HTML over the same scene.
