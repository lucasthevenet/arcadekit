#include "math.wgsl"
#include "scene.wgsl"
// What happens to the light between the lake and the film: air that a blow has bent, movement while the shutter is open,
// focus, shafts and flashes. For the heaviest blows the film is a woodblock for a moment; alpha says how much of it.
struct Lens {
  optics: vec4f, // share of a frame the shutter is open, 1 when something is out of focus, bars, distance behind which the stage begins
  shafts: vec4f, // rgb
  flash: vec4f,  // rgb, veil
  print: vec4f,  // uv of the blow, 1 for ink and 2 for blood, amount
  shocks: array<vec4f, 4>, // uv, radius and push in picture heights
}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var<uniform> lens: Lens;
@group(0) @binding(2) var picture: texture_2d<f32>;
@group(0) @binding(3) var traced: texture_2d<f32>;
@group(0) @binding(4) var motion: texture_2d<f32>;
@group(0) @binding(5) var fastest: texture_2d<f32>;
@group(0) @binding(6) var blurred: texture_2d<f32>;
@group(0) @binding(7) var beams: texture_2d<f32>;
@group(0) @binding(8) var linear: sampler;

const PAPER = vec3f(0.93, 0.895, 0.82);
const VERMILION = vec3f(0.80, 0.075, 0.035);
const SUMI = vec3f(0.022, 0.018, 0.022);

fn sizeOf() -> vec2f { return vec2f(textureDimensions(picture)); }
fn depthAt(uv: vec2f) -> f32 { return textureSampleLevel(traced, linear, uv, 0.0).a; }
fn seenAt(uv: vec2f) -> vec3f {
  let c = textureSampleLevel(picture, linear, uv, 0.0).rgb;
  if (lens.optics.y < 0.5) { return c; }
  let soft = textureSampleLevel(blurred, linear, uv, 0.0);
  return mix(c, soft.rgb, soft.a);
}

/** Reconstruction after McGuire: a sample counts when it moves over this point, or when this point moves and uncovers it. */
fn smeared(uv: vec2f, pixel: vec2f) -> vec3f {
  let here = seenAt(uv); let size = sizeOf();
  let v = textureSampleLevel(fastest, linear, uv, 0.0).xy * lens.optics.x; let long = length(v * size);
  if (long < 1.2) { return here; }
  let way = v * min(1.0, 0.06 * size.y / long);
  let depth = depthAt(uv); let own = length(textureSampleLevel(motion, linear, uv, 0.0).xy * lens.optics.x * size);
  let shake = interleaved(pixel, scene.clock.z) - 0.5;
  var sum = here; var weight = 1.0;
  for (var i = 0; i < 9; i++) {
    let along = (f32(i) + 0.5 + shake) / 9.0 - 0.5; let at = uv + way * along; let far = abs(along) * long;
    let away = depthAt(at); let theirs = length(textureSampleLevel(motion, linear, at, 0.0).xy * lens.optics.x * size);
    let before = sat(1.0 - (away - depth) / 0.12); let behind = sat(1.0 - (depth - away) / 0.12);
    let w = before * sat(1.0 - far / max(theirs, 0.5)) + behind * sat(1.0 - far / max(own, 0.5)) +
      (1.0 - smoothstep(0.95 * theirs, 1.05 * theirs + 0.1, far)) * (1.0 - smoothstep(0.95 * own, 1.05 * own + 0.1, far)) * 2.0;
    sum += seenAt(at) * w; weight += w;
  }
  return sum / weight;
}

fn heightAt(uv: vec2f, away: f32) -> f32 {
  let cam = scene.camera; let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let rd = normalize(cam.forward.xyz + (cam.right.xyz * ndc.x * cam.right.w + cam.up.xyz * ndc.y) * cam.eye.w);
  return cam.eye.y + rd.y * away;
}

