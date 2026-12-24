// Mist over the lake.
fn air(c: vec3f, rd: vec3f, ro: vec3f, t: f32) -> vec3f {
  // Exponential height fog, integrated along the ray, brighter towards the sun.
  let k = 1.1;
  let dy = rd.y * k;
  let mass = scene.fog.w * exp(-max(ro.y, 0.0) * k) * select((1.0 - exp(-dy * t)) / dy, t, abs(dy) < 1e-4);
  let amount = 1.0 - exp(-mass);
  let glow = pow(sat(dot(rd, scene.sun.xyz)), 8.0);
  return mix(c, scene.fog.rgb + scene.sunColor.rgb * glow * 0.16, amount);
}

