/**
 * What renders an app's scene each frame, and the layers that provide it from
 * a page's canvas.
 *
 *   import * as Renderer from "@arcadekit/three/Renderer"
 *
 *   Driver.run(app, { hz: 60 }).pipe(
 *     Effect.provide(Renderer.layerWebGL({ canvas }))
 *   )
 *
 * `@arcadekit/three/Three` gives the same exports. A renderer needs a canvas,
 * so it comes from outside the app, and a test provides one that draws
 * nothing.
 */
import * as Plugin from "arcadekit/Plugin";
import * as System from "arcadekit/System";
import { Context, Effect, Layer } from "effect";
import { WebGLRenderer } from "three";
import type {
  Camera,
  Scene as ThreeScene,
  WebGLRendererParameters,
} from "three";

import { fitted } from "./RendererFit.ts";
import { Scene } from "./Scene.ts";
import type { SceneShape } from "./Scene.ts";
import { heldIn } from "./SceneHoldings.ts";
import { sceneLayer } from "./SceneLayer.ts";

/**
 * The shape of `Three.Renderer`: a Three.js renderer, or a test's renderer that
 * draws nothing or records what it was asked to render.
 *
 * @category Services
 */
export interface RendererShape {
  /** Renders the scene as the camera sees it. `Three.Render` calls it once per frame. */
  readonly render: (scene: ThreeScene, camera: Camera) => void;
  /**
   * The size of the canvas it draws on, in CSS pixels. `Three.plugin` asks it
   * once per frame, in `"preFrame"`, before the frame's systems fit anything
   * to the canvas, and keeps it as `Three.Scene`'s `size`. A test's renderer gives one to stand for a canvas,
   * or none.
   */
  readonly size?: () => { readonly width: number; readonly height: number };
}

/**
 * What renders the scene. It needs a canvas, so it comes from outside the app,
 * such as `Three.layerWebGL({ canvas })` in a page. A game that installs
 * `Three.plugin` without providing one doesn't compile.
 *
 * **Details**
 *
 * A test provides a renderer that records what it was asked and draws
 * nothing, `Three.layer(Three.makeRecorder())`, and inspects the scene. Three.js
 * builds the scene under Node as it does in a page.
 *
 * @category Services
 */
export class Renderer extends Context.Service<Renderer, RendererShape>()(
  "@arcadekit/three/Renderer.Renderer"
) {}

/**
 * Returns a layer that provides a renderer made by hand, such as
 * `Three.makeRecorder()` in a test, as `Three.Renderer`.
 *
 *   App.make(game).pipe(Effect.provide(Three.layer(Three.makeRecorder())))
 *
 * **When to use**
 *
 * Use for a renderer that needs no canvas. For one of Three.js's own
 * renderers on a page, use `Three.layerWebGL` or `Three.layerRenderer`, which
 * fit it to its canvas and dispose of it.
 *
 * @category Layers
 */
export const layer = (renderer: RendererShape): Layer.Layer<Renderer> =>
  Layer.succeed(Renderer, renderer);

/**
 * A renderer that draws nothing and records what it was asked, from
 * `Three.makeRecorder()`.
 *
 * @category Testing
 */
export interface Recorder extends RendererShape {
  /** Every scene it was asked to render, with its camera, oldest first. */
  readonly rendered: { readonly scene: ThreeScene; readonly camera: Camera }[];
  /**
   * The size, in CSS pixels, of the canvas it stands for, which its `size`
   * gives. A test changes it to resize that canvas.
   */
  readonly canvas: { width: number; height: number };
}

/**
 * Makes a renderer that draws nothing and records each scene it is asked to
 * render, for a test or a tool. Three.js builds the scene under Node as it does
 * in a page, so a test finds what was drawn in it: an instanced mesh is named
 * after its system. It stands for a canvas of the size it is given, 0 by 0
 * unless it is, as `Three.Scene`'s `size` reads it.
 *
 *   const renderer = Three.makeRecorder()
 *   const app = yield* App.make(game).pipe(Effect.provide(Three.layer(renderer)))
 *   yield* app.frame()
 *   renderer.rendered[0]?.scene.getObjectByName("game/Rocks")
 *
 * @category Testing
 */
export const makeRecorder = (
  canvas: { width: number; height: number } = { width: 0, height: 0 }
): Recorder => {
  const rendered: { scene: ThreeScene; camera: Camera }[] = [];
  return {
    rendered,
    canvas,
    size: () => canvas,
    render(scene, camera) {
      rendered.push({ scene, camera });
    },
  };
};

