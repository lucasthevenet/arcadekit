// Film: exposure, tone, the grade of the stage, grain. `lens.wgsl` made the picture.
struct Finish { bloom: f32, exposure: f32, vignette: f32, grain: f32, seconds: f32, shift: f32, fade: f32, spare: f32 } // spare: stage
@group(0) @binding(0) var<uniform> finish: Finish;
@group(0) @binding(1) var picture: texture_2d<f32>; // light, and in alpha how much of it is ink that needs no developing
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;

const LUMA = vec3f(0.2126, 0.7152, 0.0722);

// AgX, which keeps saturated highlights from turning into flat colour. Fit by Benjamin Wrensch.
fn agx(c: vec3f) -> vec3f {
  let into = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  let v = clamp((log2(max(into * c, vec3f(1e-10))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  let x2 = v * v; let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
}
fn agxOut(c: vec3f) -> vec3f {
  let out = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  return out * c;
}

/** Contrast, then colour per stage: `warm` is what the lamps, the gold and the sun keep of theirs. */
fn grade(developed: vec3f) -> vec3f {
  var v = max(developed, vec3f(0.0)); let gold = smoothstep(0.02, 0.22, v.r - v.b);
  var power = 1.34; var colour = 1.30; var shade = vec3f(0.012, -0.004, 0.018); var light = vec3f(1.035, 1.0, 0.955);
  if (finish.spare > 1.5) {
    power = 1.36; colour = mix(0.72, 1.42, gold); shade = vec3f(-0.004, 0.003, 0.008); light = vec3f(1.0, 1.005, 0.99);
  } else if (finish.spare > 0.5) {
    power = 1.30; colour = mix(1.06, 1.45, gold); shade = vec3f(-0.012, 0.010, 0.024); light = mix(vec3f(0.95, 1.01, 1.05), vec3f(1.05, 1.0, 0.94), gold);
  }
  v = pow(v, vec3f(power)); let luma = dot(v, LUMA);
  v = luma + (v - luma) * colour;
  return v * light + shade * (1.0 - smoothstep(0.0, 0.45, luma));
}

fn squash(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn expand(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
fn tap(uv: vec2f) -> vec3f { return squash(textureSampleLevel(picture, linear, uv, 0.0).rgb); }

/** A cheap lens bends each colour differently. Seven steps through the spectrum leave no separate red and blue copies. */
fn parted(uv: vec2f, split: vec2f) -> vec3f {
  var sum = vec3f(0.0); var weight = vec3f(0.0);
  for (var i = -3; i <= 3; i++) {
    let along = f32(i) / 3.0; let w = max(1.0 - abs(along - vec3f(-0.6, 0.0, 0.6)) * 1.3, vec3f(0.0));
    sum += textureSampleLevel(picture, linear, uv + split * along, 0.0).rgb * w; weight += w;
  }
  return sum / weight;
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let away = uv - 0.5; let r2 = dot(away, away); let split = away * r2 * finish.shift;
  let whole = textureSampleLevel(picture, linear, uv, 0.0);
  // The tracer draws fewer points than the screen has, so give the edges back some bite.
  let e = 1.0 / vec2f(textureDimensions(picture));
  let a = tap(uv + vec2f(e.x, 0.0)); let b = tap(uv - vec2f(e.x, 0.0)); let c = tap(uv + vec2f(0.0, e.y)); let d = tap(uv - vec2f(0.0, e.y));
  let middle = squash(whole.rgb); let low = min(middle, min(min(a, b), min(c, d))); let high = max(middle, max(max(a, b), max(c, d)));
  var light = expand(clamp(middle + (middle * 4.0 - a - b - c - d) * 0.22, low, high));
  let apart = length(split / e);
  if (apart > 0.3) { light = mix(light, parted(uv, split), min((apart - 0.3) * 1.4, 1.0)); }
  let glow = textureSampleLevel(bloom, linear, uv, 0.0).rgb;
  // The brightest things are the last to go when the picture fades.
  light = (max(light, vec3f(0.0)) + glow * finish.bloom) * finish.fade + glow * finish.fade * (1.0 - finish.fade) * 0.35;
  light *= finish.exposure * (1.0 - finish.vignette * smoothstep(0.15, 0.75, r2));
  let developed = clamp(agxOut(grade(agx(light))), vec3f(0.0), vec3f(1.0));
  let film = mix(developed, whole.rgb * finish.fade, whole.a);
  let g = fract(52.9829189 * fract(dot(uv * 1931.0 + finish.seconds * 61.7, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(film + g * finish.grain * (1.0 - 0.6 * dot(film, LUMA)), 1.0);
}
