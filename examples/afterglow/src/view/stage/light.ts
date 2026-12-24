/**
 * One light for everything on the stage.
 *
 * The sky is a function in GLSL. The dome draws it, the road and the craft reflect it and the distance fades into it,
 * so all of them agree at any time of day without a single environment map. Every material shares the uniforms below
 * by reference, so `illuminate` sets them for the whole stage at once.
 */
import {
  BackSide, type BufferGeometry, CustomBlending, type IUniform, OneFactor, ShaderMaterial, type ShaderMaterialParameters,
  Sphere, Vector3, ZeroFactor
} from "three"
import { noise } from "./noise.ts"
import { type Palette, palettes } from "./palette.ts"

/** The highest a cloud reaches and the depth of the valleys between them, in metres. */
export const cloudTop = 4
export const cloudSwell = 74

const time = { value: 0 }
const grain = { value: noise() }
const colours: Record<string, IUniform> = Object.fromEntries(
  Object.entries(palettes.halcyon).map(([name, value]) => [name, { value }])
)

/** Light the stage for one frame. `seconds` drives everything that pulses or drifts. */
export function illuminate(palette: Palette, seconds: number) {
  time.value = seconds
  for (const [name, value] of Object.entries(palette)) colours[name]!.value = value
}

/** What both stages of every shader can call. */
const common = /* glsl */ `
  uniform sampler2D grain;
  uniform float time, aurora, stars, haze, rain;
  uniform vec3 sun, sunlight, sunGlow, zenith, middle, horizon, cloud, shade, under, port, starboard, lamp;

  float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  /** The direction that turns a thin strip along a path to the eye. */
  vec3 broadside(vec3 path, vec3 at) {
    return normalize(cross(path, cameraPosition - at) + 1e-6);
  }

  /** About one pixel at a place, in metres. Light drawn thinner than this would flicker. */
  float hairline(vec3 at) {
    return distance(cameraPosition, at) * .0009;
  }
`

/** What a fragment needs to know about the air it is seen through. */
const optics = /* glsl */ `
  /** A line of the given half width at 0, as wide as a pixel at least and fainter for it. */
  float stroke(float x, float width) {
    float pixel = fwidth(x) + 1e-5;
    float w = max(width, pixel * .5);
    return (1. - smoothstep(w - pixel * .5, w + pixel * .5, abs(x))) * width / w;
  }

  /** The air in a direction, without the sun's own disc. */
  vec3 skyAt(vec3 d) {
    float h = max(d.y, 0.);
    vec3 c = mix(horizon, middle, smoothstep(0., .24, h));
    c = mix(c, zenith, smoothstep(.1, .72, h));
    float near = max(dot(d, sun), 0.);
    // The far side of the sky is already in the shadow of the world.
    c *= mix(.42, 1., smoothstep(-.9, .5, dot(d, sun)));
    return c + sunGlow * (pow(near, 5.) * .32 + pow(near, 40.) * .75 + pow(near, 400.) * 2.);
  }

  /** The height of the clouds over a spot. detail is the mip to read, higher for a coarser look from afar. */
  float cloudsOver(vec2 p, float detail) {
    vec2 q = p + vec2(time * 5., time * 2.);
    float broad = textureLod(grain, q / 5200., detail).r;
    float round_ = textureLod(grain, q / 1700. + .37, detail).g;
    float small = textureLod(grain, q / 420. + broad * .3, detail).g;
    float bank = smoothstep(.25, .8, broad) * .5 + round_ * .42 + small * .13 - .04;
    return ${cloudTop.toFixed(1)} - ${cloudSwell.toFixed(1)} * (1. - clamp(bank, 0., 1.));
  }

  /** Fade a colour into the air over a distance, and into the clouds it stands in. */
  vec3 throughAir(vec3 c, vec3 eye, vec3 point) {
    vec3 ray = point - eye;
    float far = length(ray);
    vec3 d = ray / far;
    vec3 air = skyAt(normalize(vec3(d.x, max(d.y, .015), d.z)));
    if (point.y < ${(cloudTop + 40).toFixed(1)}) {
      float above = point.y - cloudsOver(point.xz, 0.);
      if (above < 0.) discard;
      vec3 mist = mix(shade, cloud, .4 + .35 * dot(d, sun)) + under * .25;
      c = mix(c, mist, exp(-above * .045));
    }
    return mix(c, air, 1. - exp(-far * haze));
  }
`

