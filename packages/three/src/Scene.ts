/**
 * The scene an app draws into, and the camera it is seen through.
 * `Three.plugin` provides `Scene` to an app.
 *
 *   import * as Scene from "@arcadekit/three/Scene"
 *
 *   const Lights = Layer.effectDiscard(
 *     Effect.map(Scene.Scene, ({ scene }) => {
 *       scene.add(new AmbientLight("#ffffff", 1))
 *     })
 *   )
 *
 * `@arcadekit/three/Three` gives the same exports. The scene belongs to
 * rendering, not to the game: a tick cannot require it, and none of it is
 * saved.
 */
import { Context } from "effect";
import type { Camera, Object3D, Scene as ThreeScene } from "three";

import { disposeTrees } from "./SceneHoldings.ts";

/**
 * The scene and its camera, as a system gets them from `yield* Three.Scene`.
 *
 * @category Services
 */
export interface SceneShape {
  /** The scene everything is drawn into. Add lights and anything else to it. */
  readonly scene: ThreeScene;
  /**
   * The camera the scene is rendered through. It starts as a perspective camera
   * at (0, 0, 10), looking at the origin. Move it, or assign another camera,
   * such as an `OrthographicCamera`, or let `Three.camera2d` set one.
   */
  camera: Camera;
  /**
   * The size of the canvas, in CSS pixels, in the frame the scene was last
   * drawn: what `Three.toPlane` reads a pointer's position against, and
   * `Three.camera2d` fits its view to. `Three.plugin` sets it at the start of
   * each frame from `Three.Renderer`'s `size`. It is 0 by 0 until then, and
   * stays as a test sets it when its renderer has no `size`.
   */
  size: { readonly width: number; readonly height: number };
  /**
   * Whether the canvas keeps the last frame drawn, as it does while a lesson
   * is open over the game. A frame system sets it from the game's state.
   * While it is set, `Three.Render` renders nothing, unless the canvas's size
   * changed since the last frame. The frame's systems still run. Defaults to
   * false.
   *
   *   const Hold = System.frame("game/Hold", function* () {
   *     (yield* Three.Scene).hold = (yield* Singleton.Read(Lesson)).open
   *   })
   */
  hold: boolean;
}

/**
 * An app's scene and camera, which `Three.plugin` provides. A plugin that
 * depends on `Three.plugin` sets up the scene in its `layer`, and a frame-stage
 * system moves the camera.
 *
 *   const Lights = Layer.effectDiscard(
 *     Effect.map(Three.Scene, ({ scene, camera }) => {
 *       scene.add(new AmbientLight("#ffffff", 1))
 *       camera.position.set(0, 20, 40)
 *       camera.lookAt(0, 0, 0)
 *     })
 *   )
 *
 * **Details**
 *
 * It belongs to rendering, not to the game. A tick cannot require it, and none
 * of it is saved.
 *
 * @category Services
 */
export class Scene extends Context.Service<Scene, SceneShape>()(
  "@arcadekit/three/Scene.Scene"
) {}

/**
 * Removes an object from its parent, and disposes of every geometry and
 * material that it and everything under it are drawn with, and every texture
 * those materials hold. Each is disposed of once, however many parts share it.
 * Use it for what your game added to the scene itself.
 *
 *   const sky = new Mesh(dome, new MeshBasicMaterial({ map: stars }))
 *   scene.add(sky)
 *
 *   // When the level ends: sky, dome, its material and stars are gone.
 *   Three.dispose(sky)
 *
 * **Gotchas**
 *
 * - It disposes of what the parts share with other objects too, and of a
 *   texture a bundle loaded. Three.js uploads a disposed one again when
 *   something still draws with it.
 * - What the systems of this package make, they dispose of themselves.
 *
 * @category Utilities
 */
export const dispose = (object: Object3D): void => {
  object.removeFromParent();
  disposeTrees([object]);
};
