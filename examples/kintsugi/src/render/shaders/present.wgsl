struct Finish { bloom: f32, exposure: f32, vignette: f32, grain: f32, seconds: f32, shift: f32, fade: f32, spare: f32 }
@group(0) @binding(0) var<uniform> finish: Finish;
@group(0) @binding(1) var picture: texture_2d<f32>;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;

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
@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let away = uv - 0.5; let r2 = dot(away, away);
  let split = away * r2 * finish.shift;
  var c = vec3f(textureSampleLevel(picture, linear, uv - split, 0.0).r, textureSampleLevel(picture, linear, uv, 0.0).g, textureSampleLevel(picture, linear, uv + split, 0.0).b);
  c = mix(c, textureSampleLevel(bloom, linear, uv, 0.0).rgb, finish.bloom);
  c *= finish.exposure * (1.0 - finish.vignette * smoothstep(0.15, 0.75, r2));
  var v = agx(c);
  // Grade: a touch more contrast and colour than neutral AgX.
  let luma = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = pow(max(v, vec3f(0.0)), vec3f(1.18)); v = luma + (v - luma) * 1.32;
  v = clamp(agxOut(v), vec3f(0.0), vec3f(1.0));
  let g = fract(52.9829189 * fract(dot(uv * 1931.0 + finish.seconds * 61.7, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(v * finish.fade + g * finish.grain, 1.0);
}