/** Three inks and no light. The fighters are cut out, and everything else runs to the point where the blow landed. */
fn printed(uv: vec2f, c: vec3f, away: f32, height: f32) -> vec3f {
  let aspect = vec2f(scene.camera.right.w, 1.0); let d = (uv - lens.print.xy) * aspect;
  let r = length(d); let a = atan2(d.y, d.x) / TAU; let size = sizeOf(); let e = 1.6 / size;
  let body = (1.0 - smoothstep(lens.optics.w - 0.05, lens.optics.w + 0.05, away)) * smoothstep(0.02, 0.05, height);
  let gap = abs(depthAt(uv + vec2f(e.x, 0.0)) - depthAt(uv - vec2f(e.x, 0.0))) + abs(depthAt(uv + vec2f(0.0, e.y)) - depthAt(uv - vec2f(0.0, e.y)));
  let edge = smoothstep(0.10, 0.35, gap) * step(away, lens.optics.w + 6.0);
  let light = dot(c, vec3f(0.2126, 0.7152, 0.0722)); let tone = light / (1.0 + light);
  let fibre = noise2(uv * size * vec2f(0.05, 0.5)) * 0.5 + noise2(uv * size * 0.33) * 0.5;
  // Lines of a dry brush. They are thin near the blow and close up towards the edge of the sheet.
  let rays = noise2(vec2f(a * 88.0, 3.0 + r * 1.3)) * 0.62 + noise2(vec2f(a * 260.0, r * 3.0)) * 0.38 + (fibre - 0.5) * 0.12;
  let wet = smoothstep(0.0, 0.05, rays - 0.80 + smoothstep(0.10, 1.05, r) * 0.52);
  let spatter = smoothstep(0.80, 0.84, noise2(vec2f(a * 34.0, r * 26.0)) + 0.10 * fibre) * (1.0 - smoothstep(0.2, 0.62, r));
  let red = smoothstep(0.02, 0.10, c.r - c.g * 1.9) * step(0.12, tone);
  let hot = smoothstep(4.5, 7.0, light);
  if (lens.print.z < 1.5) {
    var o = mix(PAPER * (0.965 + 0.05 * fibre), SUMI, max(wet, spatter));
    let inside = mix(mix(SUMI, PAPER, smoothstep(0.50, 0.56, tone + (fibre - 0.5) * 0.10)), VERMILION, red);
    o = mix(o, inside, body); o = mix(o, SUMI, edge * (1.0 - body * 0.4));
    return mix(o, VERMILION, hot * (1.0 - body * 0.9));
  }
  let sun = 1.0 - smoothstep(-0.012, 0.012, r - 0.36 - 0.16 * (rays - 0.5) - 0.02 * noise2(vec2f(a * 40.0, 1.0)));
  var o = mix(SUMI, VERMILION, max(sun, smoothstep(0.62, 0.66, rays + 0.10 - r * 0.22)));
  let inside = mix(SUMI, PAPER, smoothstep(0.26, 0.31, tone + (fibre - 0.5) * 0.08));
  o = mix(o, inside, body); o = mix(o, PAPER, max(edge * (1.0 - body), hot * (1.0 - body * 0.9)));
  return o * (0.97 + 0.05 * fibre);
}

@fragment
fn fs_main(@builtin(position) pixel: vec4f, @location(0) at: vec2f) -> @location(0) vec4f {
  let aspect = vec2f(scene.camera.right.w, 1.0);
  var bent = vec2f(0.0); var crest = 0.0;
  for (var i = 0; i < 4; i++) {
    let shock = lens.shocks[i];
    if (shock.w <= 0.0) { continue; }
    let d = (at - shock.xy) * aspect; let r = length(d); let wide = 0.018 + shock.z * 0.16;
    let k = (r - shock.z) / wide; let ring = exp(-k * k);
    bent -= d / max(r, 1e-4) / aspect * shock.w * ring * (1.0 - 0.7 * k); crest += ring * shock.w;
  }
  let uv = at + bent;
  var c = smeared(uv, pixel.xy);
  if (crest > 0.0005) {
    // Air that is pressed together parts the colours, and its crest catches the light.
    c = vec3f(seenAt(at + bent * 0.72).r, c.g, seenAt(at + bent * 1.3).b) * (1.0 + crest * 7.0);
  }
  let away = depthAt(uv); let height = heightAt(uv, away);
  let beyond = max(smoothstep(lens.optics.w, lens.optics.w + 2.0, away), 0.86 * (1.0 - smoothstep(0.01, 0.05, height)));
  let hollow = 0.16 + 0.30 * exp(-6.0 * dot((uv - 0.5) * aspect, (uv - 0.5) * aspect));
  let grey = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = mix(c, mix(vec3f(grey), c, 0.45) * hollow, lens.flash.w * beyond);
  c += textureSampleLevel(beams, linear, uv, 0.0).rgb * lens.shafts.rgb * (1.0 - lens.flash.w * 0.8);
  c = c * (1.0 + lens.flash.rgb * 1.4) + lens.flash.rgb * 0.55;
  var o = vec4f(c, 0.0);
  if (lens.print.z > 0.5) { o = mix(o, vec4f(printed(uv, c, away, height), 1.0), lens.print.w); }
  let bar = smoothstep(0.0, 1.5 / sizeOf().y, abs(at.y - 0.5) - 0.5 + 0.118 * lens.optics.z);
  return mix(o, vec4f(0.0, 0.0, 0.0, 1.0), bar * step(1e-3, lens.optics.z));
}
