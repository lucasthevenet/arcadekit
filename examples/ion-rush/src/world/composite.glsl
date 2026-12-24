vec4 brushedReflection(vec2 uv) {
  vec2 d = vec2(1.75, 3.25) / resolution;
  return 0.4 * texture2D(bounce, uv) +
         0.15 * (texture2D(bounce, uv+d) + texture2D(bounce, uv-d) +
                 texture2D(bounce, uv+vec2(d.x,-d.y)) + texture2D(bounce, uv+vec2(-d.x,d.y)));
}

// Roll off intense highlights without dimming the midtones.
vec3 shoulder(vec3 c) {
  const float white = 0.55;
  return min(c, white) + (1.0-white) * (1.0-exp(-max(c-white, 0.0)/(1.0-white)));
}

vec4 shade(vec2 uv) {
  vec4 base = texture2D(picture, uv);
  // Resolve steep edges at a subpixel radius. Leave the road grain intact.
  vec3 c = base.rgb;
  float edge = length(fwidth(c));
  if (edge > 0.08) {
    vec2 d = 0.52 / resolution;
    vec3 neighbors = texture2D(picture, uv+d).rgb + texture2D(picture, uv-d).rgb +
                     texture2D(picture, uv+vec2(-d.x,d.y)).rgb + texture2D(picture, uv+vec2(d.x,-d.y)).rgb;
    c = mix(c, 0.25 * neighbors, 0.64 * smoothstep(0.08, 0.65, edge));
  }
  if (base.a < 0.75) {
    // Compress the large specular hotspot on the road independently of the
    // point lights. Scaling all channels together keeps the warm sun colour.
    float road = 1.0 - smoothstep(0.3, 0.75, base.a);
    c /= 1.0 + road * max(0.0, max(c.r, max(c.g, c.b)) - 0.17);
    vec4 reflected = brushedReflection(uv);
    float wet = 0.27 * road;
    c = c * (1.0 - wet * reflected.a) + wet * reflected.rgb;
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