const surfaces = /* glsl */ `
  struct Surface {
    vec3 albedo;
    /** From 0 to 1: how much of a metal it is and how polished. */
    float metal, gloss;
    vec3 normal;
    /** Light of its own. */
    vec3 glow;
    /** The share of the open sky that reaches it. */
    float open;
  };

  vec3 lit(Surface s, vec3 eye, vec3 point) {
    vec3 v = normalize(point - eye);
    float facing = max(dot(-v, s.normal), 0.);
    vec3 base = mix(vec3(.045), s.albedo, s.metal);
    vec3 fresnel = base + (max(vec3(s.gloss), base) - base) * pow(max(1. - facing, 0.), 5.);
    vec3 above = mix(zenith, horizon, .35) * 1.2, below = mix(shade, cloud, .3) + under * .3;
    vec3 ambient = mix(below, above, .5 + .5 * s.normal.y) * s.open;
    float direct = max(dot(s.normal, sun), 0.) * s.open;
    vec3 bounced = mix(ambient, skyAt(reflect(v, s.normal)), .25 + .75 * s.gloss) * s.open;
    float tight = exp2(3. + 8. * s.gloss);
    float highlight = pow(max(dot(s.normal, normalize(sun - v)), 0.), tight) * (tight + 8.) / 40. * step(1e-4, direct);
    return s.albedo * (1. - s.metal) * (ambient + sunlight * direct * .5)
      + fresnel * (bounced + sunlight * highlight) + s.glow;
  }
`

export interface Look extends Omit<ShaderMaterialParameters, "vertexShader" | "fragmentShader" | "uniforms"> {
  readonly uniforms?: Record<string, IUniform>
  /** Attributes, varyings and helpers for both stages. An `attribute` line is left out of the fragment stage. */
  readonly shared?: string
  /** GLSL that may move `point` and turn `facing`, both in world space, and fill varyings. */
  readonly vertex?: string
}

const vertexStage = (shared: string, body: string) => /* glsl */ `
  ${common}
  varying vec3 vPoint, vNormal;
  ${shared}
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.);
    vec3 point = world.xyz;
    vec3 facing = normalize(mat3(modelMatrix) * normal);
    ${body}
    vPoint = point;
    vNormal = facing;
    gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.);
  }
`
/** Attributes exist in the vertex stage only. */
const withoutAttributes = (shared: string) => shared.replace(/^\s*attribute .*$/gm, "")

function shader({ uniforms: own, shared = "", vertex = "", ...rest }: Look, fragmentShader: string) {
  return new ShaderMaterial({
    ...rest, uniforms: { time, grain, ...colours, ...own }, vertexShader: vertexStage(shared, vertex), fragmentShader
  })
}

/**
 * Something solid. `surface` is GLSL that fills in `s`, a `Surface`, from `vPoint` and its own varyings.
 *
 * The alpha it writes is not opacity. It says how much of the camera's motion may smear the pixel, which is all of it
 * for the world and none of it for a craft the camera follows.
 */
export const solid = (look: Look & { readonly surface: string; readonly smear?: number }) => {
  const { surface, smear = 1, ...rest } = look
  return shader(rest, /* glsl */ `
    ${common}
    ${optics}
    ${surfaces}
    varying vec3 vPoint, vNormal;
    ${withoutAttributes(look.shared ?? "")}
    void main() {
      Surface s = Surface(vec3(.5), 0., .3, normalize(vNormal), vec3(0.), 1.);
      if (!gl_FrontFacing) s.normal = -s.normal;
      ${surface}
      gl_FragColor = vec4(throughAir(lit(s, cameraPosition, vPoint), cameraPosition, vPoint), ${smear.toFixed(1)});
    }
  `)
}

/** Something made of light, which adds to what is behind it. `light` is GLSL that sets `c`. */
export const luminous = (look: Look & { readonly light: string }) => {
  const { light, ...rest } = look
  return shader({
    ...rest, transparent: true, depthWrite: false,
    // Add the colour and leave the alpha of whatever is behind.
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor
  }, /* glsl */ `
    ${common}
    ${optics}
    varying vec3 vPoint, vNormal;
    ${withoutAttributes(look.shared ?? "")}
    void main() {
      vec3 c = vec3(0.);
      ${light}
      gl_FragColor = vec4(c * exp(-distance(cameraPosition, vPoint) * haze), 0.);
    }
  `)
}

/** The air itself, drawn behind everything. `light` is GLSL that sets `c` for the direction `d`. */
export const backdrop = (look: Look & { readonly light: string }) => {
  const { light, uniforms: own, shared = "", ...rest } = look
  return new ShaderMaterial({
    ...rest, uniforms: { time, grain, ...colours, ...own }, depthWrite: false, side: BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vRay;
      void main() {
        vRay = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix) * position, 1.)).xyww;
      }
    `,
    fragmentShader: /* glsl */ `
      ${common}
      ${optics}
      varying vec3 vRay;
      ${shared}
      void main() {
        vec3 d = normalize(vRay), c = vec3(0.);
        ${light}
        gl_FragColor = vec4(c, 1.);
      }
    `
  })
}

/** Draw a mesh wherever the camera looks, for geometry whose shader decides where it is. */
export function everywhere<G extends BufferGeometry>(geometry: G): G {
  geometry.boundingSphere = new Sphere(new Vector3(), Infinity)
  return geometry
}
