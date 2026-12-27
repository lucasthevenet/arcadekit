vec4 brushedReflection(vec2 uv) {
  vec2 d = vec2(1.9, 4.0) / resolution;
  vec2 axial = vec2(0.0, 1.9) / resolution;
  return 0.22 * texture2D(bounce, uv) +
         0.15 * (texture2D(bounce, uv+axial) + texture2D(bounce, uv-axial)) +
         0.12 * (texture2D(bounce, uv+d) + texture2D(bounce, uv-d) +
                 texture2D(bounce, uv+vec2(d.x,-d.y)) + texture2D(bounce, uv+vec2(-d.x,d.y)));
}

// Roll off intense highlights without dimming the midtones.
vec3 shoulder(vec3 c) {
  const float white = 0.55;
  return min(c, white) + (1.0-white) * (1.0-exp(-max(c-white, 0.0)/(1.0-white)));
}

float brightness(vec3 c) {
  return sqrt(dot(c, vec3(0.299, 0.587, 0.114)));
}

// The panel is an offscreen target. Smooth diagonals along the detected
// edge in the final pass so the ship markings and road grain stay sharp.
vec3 antialias(vec2 uv, vec3 center) {
  vec2 d = 0.5 / resolution;
  float nw = brightness(texture2D(picture, uv + vec2(-d.x, d.y)).rgb);
  float ne = brightness(texture2D(picture, uv + d).rgb);
  float sw = brightness(texture2D(picture, uv - d).rgb);
  float se = brightness(texture2D(picture, uv + vec2(d.x, -d.y)).rgb);
  float value = brightness(center);
  float low = min(value, min(min(nw, ne), min(sw, se)));
  float high = max(value, max(max(nw, ne), max(sw, se)));
  if (high - low < max(0.055, high * 0.14)) return center;

  vec2 along = vec2(nw + ne - sw - se, nw + sw - ne - se);
  float bias = 0.015 + 0.04 * (nw + ne + sw + se);
  along /= min(abs(along.x), abs(along.y)) + bias;
  vec2 span = clamp(along, -6.0, 6.0) * d;
  vec3 inner = 0.5 * (texture2D(picture, uv - span / 3.0).rgb + texture2D(picture, uv + span / 3.0).rgb);
  vec3 outer = 0.5 * (texture2D(picture, uv - span).rgb + texture2D(picture, uv + span).rgb);
  vec3 filtered = mix(inner, outer, 0.5);
  float level = brightness(filtered);
  return level < low || level > high ? inner : filtered;
}

vec4 shade(vec2 uv) {
  vec4 base = texture2D(picture, uv);
  vec3 c = antialias(uv, base.rgb);
  if (base.a < 0.75) {
    // Compress the large specular hotspot on the road independently of the
    // point lights. Scaling all channels together keeps the warm sun colour.
    float road = 1.0 - smoothstep(0.3, 0.75, base.a);
    c /= 1.0 + road * max(0.0, max(c.r, max(c.g, c.b)) - 0.17);
    vec4 reflected = brushedReflection(uv);
    c = c * (1.0 - reflected.a) + reflected.rgb;
  } else {
    c *= 1.0 - texture2D(bounce, uv).a;
  }

  vec2 radial = uv - vec2(0.5, 0.55);
  float radius = dot(radial, radial);
  if (boost > 0.01 && radius > 0.09) {
    vec2 stepUV = radial * (0.02 * boost * (radius - 0.09));
    vec3 trail = vec3(0.0);
    for (int i = 1; i <= 5; i++) trail += texture2D(picture, uv + float(i) * stepUV).rgb;
    c = mix(c, trail * 0.2, boost * smoothstep(0.09, 0.35, radius));
  }
  vec2 dx = vec2(14.0 / resolution.x, 0.0);
  vec4 halo = texture2D(glare, uv);
  vec3 light = halo.rgb;
  light += 0.35 * (texture2D(glare, uv + dx).rgb + texture2D(glare, uv - dx).rgb);
  c += light * (0.18 + boost * 0.10);
  c += halo.a * vec3(1.0, 0.48, 0.16);
  c = pow(max(c, vec3(0.0)), vec3(1.12, 1.11, 1.09));
  c *= 1.04 - 0.62 * radius;
  return vec4(shoulder(c), 1.0);
}
