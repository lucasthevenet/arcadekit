// The last step: lens, film and paper.
@group(1) @binding(0) var picture: texture_2d<f32>;
@group(1) @binding(1) var glow: texture_2d<f32>;
@group(1) @binding(2) var eye_now: texture_2d<f32>;

fn texel(at: vec2i) -> vec4f { return textureLoad(picture, clamp(at, vec2i(0), vec2i(textureDimensions(picture)) - 1), 0); }
// Sharpen as far as the neighbours allow, so that no edge gets a halo.
fn crisp(at: vec2i) -> vec3f {
  let here = texel(at);
  let a = texel(at + vec2i(1, 0)).rgb; let b = texel(at - vec2i(1, 0)).rgb;
  let c = texel(at + vec2i(0, 1)).rgb; let d = texel(at - vec2i(0, 1)).rgb;
  let low = min(here.rgb, min(min(a, b), min(c, d))); let high = max(here.rgb, max(max(a, b), max(c, d)));
  let amount = .55 * (1. - ramp(2., 12., here.a));
  let sharp = here.rgb + (here.rgb - (a + b + c + d) * .25) * amount;
  return unsquash(clamp(sharp, low * .94, high * 1.06));
}

// Light that the lens itself adds around the sun: a wide veil over all that lies near it, and faint rays from the
// aperture, which show when something cuts into the disc.
fn flare(uv: vec2f, seen: vec2f) -> vec3f {
  let sun = frame.steady * vec4f(frame.sun.xyz, 0.);
  if (sun.w <= 0. || seen.y < .002) { return vec3f(0.); }
  let off = (uv - (sun.xy / sun.w * vec2f(.5, -.5) + .5)) * vec2f(frame.size.x * frame.size.w, 1.);
  let r = length(off); let turn = atan2(off.y, off.x);
  let veil = .006 / (1. + 5. * r * r) + .065 / (1. + 55. * r * r) + .8 / pow(1. + 500. * r * r, 1.5);
  // Seven blades give fourteen rays, no two of them alike.
  let blade = turn * 14. / (2. * PI) + .3; let long = .10 + .16 * hash21(vec2f(floor(blade) % 14., 3.));
  let thin = abs(fract(blade) - .5) * r * 2. * PI / 14.;
  let ray = exp(-thin * 420.) * pow(max(1. - r / long, 0.), 2.);
  let edge = seen.x * (.12 + 2.4 * (1. - seen.x));
  let tint = mix(vec3f(luma(frame.sun_light.rgb)), frame.sun_light.rgb, .45);
  return tint * (veil * seen.y + ray * edge) * .5;
}

// The contrast and the shoulder of a print. Part of the curve works on the brightest channel alone and keeps the hue,
// so gold stays gold until it is almost white.
fn curve(c: vec3f) -> vec3f {
  let x = pow(max(c, vec3f(1e-5)), vec3f(1.7));
  return x / (pow(x, vec3f(.985)) * 1.02 + .2);
}
fn develop(c: vec3f) -> vec3f {
  let peak = max(max(c.r, max(c.g, c.b)), 1e-5); let top = curve(vec3f(peak)).x;
  let hue = mix(c / peak, vec3f(1.), pow(min(top, 1.), 5.) * .55);
  return mix(curve(c), hue * top, .25);
}

@fragment fn show(in: Corner) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(picture)); let eye = textureLoad(eye_now, vec2i(0), 0);
  var c = crisp(vec2i(in.at.xy));
  let around = textureSampleLevel(glow, clamped, in.uv, 0.).rgb;
  c = mix(c, around, .055) + flare(in.uv, eye.yz);
  // The eye adapts to each part of a picture a little on its own, so the sky keeps its clouds and the shade its shapes.
  c *= eye.x * clamp(pow(luma(around) * eye.x * 3.3 + 1e-4, -.1), .7, 1.5);
  // It also takes the light of the evening for whiter than it is. Shade stays neutral, although blue sky lights it.
  c *= mix(vec3f(1., 1., .97), vec3f(.97, 1., 1.03), ramp(.03, .8, luma(c)));
  let off = (in.uv - .5) * vec2f(size.x / size.y, 1.) * vec2f(.62, .9);
  c *= 1. - .42 * ramp(.12, 1.1, dot(off, off) * 2.);

  var x = develop(c);
  // Bring out what has little colour. The grass has plenty already.
  let most = max(x.r, max(x.g, x.b)); let full = (most - min(x.r, min(x.g, x.b))) / max(most, 1e-4);
  let grey = luma(x); x = max(mix(vec3f(grey), x, mix(1.3, .98, full)), vec3f(0.));
  x = select(1.055 * pow(x, vec3f(1. / 2.4)) - .055, x * 12.92, x < vec3f(.0031308));

  // Grain, then a triangle of noise as wide as one step of the display, which hides that there are steps.
  let tick = f32(u32(frame.sun.w));
  let grain = hash31(vec3f(in.at.xy, tick * 1.7)) + hash31(vec3f(in.at.yx, tick * 2.3 + 9.)) - 1.;
  x += grain * .011 * (1. - .7 * grey) * sqrt(grey + .03) * 2.;
  let a = blue(in.at.xy, vec2f(0.)); let b = blue(in.at.xy, vec2f(31., 17.));
  return vec4f(x + (a - b) / 255., 1.);
}
