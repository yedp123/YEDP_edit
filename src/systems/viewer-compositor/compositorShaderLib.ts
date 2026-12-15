export const COMPOSITOR_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, a_pos.y * 0.5 + 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

export const BLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform int u_flipY;
void main() {
  vec2 uv = u_flipY == 1 ? vec2(v_uv.x, 1.0 - v_uv.y) : v_uv;
  outColor = texture(u_tex, uv);
}
`;

export const SHADER_COLOR_MATH = `
vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

vec3 linearToSrgb(vec3 c) {
  c = max(vec3(0.0), c);
  vec3 lo = 12.92 * c;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return clamp(mix(lo, hi, step(vec3(0.0031308), c)), 0.0, 1.0);
}

vec3 linearRgbToOklab(vec3 c) {
  float l = max(0.0, 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b);
  float m = max(0.0, 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b);
  float s = max(0.0, 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
  float l_ = pow(l, 1.0 / 3.0);
  float m_ = pow(m, 1.0 / 3.0);
  float s_ = pow(s, 1.0 / 3.0);
  return vec3(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}

vec3 oklabToLinearRgb(vec3 lab) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return max(vec3(0.0), vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ));
}
`;

export const SHADER_LUT_MATH = `
uniform sampler2D u_lutTex;
uniform float u_lutSize;
uniform float u_lutIntensity;
uniform vec3 u_lutDomainMin;
uniform vec3 u_lutDomainMax;

vec3 applyCubeLutStrip(vec3 srgb) {
  if (u_lutIntensity <= 0.0001 || u_lutSize < 2.0) return srgb;
  vec3 c = clamp((srgb - u_lutDomainMin) / max(vec3(0.0001), u_lutDomainMax - u_lutDomainMin), 0.0, 1.0);
  float maxIdx = u_lutSize - 1.0;
  float bPos = c.b * maxIdx;
  float b0 = floor(bPos);
  float b1 = min(maxIdx, b0 + 1.0);
  float bf = bPos - b0;
  float rUv = (c.r * maxIdx + 0.5) / (u_lutSize * u_lutSize);
  float gUv = (c.g * maxIdx + 0.5) / u_lutSize;
  float u0 = b0 / u_lutSize + rUv;
  float u1 = b1 / u_lutSize + rUv;
  vec3 col0 = texture(u_lutTex, vec2(u0, gUv)).rgb;
  vec3 col1 = texture(u_lutTex, vec2(u1, gUv)).rgb;
  return mix(srgb, mix(col0, col1, bf), clamp(u_lutIntensity, 0.0, 1.0));
}
`;
