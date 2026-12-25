// Turns a hit on a baked piece into a material. The painters choose the glaze; gold, holes, cracks and seams are the same
// for everybody and are laid on top here.

const GOLD = vec3f(1.0, 0.70, 0.29);

fn goldLeaf(m: Material, amount: f32) -> Material {
  var o = m;
  o.albedo = mix(m.albedo, GOLD, amount); o.metal = mix(m.metal, 1.0, amount); o.rough = mix(m.rough, 0.24, amount);
  o.coat = m.coat * (1.0 - amount); o.thin = m.thin * (1.0 - amount);
  return o;
}

/** How near the camera has to be, in metres, before Tetsu's armour gets its fine normals. 0 turns them off. */
const FINE = 4.0;

struct Study {
  n: vec3f,
  made: Cast, // of TETSU only
}
/**
 * A brick is too soft for rope and lacing, so where a ray meets TETSU his sculpture is worked out again: once for what
 * lies there, and up close four times more around it, to find which way the real surface faces. The eye looks along `rd`
 * from `away` metres. The sculpture is long, and one call site in a loop is what keeps the shader quick to compile.
 */
fn study(i: u32, local: vec3f, normal: vec3f, rd: vec3f, away: f32, fine: bool) -> Study {
  let part = scene.parts[i]; let kind = u32(part.state.y);
  let corners = array<vec3f, 5>(vec3f(1, -1, -1), vec3f(-1, -1, 1), vec3f(-1, 1, -1), vec3f(1, 1, 1), vec3f(0));
  let px = max(away * scene.camera.eye.w * 2.0 * scene.size.w, 0.0003);
  let glaze = tetsuPixel(kind);
  var seen = Study(normal, blankCast());
  var slope = vec3f(0.0);
  for (var k = select(5, select(4, 0, fine && away < FINE), part.look.w == 1.0); k < 5; k++) {
    let p = local + part.look.xyz + corners[k] * max(px * 0.5, 0.0004);
    seen.made = tetsuCast(kind, p, select(glaze, px, k < 4));
    slope += corners[k] * seen.made.d;
  }
  if (dot(slope, slope) < 1e-12) { return seen; }
  // The sculptor does not know about holes. Below the original surface the brick stays right.
  let deep = textureSampleLevel(form, linear, brick(part.size.w, local, part.size.xyz), 0.0).y;
  let whole = smoothstep(-0.0024, -0.0008, deep);
  let sharp = normalize(turnWorld(i, slope));
  let n = normalize(mix(normal, sharp, whole * (1.0 - smoothstep(FINE * 0.75, FINE, away))) + normal * 1e-3);
  // It must not turn away from the eye, or a reflection would start into the armour.
  seen.n = normalize(n - rd * max(dot(n, rd) + 0.05, 0.0));
  return seen;
}

fn skin(i: u32, local: vec3f, normal: vec3f, made: Cast) -> Material {
  let part = scene.parts[i];
  let p = local + part.look.xyz;
  let uvw = brick(part.size.w, local, part.size.xyz);
  let a = textureSampleLevel(form, linear, uvw, 0.0);
  let b = textureSampleLevel(trim, linear, uvw, 0.0);
  let px = 0.0012;
  let inside = 1.0 - smoothstep(vec4f(-px), vec4f(px), vec4f(b.x, b.y, a.w, a.z));
  let spot = Spot(p, u32(part.state.y), turnLocal(i, normal), inside.x, inside.y, inside.z, inside.w, a.w);
  var m = INERT;
  if (part.look.w < 0.5) { m = sagiSkin(spot); } else if (part.look.w < 1.5) { m = tetsuSkin(spot, made); } else { m = propSkin(spot); }
  m = goldLeaf(m, inside.x);
  // Below the original surface is the wall of a hole, then the molten heart.
  if (a.y < -0.0016) {
    let heart = 1.0 - smoothstep(-0.0115, -0.008, a.y);
    let seethe = 0.7 + 0.6 * noise3(p * 45.0 + scene.clock.x);
    return Material(mix(vec3f(0.55, 0.47, 0.38), vec3f(1.0, 0.6, 0.2), heart), 0.7, heart, 0.0, 0.2, heart * vec3f(9.0, 2.7, 0.35) * seethe);
  }
  if (part.state.w > 0.0) {
    let first = u32(part.state.z); let end = first + u32(part.state.w);
    var reach = 0.0; var mend = 0.0; var heat = 0.0;
    for (var w = first; w < end; w++) {
      let wound = scene.wounds[w];
      let near = 1.0 - distance(p, wound.at.xyz) / wound.at.w;
      if (near > reach) { reach = near; mend = wound.look.x; heat = wound.look.y; }
    }
    if (reach > 0.0) {
      let wander = vec3f(noise3(p * 90.0), noise3(p * 90.0 + 7.0), noise3(p * 90.0 + 13.0)) - 0.5;
      let d = shards(p * 26.0 + wander * 0.6).x / 26.0;
      let width = mix(0.00045, 0.0021, smoothstep(0.0, 0.5, reach)) * mix(1.0, 1.35, mend) * smoothstep(0.0, 0.08, reach);
      let line = 1.0 - smoothstep(width * 0.55, width, d);
      m.albedo = mix(m.albedo, mix(vec3f(0.02, 0.014, 0.012), GOLD, mend), line);
      m.metal = mix(m.metal, mend, line); m.rough = mix(m.rough, mix(0.9, 0.2, mend), line);
      m.coat *= 1.0 - line * (1.0 - mend * 0.5);
      m.glow += line * heat * vec3f(24.0, 7.5, 1.2);
    }
  }
  m.glow += part.state.x * vec3f(1.4, 0.5, 0.1);
  return m;
}