/**
 * The parts of a Three.js renderer that `Three.layerRenderer` uses.
 * `WebGLRenderer` and `WebGPURenderer` both have them.
 *
 * @category Models
 */
export interface RendererLike {
  /** The canvas. The image is fitted to its size on the page. */
  readonly domElement: {
    readonly clientWidth?: number;
    readonly clientHeight?: number;
  };
  setPixelRatio(ratio: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: ThreeScene, camera: Camera): void;
  dispose(): void;
  /**
   * Gives the canvas's WebGL context back to the page. The layer calls it
   * after `dispose`, if the renderer has it. A page has only a few contexts,
   * and a run makes one. `WebGLRenderer` has it, and `WebGPURenderer` doesn't.
   */
  forceContextLoss?(): void;
}

/**
 * What draws each frame in place of the renderer's own `render`, such as
 * post-processing passes. The `draw` option of `Three.layerWebGL` and
 * `Three.layerRenderer` makes it from the renderer, once. The layer keeps the
 * renderer, its size, its pixel ratio and its context.
 *
 *   const pixelated = (renderer: WebGLRenderer): Three.Draw => {
 *     const composer = new EffectComposer(renderer)
 *     const pixels = new RenderPixelatedPass(4, new Scene(), new PerspectiveCamera())
 *     composer.addPass(pixels)
 *     composer.addPass(new OutputPass())
 *     return {
 *       render(scene, camera) {
 *         pixels.scene = scene
 *         pixels.camera = camera
 *         composer.render()
 *       },
 *       setSize(width, height, ratio) {
 *         composer.setPixelRatio(ratio)
 *         composer.setSize(width, height)
 *       },
 *       dispose: () => composer.dispose(),
 *     }
 *   }
 *
 *   Three.layerWebGL({ canvas, draw: pixelated })
 *
 * @category Models
 */
export interface Draw {
  /** Draws a frame. `Three.Render` calls it once a frame, in place of the renderer's `render`. */
  readonly render: (scene: ThreeScene, camera: Camera) => void;
  /**
   * Called each time the layer has resized the renderer to its canvas, before
   * the frame is drawn: the canvas's size in CSS pixels, and the pixel ratio.
   * It isn't called with `fit: false`.
   */
  readonly setSize?: (width: number, height: number, ratio: number) => void;
  /** Called when the layer's scope closes, before the renderer is disposed of. */
  readonly dispose?: () => void;
}

/**
 * Options for how a page's renderer follows its canvas.
 *
 * @category Options
 */
export interface FitOptions {
  /**
   * Whether the image follows the canvas's size on the page. When that size
   * changes, the renderer is resized without touching the canvas's style, and a
   * perspective camera gets the new aspect ratio. Defaults to true. The camera
   * of `Three.camera2d` fits itself to the canvas, and your game fits any other
   * kind of camera itself.
   */
  readonly fit?: boolean;
  /**
   * How many pixels are drawn per CSS pixel. Defaults to the page's
   * `devicePixelRatio`, capped at 2. It is set only while `fit` is on, so with
   * `fit: false` your game sets the renderer's pixel ratio itself.
   */
  readonly pixelRatio?: number;
}

/**
 * Returns a layer that provides `Three.Renderer` from a Three.js renderer you
 * create. When the scope the layer is provided to closes, the renderer is
 * disposed of, and its WebGL context given back with `forceContextLoss` if it
 * has one, so a page can start one run after another.
 *
 *   Three.layerRenderer(() => new WebGPURenderer({ canvas }))
 *
 * **When to use**
 *
 * Use for a renderer other than a `WebGLRenderer`, such as a `WebGPURenderer`.
 * For a `WebGLRenderer`, use `Three.layerWebGL`.
 *
 * **Details**
 *
 * `draw` makes what draws each frame in place of the renderer's `render`,
 * such as post-processing passes, from the renderer, once. `Three.Draw` shows
 * one. When the scope closes, the layer calls its `dispose`, then the
 * renderer's `dispose`, then the renderer's `forceContextLoss`.
 *
 * **Gotchas**
 *
 * - Provide it to the whole program, such as `Driver.run(...)`, and not to
 *   something shorter. The renderer is disposed of when that scope closes.
 *
 * @category Layers
 */
export const layerRenderer = <R extends RendererLike>(
  make: () => R,
  options: FitOptions & {
    /** Makes what draws each frame in place of the renderer's `render`, from the renderer. */
    readonly draw?: (renderer: R) => Draw;
  } = {}
): Layer.Layer<Renderer> =>
  Layer.effect(
    Renderer,
    Effect.map(
      Effect.acquireRelease(
        Effect.sync(() => {
          const renderer = make();
          return { renderer, draw: options.draw?.(renderer) };
        }),
        ({ draw, renderer }) =>
          Effect.sync(() => {
            draw?.dispose?.();
            renderer.dispose();
            renderer.forceContextLoss?.();
          })
      ),
      ({ draw, renderer }) => fitted(renderer, options, draw)
    )
  );

