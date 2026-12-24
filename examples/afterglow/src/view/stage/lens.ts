/**
 * What happens to the picture between the scene and the screen.
 *
 * The scene is drawn in high dynamic range. Then its motion is smeared, its brightest parts spill light over
 * their surroundings, the sun throws shafts past whatever stands before it, and only the last step but one squeezes the
 * result into the range of a display. Every pass names its inputs, and the graph works out the order.
 */
import { Matrix4, Vector3 } from "three"
import { RenderGraph } from "@arcadekit/three"
import type { Palette } from "./palette.ts"

export const world = RenderGraph.panel({ hdr: true })

type Picture = RenderGraph.Color<"panel">

/** What the passes read this frame. `focus` and `wind` set it. */
const settings = { burn: 0, motion: 1, winding: 0, sun: new Vector3(0, 1, 0) }

/** Set the lens, from 0 to 1. `burn` splits the colours towards the rim and `motion` is how much movement to smear. */
export function focus(palette: Palette, burn: number, motion: number) {
  settings.sun.copy(palette.sun)
  settings.burn = burn
  settings.motion = motion
}

/** Make the picture look like a tape being wound back, from 0 for not at all to 1. */
export function wind(amount: number) {
  settings.winding = amount
}

/** Remembers where the last frame was seen from. A cut to another place has no motion to show. */
function reprojection() {
  const here = new Matrix4(), last = new Matrix4(), eye = new Vector3(), lastEye = new Vector3()
  return (camera: RenderGraph.Frame<"panel">["camera"]) => {
    last.copy(here)
    lastEye.copy(eye)
    here.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    eye.setFromMatrixPosition(camera.matrixWorld)
    return eye.distanceTo(lastEye) > 40 ? here : last
  }
}
const seen = reprojection()

const smear = ({ color, depth }: RenderGraph.Panel) => RenderGraph.shader({
  hdr: true,
  uniforms: {
    picture: color, depthMap: depth,
    unproject: ({ camera }) => new Matrix4().multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse),
    before: ({ camera }) => seen(camera),
    motion: () => settings.motion
  },
  fragment: /* glsl */ `
    vec4 shade(vec2 uv) {
      vec4 here = texture2D(picture, uv);
      vec4 point = unproject * vec4(vec3(uv, texture2D(depthMap, uv).r) * 2. - 1., 1.);
      vec4 then = before * vec4(point.xyz / point.w, 1.);
      vec2 path = (uv - (then.xy / then.w * .5 + .5)) * .7 * motion * min(here.a, 1.);
      path *= min(1., .035 / max(length(path), 1e-5));
      vec4 sum = vec4(here.rgb, 1.);
      float jitter = fract(52.9829189 * fract(dot(uv * resolution, vec2(.06711056, .00583715)))) - .5;
      for (int i = 1; i <= 8; i++) {
        vec4 c = texture2D(picture, uv - path * (float(i) + jitter) / 8.);
        // Leave out the craft, or it would smear into the road beside it.
        sum += vec4(c.rgb, 1.) * step(.5, c.a);
      }
      return vec4(min(sum.rgb / sum.a, vec3(60.)), 1.);
    }
  `
})

/** Halve a picture, each pixel gathering a soft square of the one before. */
const shrink = (source: Picture, scale: number, bright: boolean) => RenderGraph.shader({
  scale, hdr: true, uniforms: { source },
  fragment: /* glsl */ `
    vec3 at(vec2 uv) {
      vec3 c = texture2D(source, uv).rgb;
      ${bright ? "float peak = max(c.r, max(c.g, c.b)); c *= smoothstep(.55, 1.6, peak);" : ""}
      return c;
    }
    vec4 shade(vec2 uv) {
      vec2 o = .75 / resolution;
      vec3 c = at(uv) * 4. + at(uv + o) + at(uv - o) + at(uv + vec2(o.x, -o.y)) + at(uv + vec2(-o.x, o.y));
      return vec4(c / 8., 1.);
    }
  `
})

/** Spread the smaller halo back over the next larger one. */
const spread = (small: Picture, here: Picture, scale: number) => RenderGraph.shader({
  scale, hdr: true, uniforms: { small, here },
  fragment: /* glsl */ `
    vec4 shade(vec2 uv) {
      vec2 o = 1.1 / resolution;
      vec3 c = vec3(0.);
      for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
        c += texture2D(small, uv + vec2(x, y) * o).rgb * float((2 - abs(x)) * (2 - abs(y)));
      }
      return vec4(texture2D(here, uv).rgb + c / 16. * .85, 1.);
    }
  `
})

