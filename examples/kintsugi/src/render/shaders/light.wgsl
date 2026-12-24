@group(0) @binding(4) var skyMap: texture_2d<f32>;
@group(0) @binding(5) var skyGloss: texture_2d<f32>;
@group(0) @binding(6) var skyDiffuse: texture_2d<f32>;
@group(0) @binding(7) var ripples: texture_2d<f32>;


fn skyColor(rd: vec3f, rough: f32) -> vec3f {
  let uv = skyAt(rd);
  let sharp = textureSampleLevel(skyMap, linear, uv, 0.0).rgb;
  let gloss = textureSampleLevel(skyGloss, linear, uv, 0.0).rgb;
  let soft = textureSampleLevel(skyDiffuse, linear, uv, 0.0).rgb;
  let c = select(mix(gloss, soft, sat((rough - 0.35) / 0.5)), mix(sharp, gloss, sat(rough / 0.35)), rough < 0.35);
  return c * scene.ambient.rgb;
}
fn skyLight(n: vec3f) -> vec3f { return textureSampleLevel(skyDiffuse, linear, skyAt(n), 0.0).rgb * scene.ambient.rgb; }

fn ggx(nh: f32, a: f32) -> f32 { let a2 = a * a; let d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
fn visible(nv: f32, nl: f32, a: f32) -> f32 {
  let k = a * 0.5;
  return 0.25 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k));
}
fn fresnel(f0: vec3f, c: f32) -> vec3f { return f0 + (1.0 - f0) * pow(1.0 - c, 5.0); }
/** Split-sum approximation without a lookup table. */
fn envBrdf(f0: vec3f, rough: f32, nv: f32) -> vec3f {
  let r = rough * vec4f(-1, -0.0275, -0.572, 0.022) + vec4f(1, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a + r.zw;
  return f0 * ab.x + ab.y;
}

fn direct(m: Material, n: vec3f, v: vec3f, l: vec3f, wrap: f32) -> vec3f {
  let h = normalize(v + l);
  let nl = sat(dot(n, l)); let nv = max(dot(n, v), 0.02); let nh = sat(dot(n, h)); let vh = sat(dot(v, h));
  let a = max(m.rough * m.rough, 0.004);
  let f0 = mix(vec3f(0.04), m.albedo, m.metal);
  let f = fresnel(f0, vh);
  let spec = f * ggx(nh, a) * visible(nv, nl, a) * nl;
  let soft = sat((dot(n, l) + wrap) / (1.0 + wrap)) ;
  let diffuse = m.albedo * (1.0 - m.metal) / PI * mix(vec3f(nl), soft * mix(vec3f(1.0), m.albedo, 0.5), m.thin);
  let fc = m.coat * fresnel(vec3f(0.04), vh).x;
  let coat = fc * ggx(nh, 0.012) * visible(nv, nl, 0.012) * nl;
  return (diffuse + spec) * (1.0 - fc) + coat;
}