/**
 * Returns a layer that provides `Three.Renderer` as a `WebGLRenderer` on a
 * page's canvas. It takes the parameters Three.js's `WebGLRenderer` accepts,
 * and fits the image to the canvas unless `fit` is false.
 *
 *   Driver.run(app, { hz: 60 }).pipe(
 *     Effect.provide(Three.layerWebGL({ canvas, antialias: true }))
 *   )
 *
 * **Details**
 *
 * `draw` makes what draws each frame in place of the renderer's `render`,
 * such as post-processing passes, as `Three.layerRenderer`'s does.
 *
 * **Gotchas**
 *
 * - Provide it to the whole program, as above. The renderer is disposed of
 *   when that scope closes, and its WebGL context given back, as with
 *   `Three.layerRenderer`.
 *
 * @category Layers
 */
export const layerWebGL = (
  parameters: WebGLRendererParameters &
    FitOptions & {
      /** Makes what draws each frame in place of the renderer's `render`, from the renderer. */
      readonly draw?: (renderer: WebGLRenderer) => Draw;
    } = {}
): Layer.Layer<Renderer> =>
  layerRenderer(() => new WebGLRenderer(parameters), parameters);

/**
 * The system that renders the scene once per frame, through `Three.Renderer`.
 * `Three.plugin` installs it.
 *
 * **Details**
 *
 * It runs in `"postFrame"`, the stage after the frame's own. Every frame-stage
 * system therefore runs before it, wherever it is listed and with no ordering:
 * `Three.instances`, `Three.objects`, and a system of your own that moves the
 * camera.
 *
 * Just before rendering, it checks that the assets of each kind built from a
 * bundle are still loaded, and removes from the scene what was built from
 * released ones. Nothing is drawn with released assets, whichever runs first
 * of the system that releases a bundle and the system that draws with it.
 * Then it sets each instanced mesh's count to what its system drew in the
 * frame, and removes each object that no system placed in the frame.
 *
 * While `Three.Scene`'s `hold` is set, it renders nothing, and the canvas
 * keeps the last frame. It renders once more when the canvas's size has
 * changed since that frame, or when no frame was rendered yet.
 *
 * @category Systems
 */
export const Render = System.frame("arcadekit/three/Render", function* () {
  render(yield* Scene, yield* Renderer);
}).pipe(System.inStage("postFrame"));

/**
 * Finishes what the frame's systems drew, then renders the scene unless it
 * is held. Out of `Render`'s body, which a frame runs as a generator: one
 * that holds fewer values allocates less each time it runs.
 */
const render = (shown: SceneShape, renderer: RendererShape): void => {
  const held = heldIn(shown);
  for (const one of held.kept.values()) {
    one.settle?.();
    one.finish?.();
  }
  const { size } = shown;
  const { drawn } = held;
  if (
    shown.hold &&
    drawn.width === size.width &&
    drawn.height === size.height
  ) {
    return;
  }
  // The numbers, not the object: a renderer gives the same one each frame.
  drawn.width = size.width;
  drawn.height = size.height;
  renderer.render(shown.scene, shown.camera);
};

/**
 * Keeps the canvas's size of this frame, from `Three.Renderer`'s `size`, as
 * `Three.Scene`'s `size`, before the frame's own systems run.
 */
const Measure = System.frame("arcadekit/three/Measure", function* () {
  const renderer = yield* Renderer;
  if (renderer.size !== undefined) {
    (yield* Scene).size = renderer.size();
  }
}).pipe(System.inStage("preFrame"));

/**
 * Gives an app a scene, `Three.Scene`, measures its canvas at the start of
 * each frame, and renders it at the end with `Three.Render`. The plugin that
 * defines how the game looks lists it in its `plugins`, beside its systems
 * made with `Three.instances` and `Three.objects`.
 *
 * **Details**
 *
 * The app then needs a `Three.Renderer` from outside, such as
 * `Effect.provide(Three.layerWebGL({ canvas }))`.
 *
 * Each of those systems draws from the transform it names, `Transform3d` or
 * `Transform2d`, and an instance's colour from `Color`. This package defines
 * no components of its own.
 *
 * @category Plugins
 */
export const plugin = Plugin.make("arcadekit/three", {
  layer: sceneLayer,
  systems: [Measure, Render],
});
