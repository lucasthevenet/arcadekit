// What hangs between the eye and the world: fog, drifting mist, the glow around lamps, scud and lightning.

/** Light that lamps throw into the mist along a ray, in closed form. */
fn lampMist(rd: vec3f, ro: vec3f, t: f32) -> vec3f {
  var sum = vec3f(0.0);
  let count = u32(scene.counts.y);
  for (var i = FILLS; i < count; i++) {
    let lamp = scene.lights[i]; let q = ro - lamp.at.xyz;
    let b = dot(rd, q); let away2 = max(dot(q, q) - b * b, 0.0);
    if (away2 > lamp.at.w * lamp.at.w) { continue; }
    let s = 1.0 / sqrt(away2 + 0.02);
    let edge = sq(sat(1.0 - away2 / (lamp.at.w * lamp.at.w)));
    sum += lamp.color.rgb * s * (atan((t + b) * s) - atan(b * s)) * edge;
  }
  return sum;
}

/** Three curtains of low mist far out on the lake, drifting at their own pace. */
fn wisps(rd: vec3f, ro: vec3f, t: f32) -> f32 {
  var clear = 1.0;
  if (rd.z > -0.05) { return clear; }
  for (var i = 0; i < 3; i++) {
    let f = f32(i);
    let at = (-13.0 - f * 11.0 - ro.z) / rd.z;
    if (at < 0.5 || at > t) { continue; }
    let p = ro + rd * at;
    let x = p.x * (0.16 - f * 0.035) + scene.clock.x * (0.035 + 0.02 * f + 0.10 * scene.weather.y) * select(1.0, -1.0, i == 1);
    let body = fbm2(vec2f(x + f * 9.0, p.y * 0.7), 2) * 1.33;
    let low = exp(-max(p.y, 0.0) * (1.25 - f * 0.25)) * smoothstep(-0.2, 0.25, p.y + 0.15);
    clear *= 1.0 - scene.weather.w * smoothstep(0.30, 0.85, body) * low * 0.50;
  }
  return clear;
}

/** Which way the bolt comes down. `stage.ts` finds the same angle for its light. */
fn boltAt(slot: f32) -> f32 {
  let h = hash11(slot + 0.5);
  return select(0.16 + h * 0.5, -0.12 - h * 0.7, h > 0.5);
}
/** Lightning in the clouds and the bolt itself, drawn over the painted storm. */
fn lightning(rd: vec3f) -> vec3f {
  let slot = floor(scene.clock.x / STRIKE);
  let x = atan2(rd.x, -rd.z) - boltAt(slot); let y = rd.y;
  let mask = textureSampleLevel(skyMap, linear, skyAt(rd), 0.0).a;
  let near = exp(-(x * x * 3.0 + sq(max(y - 0.30, 0.0)) * 5.0));
  var c = vec3f(0.42, 0.46, 0.72) * mask * (0.22 + 2.4 * near);
  // The trunk wanders at three scales. A second stroke leaves it half way down and dies out over the water.
  var path = vec2f(0.0); var size = 0.17; var rate = 9.0;
  for (var i = 0; i < 6; i++) {
    let twin = f32(i % 2);
    let v = (noise2(vec2f(y * rate, slot * 3.7 + twin * 5.0 + rate)) - 0.5) * size;
    path += select(vec2f(v, 0.0), vec2f(0.0, v), i % 2 == 1);
    if (i % 2 == 1) { rate *= 3.7; size *= 0.30; }
  }
  let fork = 0.24 + 0.06 * hash11(slot); let down = fork - y;
  let trunk = abs(x - path.x);
  let limb = abs(x - path.x * (1.0 - sat(down * 9.0)) - path.y - down * 0.8) + 9.0 * step(down, 0.0) + sat(down * 7.0 - 0.6) * 0.03;
  let d = min(trunk, limb * 1.8);
  let fall = (1.0 - smoothstep(0.29, 0.38, y)) * step(0.0, y) * step(abs(x), 0.5);
  c += (vec3f(15.0, 16.0, 22.0) * exp(-sq(d / 0.0014)) + vec3f(1.1, 1.0, 2.2) * 0.0011 / (d + 0.004)) * fall;
  return c * scene.weather.z;
}

/** Torn cloud that runs before the wind, closer than the painted sky. */
fn scud(c: vec3f, rd: vec3f) -> vec3f {
  let pace = scene.weather.y;
  if (pace < 0.6 || rd.y < 0.02) { return c; }
  let q = rd.xz / (rd.y + 0.16) * vec2f(0.55, 0.9) + vec2f(-0.115, 0.03) * scene.clock.x;
  let n = fbm2(q, 4) * 1.07;
  let cover = smoothstep(0.44, 0.72, n) * smoothstep(0.03, 0.16, rd.y) * smoothstep(0.6, 0.9, pace) * 0.72;
  return mix(c, mix(vec3f(0.085, 0.080, 0.118), vec3f(0.013, 0.013, 0.024), smoothstep(0.46, 0.70, n)) * scene.ambient.rgb, cover);
}

fn air(start: vec3f, rd: vec3f, ro: vec3f, t: f32) -> vec3f {
  var c = start;
  if (t >= 400.0) {
    c = scud(c, rd);
    if (scene.weather.z > 0.0 && scene.stage.x > 1.5) { c += lightning(rd); }
  }
  let toward = sat(dot(rd, orb(u32(scene.stage.x))));
  let shine = pow(toward, 8.0) * 0.26 + pow(toward, 3.0) * 0.06;
  let tone = scene.fog.rgb * scene.ambient.rgb + glow() * shine;
  c = mix(tone, c, mix(1.0, wisps(rd, ro, t), sat(t / 12.0)));
  // Fog that thins out with height, integrated along the ray.
  let k = 0.9; let dy = rd.y * k;
  let mass = scene.fog.w * exp(-max(ro.y, 0.0) * k) * select((1.0 - exp(-dy * t)) / dy, t, abs(dy) < 1e-4);
  let amount = 1.0 - exp(-mass);
  c = mix(c, tone, amount);
  return c + lampMist(rd, ro, min(t, 60.0)) * scene.weather.w * 0.0024;
}
const STRIKE = 6.5; // `strike` in stage.ts: seconds between flashes