const shafts = (light: Picture) => RenderGraph.shader({
  scale: 1 / 4, hdr: true,
  uniforms: {
    light,
    sunAt: ({ camera }) => {
      const at = new Vector3().setFromMatrixPosition(camera.matrixWorld).addScaledVector(settings.sun, 1000).project(camera)
      const ahead = new Vector3().copy(settings.sun).transformDirection(camera.matrixWorldInverse).z < 0
      return [at.x * 0.5 + 0.5, at.y * 0.5 + 0.5, ahead ? 1 : 0]
    }
  },
  fragment: /* glsl */ `
    vec4 shade(vec2 uv) {
      vec2 away = uv - sunAt.xy;
      vec2 stride = away / 24. * .9;
      float strength = 1.;
      vec3 c = vec3(0.);
      for (int i = 0; i < 24; i++) {
        c += texture2D(light, uv - stride * float(i)).rgb * strength;
        strength *= .93;
      }
      return vec4(c / 24. * sunAt.z * exp(-length(away) * 2.6), 1.);
    }
  `
})

const develop = (picture: Picture, halo: Picture, rays: Picture) => RenderGraph.shader({
  uniforms: { picture, halo, rays, burn: () => settings.burn, winding: () => settings.winding, motion: () => settings.motion },
  fragment: /* glsl */ `
    vec3 film(vec3 c) {
      return clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.);
    }
    vec4 shade(vec2 uv) {
      // A tape on its way back tears into bands that slide apart.
      float band = floor(uv.y * 46. + time * 30.);
      float torn = fract(sin(band * 91.7) * 4375.5) - .5;
      uv.x += winding * motion * torn * .035 * step(.25, abs(torn));

      vec2 middle = uv - .5;
      float rim = dot(middle, middle);
      vec2 split = middle * rim * (.012 + burn * .03) + vec2(winding * .006, 0.);
      vec3 c = vec3(
        texture2D(picture, uv + split).r, texture2D(picture, uv).g, texture2D(picture, uv - split).b
      );
      c += texture2D(halo, uv).rgb * (.16 + burn * .05) + texture2D(rays, uv).rgb * .8;
      c *= 1. - rim * (1.05 + burn * .4);
      c = film(c * .82);
      c = mix(c, vec3(dot(c, vec3(.3, .6, .1))) * vec3(.75, 1., 1.15), winding * .7);
      c *= 1. - winding * .18 * step(.5, fract(uv.y * resolution.y / 6.));
      // Add contrast and lean the shadows blue.
      c = mix(c, c * c * (3. - 2. * c), .22) + vec3(-.004, .0, .012) * (1. - c);
      return vec4(pow(max(c, 0.), vec3(1. / 2.2)), 1.);
    }
  `
})

/** Round off stair steps along edges, and lay a little grain over flat colour so it does not band. */
const finish = (graded: Picture) => RenderGraph.shader({
  uniforms: { graded },
  fragment: /* glsl */ `
    float luma(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
    vec4 shade(vec2 uv) {
      vec2 px = 1. / resolution;
      vec3 c = texture2D(graded, uv).rgb;
      float m = luma(c);
      float nw = luma(texture2D(graded, uv + vec2(-px.x, px.y)).rgb), ne = luma(texture2D(graded, uv + px).rgb);
      float sw = luma(texture2D(graded, uv - px).rgb), se = luma(texture2D(graded, uv + vec2(px.x, -px.y)).rgb);
      float low = min(m, min(min(nw, ne), min(sw, se))), high = max(m, max(max(nw, ne), max(sw, se)));
      vec2 along = vec2(sw + se - nw - ne, nw + sw - ne - se);
      float soft = max((nw + ne + sw + se) * .03125, .0078125);
      along = clamp(along / (min(abs(along.x), abs(along.y)) + soft), -8., 8.) * px;
      vec3 a = .5 * (texture2D(graded, uv - along / 6.).rgb + texture2D(graded, uv + along / 6.).rgb);
      vec3 b = a * .5 + .25 * (texture2D(graded, uv - along * .5).rgb + texture2D(graded, uv + along * .5).rgb);
      float l = luma(b);
      c = l < low || l > high ? a : b;
      float grain = fract(sin(dot(uv * resolution + fract(time) * 97., vec2(12.9898, 78.233))) * 43758.5453) - .5;
      // The graph encodes its last picture for the display, so hand it linear light.
      return vec4(pow(max(c + grain * .022, 0.), vec3(2.2)), 1.);
    }
  `
})

const scales = [1 / 2, 1 / 4, 1 / 8, 1 / 16, 1 / 32, 1 / 64] as const

const picture = world.pipe(smear)
const halos: Picture[] = []
for (const scale of scales) halos.push(shrink(halos.at(-1) ?? picture, scale, halos.length === 0))
const halo = scales.slice(0, -1).reduceRight((small, scale, i) => spread(small, halos[i]!, scale), halos.at(-1)!)

export const lens = finish(develop(picture, halo, shafts(halos[1]!)))

