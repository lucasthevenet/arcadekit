/**
 * The sky and the sea of clouds under it, both drawn by one dome at the back of the scene.
 *
 * The clouds are a height field. A ray that points down walks towards it in growing strides until it dips below, which
 * gives them real parallax and round silhouettes for the price of a few texture reads. Whatever stands in the clouds
 * fades into them by itself, since every solid thing passes through `throughAir`.
 */
import { SphereGeometry, Vector3 } from "three"
import type { Three } from "@arcadekit/three"
import { backdrop, cloudSwell, cloudTop, everywhere } from "./light.ts"

const planet = new Vector3(-0.72, 0.3, -0.62).normalize()

const material = backdrop({
  uniforms: { planet: { value: planet } },
  shared: /* glsl */ `
    uniform vec3 planet;

    vec3 clouds(vec3 eye, vec3 d, vec3 air) {
      float t = max((eye.y - ${cloudTop.toFixed(1)}) / -d.y, 0.), last = t, above = 0.;
      for (int i = 0; i < 30; i++) {
        vec3 p = eye + d * t;
        above = p.y - cloudsOver(p.xz, clamp(log2(t / 900.), 0., 5.));
        if (above < 0. || t > 26000.) break;
        last = t;
        t += max(above * .62 / max(-d.y, .16), 5. + t * .012);
      }
      // The last stride went under. Halve it until it ends on the surface.
      for (int i = 0; i < 4 && above < 0.; i++) {
        float middle = (last + t) * .5;
        vec3 p = eye + d * middle;
        if (p.y < cloudsOver(p.xz, 0.)) t = middle; else last = middle;
      }
      vec2 p = eye.xz + d.xz * t;
      float detail = clamp(log2(t / 900.), 0., 5.), stride = 26. + t * .012;
      vec2 ahead = normalize(sun.xz) * stride, aside = vec2(-ahead.y, ahead.x);
      float here = cloudsOver(p, detail);
      float slope = here - cloudsOver(p + ahead, detail), lean = here - cloudsOver(p + aside, detail);
      vec2 tilt = (ahead * slope + aside * lean) / (stride * stride);
      vec3 n = normalize(vec3(tilt.x, .8, tilt.y));
      float height = 1. - (${cloudTop.toFixed(1)} - here) / ${cloudSwell.toFixed(1)};
      float bright = clamp(dot(n, normalize(sun + vec3(0., .25, 0.))) * .75 + .3, 0., 1.);
      // A head that stands behind a taller one lies in its shadow, and so do the valleys.
      bright *= .2 + .8 * smoothstep(-25., 9., here - cloudsOver(p + ahead * 5., detail));
      bright *= .35 + .65 * smoothstep(.1, .75, height);
      vec3 c = mix(shade, cloud, bright);
      c += sunlight * .22 * bright * pow(max(dot(d, sun), 0.), 6.) * smoothstep(.35, .9, height);
      float city = textureLod(grain, p / 3000. + .2, 1.).r;
      c += under * pow(1. - height, 3.) * smoothstep(.45, .75, city);
      return mix(c, air, 1. - exp(-t * haze * .8));
    }

    /** A banded giant with a ring, lit by the same sun. */
    vec4 giant(vec3 d) {
      const float radius = .235;
      vec3 axis = normalize(vec3(.32, 1., .28));
      float along = dot(planet, d), off = 1. - along * along;
      vec4 c = vec4(0.);
      if (along > 0. && off < radius * radius) {
        vec3 n = (d * (along - sqrt(radius * radius - off)) - planet) / radius;
        float band = dot(n, axis);
        float swirl = texture2D(grain, vec2(band * 1.3, atan(n.x, n.z) * .12)).r;
        vec3 body = mix(vec3(.62, .43, .5), vec3(.95, .72, .58), .5 + .5 * sin(band * 24. + swirl * 5.));
        float day = smoothstep(-.12, .55, dot(n, sun));
        c = vec4(body * sunlight * .3 * day, smoothstep(0., .012, radius - sqrt(off)));
      }
      float t = dot(planet, axis) / dot(d, axis);
      vec3 q = d * t - planet;
      float r = length(q) / radius;
      if (t > 0. && r > 1.35 && r < 2.35 && (t < along || c.a == 0.)) {
        float stripes = texture2D(grain, vec2(r * .8, .5)).b * smoothstep(1.35, 1.5, r) * smoothstep(2.35, 2.1, r);
        stripes *= 1. - .85 * exp(-pow((r - 1.95) * 26., 2.));
        float hidden = smoothstep(.9, 1.08, length(cross(q / radius, sun)) + step(0., dot(q, sun)) * 9.);
        c = mix(c, vec4(vec3(.95, .8, .72) * sunlight * .26 * hidden, 1.), stripes * .75);
      }
      return c;
    }

    vec3 stardust(vec3 d) {
      vec2 p = d.xz / (1.2 + d.y) * 210.;
      float seed = hash(floor(p));
      float twinkle = .75 + .25 * sin(time * 3. + seed * 90.);
      float dot_ = smoothstep(.16, .0, length(fract(p) - .5 - (vec2(hash(floor(p) + 3.), seed * 7. - floor(seed * 7.)) - .5) * .6));
      return mix(vec3(1., .8, .7), vec3(.7, .85, 1.), fract(seed * 31.)) * dot_ * step(.965, seed) * twinkle * 1.4;
    }

    vec3 curtains(vec3 d) {
      vec2 p = d.xz / (d.y + .12);
      vec3 c = vec3(0.);
      for (int i = 0; i < 12; i++) {
        float h = float(i) / 12.;
        vec2 q = p * (1. + h * .55);
        float fold = texture2D(grain, q * .045 + vec2(time * .0016, -time * .001)).r;
        float edge = 1. - smoothstep(0., .05, abs(fold - .52 - .04 * sin(q.x * .6)));
        float streak = .55 + .45 * texture2D(grain, vec2(q.x * .35 + q.y * .1, .1)).b;
        c += edge * streak * mix(vec3(.12, 1., .55), vec3(.55, .15, .95), h) * (1. - h) * .2;
      }
      return c * smoothstep(.06, .3, d.y);
    }
  `,
  light: /* glsl */ `
    vec3 air = skyAt(d);
    c = air;
    if (d.y > 0.) {
      float clear = smoothstep(.02, .5, d.y);
      c += stardust(d) * stars * clear;
      if (aurora > 0.) c += curtains(d) * aurora;
      vec4 world = giant(d);
      c = mix(c, world.rgb + air * .55, world.a * mix(.35, .95, clear));
      // Thin ice clouds, stretched by the wind and lit from below at dusk.
      vec2 high = d.xz / (d.y + .08);
      float wisps = texture2D(grain, high * vec2(.045, .16) + time * .0004).r * texture2D(grain, high * vec2(.13, .5)).b;
      c += (sunGlow * .5 + cloud * .22) * smoothstep(.2, .55, wisps) * smoothstep(0., .1, d.y) * smoothstep(.75, .2, d.y);
    }
    float disc = smoothstep(.99955, .9997, dot(d, sun));
    c += sunlight * disc * 7. * smoothstep(-.005, .02, d.y);
    if (d.y < -.0008) c = clouds(cameraPosition, d, skyAt(normalize(vec3(d.x, .015, d.z))));
  `
})

const dome = everywhere(new SphereGeometry(1, 24, 16))

/** Drawn after everything solid, so the clouds only cost where nothing hides them. */
export const sky = (h: Three.Draw): Three.Node => h.mesh("sky", dome, material, { renderOrder: 10 })
