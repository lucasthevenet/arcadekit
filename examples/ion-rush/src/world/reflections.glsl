// Invert the perspective projection for a positive distance along -Z.
float distanceAt(vec2 uv) {
  float depth = texture2D(depthMap, uv).r;
  return lens[3][2] / (2.0 * depth - 1.0 + lens[2][2]);
}

// Camera shake shifts the projection centre. Keep the depth rays and
// their reflected screen positions aligned with that same projection.
vec3 unprojectPoint(vec2 uv, vec2 focal) {
  return vec3((uv * 2.0 - 1.0 + lens[2].xy) / focal, -1.0) * distanceAt(uv);
}

vec2 projectPoint(vec3 p, vec2 focal) {
  return 0.5 - 0.5 * (focal * p.xy / p.z + lens[2].xy);
}

// Integrate nearby depth samples over a spiral in the surface hemisphere.
// Keeping the radius in metres makes the shadow shrink with distance.
float occlusion(vec2 uv, vec2 focal, vec3 point, vec3 normal, float jitter) {
  if (-point.z > 55.0 || quality < 0.7) return 0.0;
  vec2 span = 0.5 * focal * min(0.14, 1.15 / -point.z);
  float turn = jitter * 6.283;
  vec2 dir = vec2(cos(turn), sin(turn));
  float blocked = 0.0;
  for (int i = 0; i < 10; ++i) {
    vec2 tap = uv + span * dir * (0.08 + 0.1 * float(i));
    vec3 offset = unprojectPoint(tap, focal) - point;
    float r = max(length(offset), 0.001);
    float facing = max(0.0, (dot(offset, normal) - 0.012) / r - 0.06);
    blocked += facing * (1.0 - smoothstep(0.15, 1.25, r));
    dir = mat2(-0.7374, 0.6755, -0.6755, -0.7374) * dir;
  }
  return min(0.58, blocked * 0.19) * (1.0 - smoothstep(35.0, 55.0, -point.z));
}

vec4 reflectRoad(vec3 origin, vec3 normal, vec2 focal, float jitter) {
  vec3 ray = reflect(normalize(origin), normal);
  float stride = 0.155;
  float travel = 0.06 + stride * jitter;
  float previous = travel;
  for (int i = 0; i < 32; ++i) {
    if (i >= 16 && quality < 0.7) break;
    travel += stride;
    vec3 p = origin + travel * ray;
    vec2 sampleUV = projectPoint(p, focal);
    if (p.z > -0.1 || any(greaterThan(abs(sampleUV - 0.5), vec2(0.5)))) break;
    float gap = -p.z - distanceAt(sampleUV);
    if (gap > 0.02 && gap < stride + 2.5) {
      // Bisect the crossing to resolve small lights even with long steps.
      for (int j = 0; j < 4; ++j) {
        float mid = 0.5 * (previous + travel);
        vec3 q = origin + mid * ray;
        if (-q.z > distanceAt(projectPoint(q, focal))) travel = mid;
        else previous = mid;
      }
      sampleUV = projectPoint(origin + travel * ray, focal);
      vec4 hit = texture2D(picture, sampleUV);
      float edge = max(abs(sampleUV.x - 0.5), abs(sampleUV.y - 0.5));
      float weight = (1.0 - smoothstep(0.40, 0.5, edge)) * (1.0 - smoothstep(18.0, 55.0, travel));
      if (hit.a < 0.75) break;
      return vec4(min(hit.rgb, vec3(1.0)), 1.0) * weight;
    }
    previous = travel;
    stride *= quality < 0.7 ? 1.3 : 1.16;
  }
  // The deck's environment reflection remains visible wherever a ray misses.
  return vec4(0.0);
}

// One half-size buffer holds the reflected light in RGB and the proportion
// of base light removed by occlusion and reflection in A.
vec4 shade(vec2 uv) {
  vec2 focal = vec2(lens[0][0], lens[1][1]);
  vec3 origin = unprojectPoint(uv, focal);
  vec3 normal = normalize(cross(dFdx(origin), dFdy(origin)));
  if (-origin.z > 90.0) return vec4(0.0);
  float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
  float shadow = occlusion(uv, focal, origin, normal, jitter);
  float road = 1.0 - smoothstep(0.3, 0.75, texture2D(picture, uv).a);
  vec4 bounce = vec4(0.0);
  if (road > 0.0) bounce = reflectRoad(origin, normal, focal, jitter) * (0.3 * road);
  return vec4(bounce.rgb, shadow + (1.0 - shadow) * bounce.a);
}
