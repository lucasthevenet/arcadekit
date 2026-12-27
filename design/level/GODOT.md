# How Godot 4.8 covers level, streaming and spatial jobs

This is a reference on Godot, not a design. It covers what Godot does, who holds the state, and what a game writes. [DESIGN.md](DESIGN.md) starts from it.

**Versions.** Engine source is tag `4.8-stable` (commit `6b1d9928`), [released 2026-12-10](https://github.com/godotengine/godot/blob/4.8-stable/CHANGELOG.md#L10). Docs are `docs.godotengine.org/en/stable`, which served 4.8 on 2026-12-27.

**Evidence.** A linked sentence is read from that line or page. "Measured" means I ran it on the official 4.8 Linux binary with `--headless`. "Inferred" means I read the code and drew the conclusion.

**Snippets.** Each one compiled and ran on that binary. The `extends` line is left out and named above the snippet.

## 1. TileMapLayer, TileSet and scene tiles

**Job.** A `TileMapLayer` paints a grid from a shared `TileSet`. [One node is one layer](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer). A `TileSetScenesCollectionSource` lets a cell stand for a whole scene instead of a picture.

**Who owns the state.**
- The layer owns a map from cell to three numbers: source id, atlas coordinates, alternative id.
- The `TileSet` resource owns tile definitions and custom data. [Every placed copy of a tile shares one custom data value](https://docs.godotengine.org/en/stable/tutorials/2d/using_tilesets.html).
- The layer creates, parents and frees the scene nodes. ["Scenes are instantiated as children of the TileMapLayer after it enters the tree, at the end of the frame"](https://docs.godotengine.org/en/stable/classes/class_tilesetscenescollectionsource.html#class-tilesetscenescollectionsource).

**What the caller writes** (`extends TileMapLayer`):

```gdscript
func tile_at(global_pos: Vector2) -> Dictionary:
	var cell := local_to_map(to_local(global_pos))
	var data := get_cell_tile_data(cell)  # null for empty cells and for scene tiles
	return {
		"source": get_cell_source_id(cell),  # -1 when empty
		"damage": data.get_custom_data("damage") if data else 0,
	}

func place_scene(cell: Vector2i, source: int, scene_id: int) -> void:
	set_cell(cell, source, Vector2i.ZERO, scene_id)  # the node appears later, deferred
```

For a scene tile, [the atlas coordinates must be (0, 0) and the alternative id is the scene id](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer-method-set-cell).

**Lifecycle of a scene tile.**
- Creation is batched and deferred. ["scene tiles from a TileSetScenesCollectionSource are initialized after their parent"](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer). Measured: zero children right after `add_child(layer)`, all of them a frame later.
- The layer calls [`instantiate()`](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1630), then [`add_child(scene)`](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1649). It sets no owner and asks for no readable name. Measured: the second coin is named `@Node2D@2` and has a null `owner`.
- The cell remembers its node only [by name](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1651), and there is no method from cell to node. Looked at the [TileMapLayer method list](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html), which only maps physics bodies back to cells.
- An update [always clears the old scene first](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1615), then makes a new one.
- [Leaving the tree frees every scene tile](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L2143). Disabling the layer or clearing its `TileSet` [does the same](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1570). Hiding the layer does not. Measured for removing and hiding.

**Limits and traps.**
- **Changes to scene tiles do not last.** Re-entering the tree or editing the `TileSet` [rebuilds every scene cell](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1582). Measured: a flag set on a coin was lost after `remove_child` and `add_child`, and again after an unrelated `TileSet` edit.
- **A collected coin comes back.** Measured: after `queue_free()` on a scene tile, `get_cell_source_id` still returned its source. After the layer re-entered the tree, the coin was there again.
- **Setting the same cell again does not respawn it.** `set_cell` [returns early when the ids match](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L2796). Measured.
- **`get_cell_tile_data` is null for scene tiles.** It returns null ["if the cell does not exist or is not a TileSetAtlasSource"](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer-method-get-cell-tile-data). Custom data layers cannot describe a scene tile.
- **Cost.** ["every scene is instantiated individually for every placed tile"](https://docs.godotengine.org/en/stable/tutorials/2d/using_tilesets.html).
- **Per-cell overrides are a virtual method.** `_tile_data_runtime_update` can change a cell's `TileData` without editing the `TileSet`. Its sub-resources are shared, so ["Modifying them might impact the whole TileSet"](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer-private-method-tile-data-runtime-update). It runs [only for cells that opt in](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer-private-method-use-tile-data-runtime-update), because it has a "significant performance penalty".
- **Grid size.** [Saved coordinates are 16-bit signed integers](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer), so -32768 to 32767. Tiles outside that range wrap when saved.
- In 4.8 the code moved into [a `tilemap` module](https://github.com/godotengine/godot/blob/4.8-stable/CHANGELOG.md#L293). The script API kept its names. `GridMap` is the 3D relative, and it [places meshes from a MeshLibrary](https://docs.godotengine.org/en/stable/tutorials/3d/using_gridmaps.html), not scenes.

## 2. PackedScene and threaded loading

**Job.** `PackedScene` is a saved node tree that can be turned into nodes. `ResourceLoader` loads it, on the calling thread or on a worker.

**Who owns the state.**
- The engine owns a cache of resources by path. ["The engine keeps a global cache of all loaded resources, referenced by paths"](https://docs.godotengine.org/en/stable/classes/class_resource.html#class-resource). An entry goes away when the last reference does.
- Nodes are not in that cache. [`instantiate()`](https://docs.godotengine.org/en/stable/classes/class_packedscene.html#class-packedscene-method-instantiate) makes a new tree each time, and its new parent owns it.
- An uncollected threaded request holds [an extra reference](https://github.com/godotengine/godot/blob/4.8-stable/core/io/resource_loader.cpp#L719). Measured: the scene stayed cached until `load_threaded_get`, and left once the result was dropped.

**What the caller writes** (`extends Node`):

```gdscript
const PATH := "res://chunk_0_0.tscn"

func _ready() -> void:
	ResourceLoader.load_threaded_request(PATH)

func _process(_delta: float) -> void:
	if ResourceLoader.load_threaded_get_status(PATH) == ResourceLoader.THREAD_LOAD_LOADED:
		var scene: PackedScene = ResourceLoader.load_threaded_get(PATH)
		add_child(scene.instantiate())  # both calls run on the main thread here
		set_process(false)
```

**Who may touch the tree.**
- Only the main thread may add to the active tree. ["Interacting with the active scene tree is not thread-safe"](https://docs.godotengine.org/en/stable/tutorials/performance/thread_safe_apis.html). The engine [refuses the call and prints an error](https://github.com/godotengine/godot/blob/4.8-stable/scene/main/node.cpp#L1712). Measured.
- Building a detached tree on a worker is allowed. ["creating scene chunks (nodes in tree arrangement) outside the active tree is fine"](https://docs.godotengine.org/en/stable/tutorials/performance/thread_safe_apis.html). The docs then add it with `world.add_child.call_deferred(enemy)`.
- A parent that is setting up children [also refuses, and asks for `call_deferred`](https://github.com/godotengine/godot/blob/4.8-stable/scene/main/node.cpp#L1721).

**Limits and traps.**
- **`get` can block.** ["the load will block at this point like load() would"](https://docs.godotengine.org/en/stable/tutorials/io/background_loading.html), unless the status was checked first.
- **A blocking `get` runs other code.** On the main thread the wait loop [flushes the deferred call queue](https://github.com/godotengine/godot/blob/4.8-stable/core/io/resource_loader.cpp#L975). Measured: a call queued with `call_deferred` ran inside `load_threaded_get`.
- **There is no cancel.** The [ResourceLoader method list](https://docs.godotengine.org/en/stable/classes/class_resourceloader.html) has request, status and get. A request that is never collected keeps its resource.
- **Each request is collected once.** Measured: a second `get` returned null, and the status went back to [`THREAD_LOAD_INVALID_RESOURCE`](https://github.com/godotengine/godot/blob/4.8-stable/core/io/resource_loader.cpp#L895). Two requests for one path [need two gets](https://github.com/godotengine/godot/blob/4.8-stable/core/io/resource_loader.cpp#L710).
- **Instantiating is not part of the threaded load.** It costs main thread time unless the caller moves it. Inferred from the [docs example](https://docs.godotengine.org/en/stable/tutorials/io/background_loading.html), which instantiates after `get`.
- **Sub-threads.** `use_sub_threads` ["may affect the main thread (and thus cause game slowdowns)"](https://docs.godotengine.org/en/stable/classes/class_resourceloader.html#class-resourceloader-method-load-threaded-request).
- **Shared by default.** `CACHE_MODE_REUSE` is [the default](https://docs.godotengine.org/en/stable/classes/class_resourceloader.html#enum-resourceloader-cachemode), so two loads return the same object. Measured. A sub-resource is shared between instances unless [`resource_local_to_scene`](https://docs.godotengine.org/en/stable/classes/class_resource.html#class-resource-property-resource-local-to-scene) is set.
- **`pack` saves only owned nodes.** It packs a node ["and all owned sub-nodes"](https://docs.godotengine.org/en/stable/classes/class_packedscene.html#class-packedscene-method-pack). Children made by script have no owner. Measured: packing a `TileMapLayer` with two live coins gave one node.
- **Three ways to put a scene away.** The docs compare [deleting, hiding and removing it from the tree](https://docs.godotengine.org/en/stable/tutorials/scripting/change_scenes_manually.html). Removing keeps memory and stops processing.

## 3. Streaming a world

**Job.** Keep only the part of a world near some focus in memory. **Godot has no node or server for it.**

**What I looked at.**
- Every class name in 4.8. `NavigationRegion2D/3D` are navmesh pieces. [`TextureStreaming`](https://docs.godotengine.org/en/stable/classes/class_texturestreaming.html) is new in 4.8 and ["loads and unloads texture mipmaps based on visibility"](https://docs.godotengine.org/en/stable/classes/class_projectsettings.html#class-projectsettings-property-rendering-textures-streaming-enabled). It does not stream nodes.
- The 4.8 [changelog](https://github.com/godotengine/godot/blob/4.8-stable/CHANGELOG.md#L1493) and every tutorial page, for "chunk", "stream" and "open world".
- [Large world coordinates](https://docs.godotengine.org/en/stable/tutorials/physics/large_world_coordinates.html). This is about float precision. It [requires recompiling the editor and export templates](https://docs.godotengine.org/en/stable/tutorials/physics/large_world_coordinates.html). The page says ["origin shifting is not detailed on this page"](https://docs.godotengine.org/en/stable/tutorials/physics/large_world_coordinates.html) because of the extra game logic, "especially in multiplayer games".

**Open proposals** (read through a search index, see the note at the end).
- [#11728, world partitioning](https://github.com/godotengine/godot-proposals/issues/11728): a scene-level `World` root with a partition shape resource (2D grid, 3D grid, hierarchical). Active in December 2026. Its author reports a working runtime prototype and says the editor side is "the big blocker".
- [#1197, level streaming and stitching](https://github.com/godotengine/godot-proposals/issues/1197), [#2889, a StreamingScene node](https://github.com/godotengine/godot-proposals/issues/2889) and [#7144, dynamic world partitioning](https://github.com/godotengine/godot-proposals/issues/7144) are open.

**Who owns the state.** The game. It holds a dictionary from chunk coordinate to node.

**What the caller writes** (`extends Node`; I composed this from documented calls, and `add_chunk` is the game's own load step):

```gdscript
var loaded: Dictionary[Vector2i, Node] = {}

func stream(center: Vector2, size := 512.0, radius := 1) -> void:
	var c := Vector2i((center / size).floor())
	for key: Vector2i in loaded.keys():
		if maxi(absi(key.x - c.x), absi(key.y - c.y)) > radius:
			loaded[key].queue_free()
			loaded.erase(key)
	for x in range(c.x - radius, c.x + radius + 1):
		for y in range(c.y - radius, c.y + radius + 1):
			if not loaded.has(Vector2i(x, y)):
				loaded[Vector2i(x, y)] = add_chunk(x, y)  # load, instantiate, add_child
```

**The same shape in the docs.** The navigation page keeps [`chunk_id_to_region_rid: Dictionary[Vector2i, RID]`](https://docs.godotengine.org/en/stable/tutorials/navigation/navigation_using_navigationpathqueryobjects.html) and scans the rings around a start chunk. It is written by hand there too, and marked "This is not a full working example".

**Community add-ons.** They do the same loop. [Chunk Loader](https://godotengine.org/asset-library/asset/5268) streams `TileMapLayer` data and scenes by radius. [Open World Database](https://godotengine.org/asset-library/asset/4166) adds optional multiplayer and warns "Load/unload functionality may cause unexpected node deletion".

**Limits and traps.**
- What changed in a chunk is lost when it is freed, unless the game saves it. Section 9 covers saving.
- Origin shifting, load order, budgets per frame and agreement between peers are all left to the game.

## 4. Area2D, groups and "nearest enemy"

**Job.** `Area2D` detects bodies and areas that overlap its shape. Groups tag nodes so a script can list them.

**Who owns the state.**
- The physics server computes overlaps. The area node keeps the list of who is inside.
- The `SceneTree` owns group membership. [`get_nodes_in_group`](https://docs.godotengine.org/en/stable/classes/class_scenetree.html#class-scenetree-method-get-nodes-in-group) returns nodes "in scene hierarchy order", so the order is defined.

**What the caller writes** (`extends Node`):

```gdscript
func nearest_enemy(from: Vector2) -> Node2D:
	var best: Node2D = null
	var best_d := INF
	for enemy: Node2D in get_tree().get_nodes_in_group("enemies"):
		var d := from.distance_squared_to(enemy.global_position)
		if d < best_d:
			best_d = d
			best = enemy
	return best
```

This loop is common practice. I found no nearest-enemy recipe in the official docs. Forum answers either [loop over a list and compare distances](https://forum.godotengine.org/t/problem-with-founding-the-closest-enemy/102705), or [loop over the bodies inside an Area2D](https://godotforums.org/d/33860-how-do-i-pick-the-closest-node-thats-overlapping-an-area2d).

**Limits and traps.**
- **Overlap lists lag.** ["this list is modified once during the physics step, not immediately after objects are moved. Consider using signals instead"](https://docs.godotengine.org/en/stable/classes/class_area2d.html#class-area2d-method-get-overlapping-bodies). Measured: an area added over five bodies listed 0 in the same tick and 5 after the next.
- **Monitoring.** `area_entered` needs [`monitoring` on this area](https://docs.godotengine.org/en/stable/classes/class_area2d.html#class-area2d-signal-area-entered), and the other area must be `monitorable`.
- **Server-made objects may be missed.** [Bodies made directly with PhysicsServer2D "might not interact as expected"](https://docs.godotengine.org/en/stable/classes/class_area2d.html#class-area2d).

**Does any engine part give scripts a spatial index?** Not for general use.

| Structure | Where | Scripts can use it? |
| --- | --- | --- |
| `DynamicBVH` | [core/math/dynamic_bvh.h](https://github.com/godotengine/godot/blob/4.8-stable/core/math/dynamic_bvh.h#L59) | No. [Core registers AStar](https://github.com/godotengine/godot/blob/4.8-stable/core/register_core_types.cpp#L286), but no BVH class. Measured: `ClassDB` has no name with BVH, Octree, QuadTree or SpatialHash. |
| `BVH_Manager` | [core/math/bvh.h](https://github.com/godotengine/godot/blob/4.8-stable/core/math/bvh.h#L63) | No, same check. |
| Render culling tree | [renderer_scene_cull.h](https://github.com/godotengine/godot/blob/4.8-stable/servers/rendering/renderer_scene_cull.h#L341) | Partly, through `RenderingServer.instances_cull_aabb`, `_ray` and `_convex`. 3D visual instances only. The docs warn it ["is primarily intended for editor usage. For in-game use cases, prefer physics collision"](https://docs.godotengine.org/en/stable/classes/class_renderingserver.html#class-renderingserver-method-instances-cull-aabb). |
| Physics broadphase | behind the direct space state | Yes, for collision objects only. See section 5. |
| `AStar2D` / `AStar3D` points | [a_star.cpp](https://github.com/godotengine/godot/blob/4.8-stable/core/math/a_star.cpp#L262) | Yes, but [it scans every point](https://github.com/godotengine/godot/blob/4.8-stable/core/math/a_star.cpp#L266). |

- `AStar2D.get_closest_point` is keyed by integer ids the caller picks. On a tie, ["the one with the smallest ID will be returned, ensuring a deterministic result"](https://docs.godotengine.org/en/stable/classes/class_astar2d.html#class-astar2d-method-get-closest-point). Measured with ids 7 and 3 at equal distance: it returned 3.
- Proposals: [#7811, an API for spatial queries such as BVH](https://github.com/godotengine/godot-proposals/issues/7811) is open. [#656, expose Octree to scripts](https://github.com/godotengine/godot-proposals/issues/656) was closed as not planned.

## 5. Direct space state queries

**Job.** Ask the physics world a question now: what does this ray hit, what is inside this shape, what is at this point.

**Who owns the state.** The physics server. [`PhysicsDirectSpaceState2D`](https://docs.godotengine.org/en/stable/classes/class_physicsdirectspacestate2d.html#class-physicsdirectspacestate2d) is a view on one space. The answer is plain data, not a subscription.

**What the caller writes** (`extends CharacterBody2D`):

```gdscript
@export var circle: CircleShape2D

func _physics_process(_delta: float) -> void:
	var space := get_world_2d().direct_space_state
	var to := global_position + Vector2(200, 0)
	var hit := space.intersect_ray(PhysicsRayQueryParameters2D.create(global_position, to, 1, [get_rid()]))
	if hit: print("ray ", hit.collider, hit.position)
	var query := PhysicsShapeQueryParameters2D.new()
	query.shape = circle
	query.transform = global_transform
	query.exclude = [get_rid()]
	for h in space.intersect_shape(query, 32): print("shape ", h.collider)
```

**The queries.**
- `intersect_ray` returns one hit: position, normal, collider, collider_id, rid and shape. [It keeps the smallest distance](https://github.com/godotengine/godot/blob/4.8-stable/modules/godot_physics_2d/godot_space_2d.cpp#L178), so it is the nearest hit.
- `intersect_shape` and `intersect_point` return a list. [`max_results`](https://docs.godotengine.org/en/stable/classes/class_physicsdirectspacestate2d.html#class-physicsdirectspacestate2d-method-intersect-shape) is 32 by default.
- `exclude` holds RIDs. ["The exceptions array can contain objects or RIDs"](https://docs.godotengine.org/en/stable/tutorials/physics/ray-casting.html). Measured: a node in the array works. The docs [prefer collision masks](https://docs.godotengine.org/en/stable/tutorials/physics/ray-casting.html) for long lists.
- 4.8 [added non-allocating variants](https://github.com/godotengine/godot/blob/4.8-stable/CHANGELOG.md#L1643) such as `intersect_shape_into`, which fill a result object the caller keeps.

**Limits and traps.**
- **When.** ["the only time accessing space is safe is during the Node._physics_process() callback"](https://docs.godotengine.org/en/stable/tutorials/physics/ray-casting.html). Outside it, a locked space gives ["Space state is inaccessible right now"](https://github.com/godotengine/godot/blob/4.8-stable/modules/godot_physics_2d/godot_physics_server_2d.cpp#L281).
- **List order is not promised.** The docs state no order. The 2D code [walks the broadphase result](https://github.com/godotengine/godot/blob/4.8-stable/modules/godot_physics_2d/godot_space_2d.cpp#L214) and [stops at the limit](https://github.com/godotengine/godot/blob/4.8-stable/modules/godot_physics_2d/godot_space_2d.cpp#L219). So `max_results = 1` means any one hit, not the nearest. Measured: with bodies at x = 50 to 200 and a query at 0, the order was 170, 140, 110, 80, 50, 200.
- **Extra hits vanish quietly.** Measured: a query over 46 bodies returned 32, with no warning.
- **Queries see the last step.** Measured: a body moved with `position` in this tick was still hit at its old place, and was gone after the next step.
- **Areas are off by default.** `collide_with_areas` [must be set](https://docs.godotengine.org/en/stable/classes/class_physicsrayqueryparameters2d.html#class-physicsrayqueryparameters2d-property-collide-with-areas).

## 6. VisibleOnScreenNotifier2D and VisibleOnScreenEnabler2D

**Job.** The notifier signals when a rectangle enters or leaves the screen. The enabler also turns a target node off while it is off screen. The docs suggest it to ["activate enemies only when the player approaches them"](https://docs.godotengine.org/en/stable/classes/class_visibleonscreenenabler2d.html#class-visibleonscreenenabler2d).

**Who owns the state.** The renderer decides visibility. The notifier [registers a callback with RenderingServer](https://github.com/godotengine/godot/blob/4.8-stable/scene/2d/visible_on_screen_notifier_2d.cpp#L86) and keeps one boolean. The enabler writes `process_mode` on its target, which is [its parent by default](https://docs.godotengine.org/en/stable/classes/class_visibleonscreenenabler2d.html#class-visibleonscreenenabler2d-property-enable-node-path).

**What the caller writes** (`extends Node2D`):

```gdscript
func _ready() -> void:
	var notifier := VisibleOnScreenNotifier2D.new()
	notifier.rect = Rect2(-8, -8, 16, 16)
	notifier.screen_exited.connect(queue_free)
	add_child(notifier)
```

**Limits and traps.**
- **It follows cameras, not players.** The 3D version means [inside a Camera3D's view](https://docs.godotengine.org/en/stable/classes/class_visibleonscreennotifier3d.html#class-visibleonscreennotifier3d). It uses [an "approximate heuristic"](https://docs.godotengine.org/en/stable/classes/class_visibleonscreennotifier3d.html#class-visibleonscreennotifier3d) and ignores occlusion unless occlusion culling is on.
- **It needs rendering.** The notifier ["uses the render culling code"](https://docs.godotengine.org/en/stable/classes/class_visibleonscreennotifier2d.html#class-visibleonscreennotifier2d). Measured: with `--headless`, `is_on_screen()` stayed false and the enabler's target never processed a frame. Under X11 with OpenGL the same scene fired `screen_entered`. A dedicated server is headless.
- **It is late by a frame.** [`is_on_screen()`](https://docs.godotengine.org/en/stable/classes/class_visibleonscreennotifier2d.html#class-visibleonscreennotifier2d-method-is-on-screen) is always false right after the node is made.
- **The enabler starts off.** It [disables the target when it enters the tree](https://github.com/godotengine/godot/blob/4.8-stable/scene/2d/visible_on_screen_notifier_2d.cpp#L226), until the renderer reports it visible.

## 7. Importers

**Job.** Turn a source file into a Godot resource, once, in the editor. The game loads the result.

**Who owns the state.**
- The artist's file stays the source. The options live in [an `<asset>.import` file](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/import_process.html) that is committed.
- The converted copy lives in [`res://.godot/imported/`](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/import_process.html), which is not committed. A changed MD5 triggers a new import.

**The pieces.**
- [`EditorImportPlugin`](https://docs.godotengine.org/en/stable/classes/class_editorimportplugin.html#class-editorimportplugin) makes any resource from any extension. The author writes `_import(source_file, save_path, options, ...)` and saves a resource.
- [`EditorSceneFormatImporter`](https://docs.godotengine.org/en/stable/classes/class_editorsceneformatimporter.html#class-editorsceneformatimporter) feeds the 3D scene importer. Both are editor only.
- [`GLTFDocument`](https://docs.godotengine.org/en/stable/classes/class_gltfdocument.html) also works at run time. The docs [show loading a glTF file in a running game](https://docs.godotengine.org/en/stable/tutorials/io/runtime_file_loading_and_saving.html).

**What the caller writes** (`extends Node`, run-time glTF):

```gdscript
func load_level(bytes: PackedByteArray) -> Node:
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	if doc.append_from_buffer(bytes, "", state) != OK:
		return null
	var level := doc.generate_scene(state)
	for node in level.find_children("*", "Node3D"):
		if node.has_meta("extras"):
			print(node.name, " ", node.get_meta("extras"))
	return level
```

**Marking objects in glTF.**
- **Name suffixes.** The editor importer reads endings such as [`-col`, `-colonly`, `-navmesh`, `-rigid` and `-noimp`](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/node_type_customization.html). Run-time loading does not. Measured: `Spawn-noimp` and `Door-col` came through as plain `Node3D`.
- **Extras.** A node's `extras` become [one metadata entry called `extras`](https://github.com/godotengine/godot/blob/4.8-stable/modules/gltf/gltf_document.cpp#L82). It is an untyped dictionary. Measured: `"count": 3` arrived as the float `3.0`.
- **Extensions.** A [`GLTFDocumentExtension`](https://docs.godotengine.org/en/stable/classes/class_gltfdocumentextension.html#class-gltfdocumentextension) can parse its own JSON and build its own nodes. The docs suggest it over suffixes for ["an import workflow that works at runtime, gives more predictable results"](https://docs.godotengine.org/en/stable/tutorials/assets_pipeline/importing_3d_scenes/node_type_customization.html).

**Tiled and LDtk.** Godot has no built-in importer for either. Looked at [the tilemap module](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/doc_classes/TileMapLayer.xml#L2), `editor/import` and the docs. Third-party plugins fill the gap.
- **YATI** reads [`.tmx` and `.tmj`](https://github.com/Kiamo2/YATI/blob/main/README.md#L3). Each Tiled tile layer becomes [a `TileMapLayer`](https://github.com/Kiamo2/YATI/blob/main/Reference.md#L134). A custom property [`godot_node_type`](https://github.com/Kiamo2/YATI/blob/main/Reference.md#L123) picks the node for an object, and `instance` with `res_path` [places a scene](https://github.com/Kiamo2/YATI/blob/main/Reference.md#L163). Unknown properties [become metadata](https://github.com/Kiamo2/YATI/blob/main/Reference.md#L196).
- **godot-ldtk-importer** imports [`.ldtk` files as scenes](https://github.com/heygleeson/godot-ldtk-importer/blob/main/README.md#L23) with [`TileMapLayer` nodes](https://github.com/heygleeson/godot-ldtk-importer/blob/main/addons/ldtk-importer/src/layer.gd#L99). Entities stay an array ["to be handled later (by Placeholders or a Post-Import script)"](https://github.com/heygleeson/godot-ldtk-importer/blob/main/README.md#L34).

## 8. Transforms, and things that are not nodes

**Job.** Place things in the world, move them between parents, and handle thousands of them without a node each.

**Who owns the state.**
- `Node2D` and `Node3D` own a local [`transform`](https://docs.godotengine.org/en/stable/classes/class_node2d.html#class-node2d-property-transform). `global_transform` is worked out from the parents. In 3D, reading it [outside the tree fails and returns identity](https://docs.godotengine.org/en/stable/classes/class_node3d.html#class-node3d-property-global-transform).
- The servers own everything else. ["the whole scene system is optional"](https://docs.godotengine.org/en/stable/tutorials/performance/using_servers.html), and is built on top of the servers.

**What the caller writes** (`extends MultiMeshInstance2D`):

```gdscript
func _ready() -> void:
	multimesh = MultiMesh.new()
	multimesh.mesh = QuadMesh.new()
	multimesh.instance_count = 10000
	for i in multimesh.instance_count:
		multimesh.set_instance_transform_2d(i, Transform2D(0.0, Vector2(i % 100, i / 100) * 8.0))

func pick_up(item: Node2D) -> void:
	item.reparent(self)  # keeps the global transform by default
```

**Moving between parents.**
- `reparent(new_parent, keep_global_transform = true)` [keeps the global transform](https://docs.godotengine.org/en/stable/classes/class_node.html#class-node-method-reparent). Inside it is [`remove_child`](https://github.com/godotengine/godot/blob/4.8-stable/scene/main/node.cpp#L2107) plus `add_child`. Measured: `_exit_tree` and `_enter_tree` both run, and `_ready` does not run again.
- `top_level` makes a node [ignore its parent's transform](https://docs.godotengine.org/en/stable/classes/class_node3d.html#class-node3d-property-top-level) without moving it in the tree. In 2D it [also changes draw order](https://docs.godotengine.org/en/stable/classes/class_canvasitem.html#class-canvasitem-property-top-level).

**How Godot names things that are not nodes: the RID.**
- A server object is an ["opaque handle", "allocated and freed manually"](https://docs.godotengine.org/en/stable/tutorials/performance/using_servers.html). You make a body or canvas item with `PhysicsServer2D.body_create()` or `RenderingServer.canvas_item_create()` and keep the RID.
- A node exposes its own RID, so physics queries take one key type for nodes and non-nodes. Query results also carry [`collider_id` and `rid`](https://docs.godotengine.org/en/stable/classes/class_physicsdirectspacestate2d.html#class-physicsdirectspacestate2d-method-intersect-ray).
- RIDs [are "only useful during the current session"](https://docs.godotengine.org/en/stable/classes/class_rid.html#class-rid). They mean nothing over a network or in a save file.
- RIDs do not count as references. [If the resource goes, the RID goes with it](https://docs.godotengine.org/en/stable/tutorials/performance/using_servers.html).
- Do not drive the RID of something that has a node. ["It is not advised"](https://docs.godotengine.org/en/stable/tutorials/performance/using_servers.html).

**Limits and traps.**
- **When to leave nodes.** The docs put the limit at ["tens of thousands of instances"](https://docs.godotengine.org/en/stable/tutorials/performance/using_servers.html) processed every frame. Elsewhere they say ["Nodes are cheap to produce, but even they have their limits"](https://docs.godotengine.org/en/stable/tutorials/best_practices/node_alternatives.html).
- **MultiMesh** draws up to millions, keyed by array index. It is drawn ["all-or-none"](https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html), and the docs suggest ["several MultiMeshes for different areas of the world"](https://docs.godotengine.org/en/stable/tutorials/performance/using_multimesh.html).
- MultiMesh instances have no script, signals or collision. Inferred from the [MultiMesh method list](https://docs.godotengine.org/en/stable/classes/class_multimesh.html).

## 9. Multiplayer, rollback and saving

**Job.** `MultiplayerSpawner` copies spawns and despawns to peers. `MultiplayerSynchronizer` copies chosen properties.

**Who owns the state.**
- The peer with authority over the spawner. [That is the server unless changed](https://docs.godotengine.org/en/stable/tutorials/networking/high_level_multiplayer.html). A receiver [rejects a spawn from anyone else](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L578).
- A `SceneReplicationConfig` lists the properties to send, by node path.

**What the caller writes** (`extends Node`, with `World` and `MultiplayerSpawner` children, on every peer):

```gdscript
func _ready() -> void:
	$MultiplayerSpawner.spawn_path = ^"../World"
	$MultiplayerSpawner.add_spawnable_scene("res://mob.tscn")
	if multiplayer.is_server():
		var mob: Node = load("res://mob.tscn").instantiate()
		$World.add_child(mob, true)  # the spawner sends it to current and later peers
```

**What replicates.**
- **On spawn.** The scene id, the node name, and the synchronizer properties marked for spawn. [They are applied before `_ready`](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L633). For anything else the author passes data through [`spawn_function`](https://docs.godotengine.org/en/stable/classes/class_multiplayerspawner.html#class-multiplayerspawner-property-spawn-function).
- **Late joiners.** When a peer connects, the spawner [goes through every node it has spawned](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L98). Measured over ENet: a client that joined later got the node with the current `hp` of 42 in `_ready`. A property left out of the config kept its scene default.
- **Visibility.** A synchronizer can [be shown per peer or through a filter](https://docs.godotengine.org/en/stable/classes/class_multiplayersynchronizer.html#class-multiplayersynchronizer). When a spawner made its root, [visibility also decides spawn and despawn](https://docs.godotengine.org/en/stable/classes/class_multiplayersynchronizer.html#class-multiplayersynchronizer-property-root-path). With several synchronizers, [one visible is enough](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L398).

**Limits and traps.**
- **A spawn happens on arrival.** The receiver [instantiates](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L618) and [adds the node](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L640) while handling the packet. The parsing code reads no tick or time. Inferred.
- **Names must match.** Use `add_child(node, true)`. Otherwise [the receiver can reject the name](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L596).
- **No object references.** Synchronized properties [cannot be Objects or Resources](https://docs.godotengine.org/en/stable/classes/class_multiplayersynchronizer.html#class-multiplayersynchronizer).
- **Agreeing that a level has loaded is hand written.** The docs' lobby sends [`load_game.rpc(path)`](https://docs.godotengine.org/en/stable/tutorials/networking/high_level_multiplayer.html), each peer calls [`player_loaded`](https://docs.godotengine.org/en/stable/tutorials/networking/high_level_multiplayer.html), and the server counts them before starting.

**Rollback, determinism and checkpoints.**
- **Determinism.** The physics introduction warns: ["Physics in Godot, regardless of physics engine, is not deterministic"](https://docs.godotengine.org/en/stable/tutorials/physics/physics_introduction.html).
- **Fixed ticks exist.** `_physics_process` runs at [a fixed rate, 60 by default](https://docs.godotengine.org/en/stable/classes/class_engine.html#class-engine-property-physics-ticks-per-second). When a frame is slow, at most [8 steps run per frame](https://docs.godotengine.org/en/stable/classes/class_engine.html#class-engine-property-max-physics-steps-per-frame) and the game slows down.
- **Scripts cannot step physics.** Measured: `PhysicsServer2D` has no step method. `_step` is [only a hook for people writing a physics server](https://github.com/godotengine/godot/blob/4.8-stable/servers/physics_2d/physics_server_2d_extension.cpp#L345). Two pull requests propose it, [#76462](https://github.com/godotengine/godot/pull/76462) and [#116230](https://github.com/godotengine/godot/pull/116230). Neither is in 4.8.
- **Rollback is an add-on.** The proposal for a [rollback API, #1328](https://github.com/godotengine/godot-proposals/issues/1328), is closed.
  - [netfox](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/guides/network-rollback.md#L6) rewinds and re-runs ticks. [State is a list of property paths](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/nodes/rollback-synchronizer.md#L19), and game code moves into [`_rollback_tick(delta, tick, is_fresh)`](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/nodes/rollback-synchronizer.md#L61). It says ["physics-based games ( RigidBodies ) don't work at the moment"](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/tutorials/rollback-caveats.md#L65), and that [physics queries go stale during rollback](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/tutorials/rollback-caveats.md#L76). An extra module offers optional physics support.
  - [godot-rollback-netcode](https://github.com/maximkulkin/godot-rollback-netcode/blob/main/README.md#L9) saves and loads state per tick and detects mismatches.
- **Saving is hand written.** The tutorial marks nodes with a [`Persist` group](https://docs.godotengine.org/en/stable/tutorials/io/saving_games.html) and gives each a `save()` that returns a dictionary. Loading [deletes them all first](https://docs.godotengine.org/en/stable/tutorials/io/saving_games.html), then instantiates each by file name.

## Where Godot has no equivalent

"None found" means I looked in the places named and did not find it. It does not prove that nothing exists.

| Job | Finding | Where I looked |
| --- | --- | --- |
| Decide which regions of a world should be loaded | None found. The game writes it. | 4.8 class names, every tutorial, the [changelog](https://github.com/godotengine/godot/blob/4.8-stable/CHANGELOG.md#L10), proposal [#11728](https://github.com/godotengine/godot-proposals/issues/11728) |
| Spatial index for things that are not physics objects | None for scripts. The engine has two BVHs of its own. | `ClassDB` at run time, [core class registration](https://github.com/godotengine/godot/blob/4.8-stable/core/register_core_types.cpp#L286), [dynamic_bvh.h](https://github.com/godotengine/godot/blob/4.8-stable/core/math/dynamic_bvh.h#L59) |
| Nearest match for a filter | None as one call. Rays give the nearest hit. `get_rest_info` [picks one contact](https://docs.godotengine.org/en/stable/classes/class_physicsdirectspacestate2d.html#class-physicsdirectspacestate2d-method-get-rest-info). `AStar2D` gives the nearest point, with no filter except disabled points. | [direct space state](https://docs.godotengine.org/en/stable/classes/class_physicsdirectspacestate2d.html), [AStar2D](https://docs.godotengine.org/en/stable/classes/class_astar2d.html), `SceneTree` groups |
| Remember changes to objects placed by a map | None found. Scene tiles are rebuilt from the cell id. | [tile_map_layer.cpp](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_map_layer.cpp#L1614), [saving games](https://docs.godotengine.org/en/stable/tutorials/io/saving_games.html) |
| Go from a cell to the node it made | None found. The name is private. | [TileMapLayer methods](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html) |
| Cancel a load that is no longer wanted | None found. | [ResourceLoader methods](https://docs.godotengine.org/en/stable/classes/class_resourceloader.html) |
| Announce a load for a later tick, or wait until all peers have it | None found. The docs' lobby counts replies by hand. | [spawn packet code](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L569), [high-level multiplayer](https://docs.godotengine.org/en/stable/tutorials/networking/high_level_multiplayer.html) |
| Rewind and re-run ticks | None built in. Add-ons do it. | [proposal #1328](https://github.com/godotengine/godot-proposals/issues/1328), [netfox](https://github.com/foxssake/netfox/blob/v1.49.12/README.md#L2) |
| Snapshot the live tree and restore it | None found. | [SceneTree](https://docs.godotengine.org/en/stable/classes/class_scenetree.html), [saving games](https://docs.godotengine.org/en/stable/tutorials/io/saving_games.html) |
| Check authored properties against a schema when a level loads | None found. | glTF import code, [EditorImportPlugin](https://docs.godotengine.org/en/stable/classes/class_editorimportplugin.html#class-editorimportplugin), tile custom data |
| Import Tiled or LDtk maps | None built in. Plugins do it. | `editor/import`, `modules/tilemap`, the docs |

## Where the needs differ

This table says only what Godot does.

| Need | What Godot does | Links |
| --- | --- | --- |
| Rollback | Nothing built in. Scene tiles, spawns and threaded loads change the tree when they finish, with no undo. netfox records chosen properties per tick and re-runs game code, not physics. | [state properties](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/nodes/rollback-synchronizer.md#L19), [physics caveat](https://github.com/foxssake/netfox/blob/v1.49.12/docs/netfox/tutorials/rollback-caveats.md#L61) |
| Deterministic fixed ticks | A fixed physics rate, 60 by default, with a cap on catch-up steps. Physics is documented as not deterministic. A threaded load finishes at no fixed tick. | [tick rate](https://docs.godotengine.org/en/stable/classes/class_engine.html#class-engine-property-physics-ticks-per-second), [determinism warning](https://docs.godotengine.org/en/stable/tutorials/physics/physics_introduction.html), [load status is polled](https://docs.godotengine.org/en/stable/classes/class_resourceloader.html#class-resourceloader-method-load-threaded-get-status) |
| An authority that announces a load for a future tick | The authority sends a spawn, and the peer builds it on arrival. The docs' lobby loads by RPC and waits for a count. Neither names a tick. | [spawn on arrival](https://github.com/godotengine/godot/blob/4.8-stable/modules/multiplayer/scene_replication_interface.cpp#L618), [lobby](https://docs.godotengine.org/en/stable/tutorials/networking/high_level_multiplayer.html) |
| Checkpoints, and saving what is loaded | The game writes `save()` per node. Loading deletes the marked nodes and makes them again. RIDs and auto-made names are not stable across sessions. A `TileMapLayer` saves its cells, not the state of its scene tiles. | [saving games](https://docs.godotengine.org/en/stable/tutorials/io/saving_games.html), [RID](https://docs.godotengine.org/en/stable/classes/class_rid.html#class-rid), [tile_map_data](https://docs.godotengine.org/en/stable/classes/class_tilemaplayer.html#class-tilemaplayer-property-tile-map-data) |
| Typed properties on authored objects | `@export` gives a script property a type and an inspector field. Custom data layers have a declared type, and glTF extras have none. Nothing reports a mismatch at load. Measured: a wrong-typed `int` export loaded as 0 with no message, an unknown key was dropped, and an `int` data layer kept a string. | [exports](https://docs.godotengine.org/en/stable/tutorials/scripting/gdscript/gdscript_exports.html), [custom data setter](https://github.com/godotengine/godot/blob/4.8-stable/modules/tilemap/tile_set.cpp#L6665), [extras](https://github.com/godotengine/godot/blob/4.8-stable/modules/gltf/gltf_document.cpp#L82) |

## What I could not check

- `github.com` pages are blocked from this container. Engine and add-on source links were checked through `raw.githubusercontent.com` at the same tag or branch.
- Proposals and pull requests were read through a search index, not on the live page. Their status may have changed.
- YATI, godot-ldtk-importer and godot-rollback-netcode are linked at `main`, so their line numbers can drift. I read those add-ons and did not run them.
- Query order was measured with the built-in 2D physics only. I did not measure Jolt or 3D.
