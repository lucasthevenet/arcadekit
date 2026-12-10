/**
 * The canvas the page's runs draw on. The page's canvas gives it to every
 * run it plays; under Node there is none, and the games draw nothing.
 */
import { Context } from "effect";

export const Screen = Context.Reference<CanvasRenderingContext2D | undefined>(
  "party/Screen",
  { defaultValue: () => undefined }
);

/** The size of the canvas. */
export const WIDTH = 480;
export const HEIGHT = 240;
