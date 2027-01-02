// 3D 預覽的著色器（給 modelView.js）。顏色都在線性空間算，最後一步才轉成螢幕的 sRGB
export const SCREEN_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.99999, 1.0); }';

export const VERT = `
varying vec3 vN; varying vec3 vP; varying vec3 vW; varying vec2 vUv; varying vec3 vWN;
void main() {
  vUv = uv;
  vN = normalMatrix * normal;
  vWN = normal;
  vW = (modelMatrix * vec4(position, 1.0)).xyz;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  vP = p.xyz;
  gl_Position = projectionMatrix * p;
}`;

// x：一格多大（貼圖座標）、y：一格多大（公尺）
/** 投影：從光的方向看過去的深度，抽 16 點做柔邊 */
const SHADOW = `
uniform sampler2D shadowMap; uniform mat4 shadowMatrix; uniform vec2 shadowSpan;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float sunlight(vec3 w, vec3 n, float soft) {
  vec3 s = (shadowMatrix * vec4(w + n * shadowSpan.y * 2.5, 1.0)).xyz * 0.5 + 0.5;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return 1.0;
  float a = grain(gl_FragCoord.xy) * 6.2831853, sum = 0.0;
  for (int i = 0; i < 16; i++) {
    float r = sqrt((float(i) + 0.5) / 16.0) * soft * shadowSpan.x;
    float t = a + float(i) * 2.3999632;
    sum += step(s.z - 0.0012, textureLod(shadowMap, s.xy + vec2(cos(t), sin(t)) * r, 0.0).r);
  }
  return sum / 16.0;
}`;

// 沒有切線：用畫面上貼圖座標的變化推出來
// 攝影棚：上方大燈箱、左右兩條側燈、地板反光。金屬反射的是這個
// 眼珠的貼圖在遊戲裡：照貼圖座標畫一個中性色的
// 頭髮的凹凸圖多是細雜點，看外形就好
// 皮膚：偏暖、夠亮、紅 > 綠 > 藍
// 明暗分界主要看外形，凹凸只占一部分：不然布料的細紋剛好在分界上會變成一塊一塊
// 暗部：更飽和、布料偏冷、皮膚偏紅（透光），分界上多一點顏色
// 皺褶、縫線
// 頭髮：沿著髮絲方向的一圈高光
// 一絲一絲的錯開
// 背後的輪廓光：把人從背景拉出來
// 自己做的臉（electron/face-maker.cjs）：eye = 眼睛在貼圖上的中心離中線多遠、高度、半寬、半高；iris = 眼珠圖的位置
// 依序畫：下巴以下換成膚色（那裡是別的零件的貼圖）→ 眼白 → 眼珠 → 睫毛 → 眉毛 → 嘴
const MADE = `
uniform vec4 eye; uniform vec4 iris;
float soft(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0); }
vec3 drawFace(vec3 base, vec2 uv, vec3 skin) {
  float side = uv.x < 0.5 ? -1.0 : 1.0;
  float ax = abs(uv.x - 0.5);
  #ifdef PAINTED
    vec3 jaw = textureLod(map, vec2(0.5, eye.y - 0.27), 4.0).rgb;
    base = mix(jaw, base, smoothstep(eye.y - 0.36, eye.y - 0.27, uv.y) * (1.0 - smoothstep(0.43, 0.49, ax)));
    base = mix(base, textureLod(map, vec2(0.5, 0.93), 4.0).rgb, smoothstep(0.92, 0.96, uv.y));
  #else
    base = skin;
    base = mix(base, base * vec3(1.02, 0.86, 0.84), 0.55 * exp(-pow((ax - eye.x - 0.03) / 0.07, 2.0) - pow((uv.y - eye.y + 0.10) / 0.035, 2.0)));
  #endif
  float ew = clamp(eye.z * 1.26, 0.076, 0.086), eh = clamp(eye.w * 1.2, ew * 0.52, ew * 0.62);
  vec2 c = vec2(eye.x + 0.005, eye.y - 0.004);
  vec2 e = vec2((ax - c.x) / ew, (uv.y - c.y) / eh);
  float in1 = min(abs(e.x), 1.0);
  float arch = pow(max(0.0, 1.0 - pow(in1, 2.4)), 0.62);
  float up = arch * (1.0 + 0.06 * e.x) + 0.12 * e.x, low = -arch * (0.92 - 0.14 * e.x) + 0.12 * e.x;
  float open = soft(max(e.y - up, low - e.y)) * step(abs(e.x), 1.0);
  base = mix(base, base * vec3(0.93, 0.72, 0.70), 0.35 * exp(-pow(max(0.0, e.y - up) / 0.35, 2.0)) * smoothstep(1.3, 0.9, abs(e.x)) * (1.0 - open));
  base = mix(base, mix(vec3(0.80, 0.79, 0.83), vec3(0.34, 0.33, 0.42), smoothstep(-0.1, 0.85, e.y)), open);
  vec2 q = vec2((ax - c.x + 0.003) / (ew * 0.68), (uv.y - c.y - eh * 0.06) / (eh * 1.12));
  float r = length(q);
  vec3 col;
  #ifdef PAINTED
    if (iris.z > 0.0) col = texture2D(map, iris.xy + vec2(q.x, q.y) * iris.zw * 0.95).rgb; else
  #endif
  {
    col = mix(vec3(0.30, 0.42, 0.62), vec3(0.05, 0.07, 0.13), smoothstep(-0.7, 0.8, q.y));
    col = mix(col, vec3(0.012, 0.014, 0.03), smoothstep(0.40, 0.32, length(q * vec2(1.0, 0.82))));
  }
  col = mix(col, col * 0.22, smoothstep(0.80, 0.97, r));
  col *= mix(1.12, 0.38, smoothstep(-0.25, 0.85, q.y));
  col += col * 0.9 * exp(-pow((q.y + 0.52) / 0.28, 2.0) - pow(q.x / 0.55, 2.0));
  col = mix(col, vec3(0.97), smoothstep(0.24, 0.18, length(q * vec2(1.0, 0.80) - vec2(-0.36 * side, 0.34))));
  col = mix(col, vec3(0.85), 0.8 * smoothstep(0.12, 0.07, length(q * vec2(1.0, 0.85) - vec2(0.34 * side, -0.46))));
  base = mix(base, col, open * soft((r - 1.0) * 0.5));
  vec3 dark = vec3(0.020, 0.012, 0.016);
  float x2 = clamp(e.x, -1.08, 1.32);
  float a2 = pow(max(0.0, 1.0 - pow(min(abs(x2), 1.0), 2.4)), 0.62);
  float lid = a2 * (1.0 + 0.06 * x2) + 0.12 * min(x2, 1.0) + max(0.0, x2 - 0.90) * 0.95;
  float thick = mix(0.14, 0.36, smoothstep(-1.0, 0.7, e.x)) * smoothstep(1.32, 0.98, e.x) * smoothstep(-1.10, -0.85, e.x);
  base = mix(base, dark, soft(abs(e.y - lid - thick * 0.30) - thick * 0.62) * step(0.004, thick));
  float tip = smoothstep(0.62, 0.80, e.x) * smoothstep(1.16, 0.98, e.x);
  base = mix(base, dark, tip * soft(abs(e.y - low + 0.02) - 0.055 * tip));
  base = mix(base, dark * 5.0, 0.55 * soft(abs(e.y - low) - 0.028) * smoothstep(-0.7, 0.5, e.x) * step(abs(e.x), 1.0));
  base = mix(base, base * vec3(0.55, 0.36, 0.34), 0.65 * soft(abs(e.y - lid - thick - 0.26 - 0.05 * e.x) - 0.026) * smoothstep(-0.85, -0.45, e.x) * smoothstep(1.05, 0.75, e.x));
  base = mix(base, base * vec3(0.86, 0.62, 0.58), 0.55 * exp(-pow(ax / 0.011, 2.0) - pow((uv.y - eye.y + 0.108) / 0.006, 2.0)));
  float bx = (ax - c.x - 0.004) / 0.078;
  float by = uv.y - (c.y + eh + 0.052 + 0.014 * (1.0 - bx * bx) - 0.004 * bx);
  base = mix(base, dark * 3.5, 0.85 * soft(abs(by) - 0.0062 * (1.0 - pow(abs(min(1.0, abs(bx))), 2.5))) * step(abs(bx), 1.0));
  #ifndef PAINTED
    float my = uv.y - (eye.y - 0.205) - 0.10 * ax * ax * 30.0;
    base = mix(base, vec3(0.42, 0.13, 0.12), 0.9 * soft(abs(my) - 0.0030 * (1.0 - ax / 0.042)) * step(ax, 0.042));
    base = mix(base, base * vec3(1.0, 0.72, 0.70), 0.45 * exp(-pow(ax / 0.030, 2.0) - pow((my + 0.013) / 0.008, 2.0)));
  #endif
  return base;
}`;

export const FRAG = `
uniform sampler2D map; uniform sampler2D fine; uniform vec2 fineSize; uniform sampler2D bump; uniform sampler2D mat; uniform vec3 tint; uniform vec3 tone; uniform vec3 sun; uniform float bumpB;
varying vec3 vN; varying vec3 vP; varying vec3 vW; varying vec2 vUv; varying vec3 vWN;
${SHADOW}
#ifdef MADE
${MADE}
#endif
vec3 bumped(vec3 n) {
  vec2 t = texture2D(bump, vUv).xy * 2.0 - 1.0;
  float z = sqrt(max(0.0, 1.0 - dot(t, t)));
  vec3 dx = dFdx(vP), dy = dFdy(vP);
  vec2 ux = dFdx(vUv), uy = dFdy(vUv);
  vec3 a = cross(dy, n), b = cross(n, dx);
  vec3 T = a * ux.x + b * uy.x, B = a * ux.y + b * uy.y;
  float s = max(dot(T, T), dot(B, B));
  if (s < 1e-20) return n;
  float k = inversesqrt(s);
  return normalize(T * k * t.x + B * k * t.y + n * max(z, 0.25));
}
float grainy(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec4 q = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)), dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453); return mix(mix(q.x, q.y, f.x), mix(q.z, q.w, f.x), f.y); }
vec3 studio(vec3 r, float rough) {
  float w = mix(0.05, 0.55, rough);
  vec3 c = mix(vec3(0.10, 0.10, 0.13), vec3(0.42, 0.46, 0.56), smoothstep(-0.6, 0.9, r.y));
  c += vec3(1.55, 1.50, 1.42) * smoothstep(0.62 - w, 0.62 + w, r.y) * smoothstep(-0.95, 0.2, r.z + 0.4) * mix(1.0, 0.55, rough);
  c += vec3(1.15, 1.18, 1.25) * smoothstep(0.24 + w, 0.06, abs(r.x + 0.68)) * smoothstep(-0.55, 0.1, r.y) * mix(1.0, 0.45, rough);
  c += vec3(0.75, 0.85, 1.10) * smoothstep(0.18 + w, 0.04, abs(r.x - 0.82)) * mix(1.0, 0.45, rough);
  return c;
}
void main() {
  vec4 c = vec4(tint, 1.0);
  #ifdef MAP
    c = texture2D(map, vUv);
    #ifdef SHARP
      vec2 px = vUv * fineSize;
      float step_ = max(length(dFdx(px)), length(dFdy(px)));
      c = mix(textureLod(fine, vUv, 0.0), c, smoothstep(1.0, 2.0, step_));
    #endif
    #ifdef CUT
      c.a = clamp((c.a - 0.5) / max(fwidth(c.a), 0.0001) + 0.5, 0.0, 1.0);
      if (c.a < 0.02) discard;
    #endif
  #endif
  #ifdef EYE
    vec2 e = (vUv - 0.5) * 2.0;
    float er = length(e);
    vec3 iris = mix(tint * 0.28, tint * 1.25, smoothstep(0.75, -0.75, e.y));
    iris = mix(iris, tint * 0.10, smoothstep(0.30, 0.22, length(e * vec2(1.0, 0.8))));
    iris = mix(iris, tint * 0.14, smoothstep(0.74, 0.92, er));
    iris += vec3(0.9) * smoothstep(0.20, 0.14, length(e - vec2(-0.30, 0.38)));
    c.rgb = iris;
  #endif
  #ifdef MADE
    c.rgb = drawFace(c.rgb, vUv, tint);
  #endif
  #ifdef TONE
    c.rgb *= clamp(tone / vec3(0.87, 0.82, 0.80), vec3(0.25), vec3(1.05));
  #endif
  vec3 base = c.rgb;
  vec3 v = normalize(-vP);
  float side = gl_FrontFacing ? 1.0 : -1.0;
  vec3 g = normalize(vN) * side;
  vec3 n = g;
  #ifdef BUMP
    n = bumped(g);
    #ifdef HAIR
      n = normalize(mix(g, n, 0.35));
    #endif
  #endif
  float metal = 0.0, gloss = 0.32, crease = 1.0;
  #ifdef MAT
    vec4 m = texture2D(mat, vUv);
    #if defined(ZZ)
      metal = smoothstep(0.15, 0.60, m.g);
      gloss = mix(0.22, 0.80, m.b);
    #elif defined(SR)
      metal = smoothstep(0.18, 0.62, m.b);
      gloss = mix(0.25, 0.85, m.b);
      crease = mix(0.55, 1.0, smoothstep(0.05, 0.75, m.r));
    #elif defined(GI)
      metal = smoothstep(0.82, 0.97, m.r) * smoothstep(0.1, 0.5, m.b);
      gloss = mix(0.25, 0.80, m.b);
      crease = mix(0.45, 1.0, smoothstep(0.05, 0.45, m.g));
    #else
      metal = smoothstep(0.25, 0.75, m.r);
      crease = m.g;
      gloss = clamp(m.a * 1.15, 0.0, 1.0);
    #endif
  #endif
  #if defined(ZZ) && defined(BUMP)
    crease = mix(0.55, 1.0, smoothstep(0.05, 0.42, texture2D(bump, vUv).b));
  #endif
  vec3 L = normalize(sun);
  vec3 h = normalize(L + v);
  float nv = max(dot(n, v), 0.0);
  float top = max(base.r, max(base.g, base.b));
  float skin = smoothstep(0.03, 0.12, base.r - base.g) * smoothstep(-0.01, 0.06, base.g - base.b) * smoothstep(0.30, 0.55, base.r) * (1.0 - smoothstep(0.45, 0.62, (base.r - base.b) / max(top, 0.01))) * (1.0 - metal);
  gloss *= 1.0 - 0.45 * skin;
  #ifdef FACE
    skin = max(skin, smoothstep(0.30, 0.5, base.r));
  #endif
  float d = mix(dot(g, L), dot(n, L), 0.5);
  float shadow_ = sunlight(vW, normalize(vWN) * side, 3.2);
  #ifdef FACE
    d = mix(d, 0.62, 0.66);
    shadow_ = mix(1.0, shadow_, 0.5);
    #ifdef MADE
      d = mix(d, 0.5, 0.35);
    #endif
  #endif
  float lit = smoothstep(-0.10, 0.26, d) * mix(1.0, shadow_, 0.92);
  lit *= mix(0.55, 1.0, smoothstep(0.1, 0.75, crease));
  vec3 cool = pow(base, vec3(1.22)) * vec3(0.50, 0.47, 0.60);
  vec3 warm = pow(base, vec3(1.10)) * vec3(0.80, 0.53, 0.50);
  vec3 shade = mix(cool, warm, skin);
  vec3 col = mix(shade * (0.82 + 0.30 * smoothstep(-0.9, 0.4, n.y)), base * vec3(1.06, 1.03, 1.0), lit);
  col += base * vec3(0.55, 0.12, 0.06) * skin * lit * (1.0 - lit) * 0.9;
  #ifdef BUMP
    col *= 1.0 + 0.6 * clamp(dot(n, L) - dot(g, L), -0.4, 0.4);
  #endif
  vec3 sn = normalize(mix(g, n, mix(0.45, 0.8, metal)));
  float nh = max(dot(sn, h), 0.0);
  #if defined(HAIR)
    vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 t = normalize(up - sn * dot(up, sn) + 1e-4);
    float strand = grainy(vUv * vec2(420.0, 6.0)) * 0.10 - 0.05;
    float a1 = dot(normalize(t + sn * (0.10 + strand)), h), a2 = dot(normalize(t - sn * (0.22 - strand)), h);
    float ring = pow(sqrt(max(0.0, 1.0 - a1 * a1)), 130.0), wide = pow(sqrt(max(0.0, 1.0 - a2 * a2)), 24.0);
    float seen = smoothstep(0.05, 0.6, dot(sn, h)) * mix(0.3, 1.0, lit);
    col += (base * 1.6 + 0.07) * ring * seen + base * wide * seen * 0.55;
  #elif !defined(FACE) && !defined(EYE)
    float e1 = exp2(mix(3.0, 9.0, gloss));
    float s1 = pow(nh, e1) * (e1 + 8.0) * 0.035;
    col += mix(vec3(0.028), base * 0.8, metal) * s1 * mix(0.2, 1.0, lit) * (0.25 + gloss);
    vec3 r = reflect(-v, sn);
    float f = pow(1.0 - nv, 5.0);
    vec3 env = studio(r, 1.0 - gloss);
    col = mix(col, (base * 1.08 + 0.02) * env * mix(0.55, 1.0, lit), metal * 0.88);
    col += env * (0.02 + 0.30 * f) * gloss * (1.0 - metal) * mix(0.5, 1.0, crease);
  #endif
  float edge = 1.0 - max(dot(g, v), 0.0);
  float rim = smoothstep(0.58, 0.92, edge) * smoothstep(-0.5, 0.55, g.y * 0.6 + abs(g.x) * 0.6) * crease;
  #ifdef FACE
    rim *= 0.3;
  #endif
  col += (base * 0.9 + 0.05) * vec3(0.86, 0.95, 1.12) * rim * 0.62;
  gl_FragColor = vec4(col, 1.0);
  #ifdef CUT
    gl_FragColor.a = c.a;
  #endif
}`;

// 描邊：把模型沿法線撐大一點點，只畫背面。粗細照畫面像素算，拉近拉遠都一樣細
export const LINE_VERT = `
attribute vec3 smoothN; uniform vec2 pixel; uniform float width;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vec2 d = (projectionMatrix * vec4(normalMatrix * smoothN, 0.0)).xy;
  float l = length(d);
  if (l > 1e-6) p.xy += d / l * pixel * width * p.w;
  p.z += 0.00004 * p.w;
  gl_Position = p;
}`;
export const LINE_FRAG = `
uniform sampler2D map; uniform vec3 tint; varying vec2 vUv;
void main() {
  vec3 c = tint;
  #ifdef MAP
    c = texture2D(map, vUv).rgb;
  #endif
  gl_FragColor = vec4(pow(c, vec3(1.5)) * vec3(0.30, 0.24, 0.30), 1.0);
}`;

/** 只寫深度（給投影用）；鏤空的地方要透光 */
export const CAST_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
export const CAST_FRAG = `
uniform sampler2D map; varying vec2 vUv;
void main() {
  #ifdef CUT
    if (texture2D(map, vUv).a < 0.5) discard;
  #endif
  gl_FragColor = vec4(1.0);
}`;

/** 背景：攝影棚的漸層，中間亮。中等亮度，深色、白色的衣服都看得清楚 */
export const BACK_FRAG = `
varying vec2 vUv;
void main() {
  vec2 p = (vUv - vec2(0.5, 0.56)) * vec2(1.15, 1.0);
  float d = smoothstep(0.0, 0.82, length(p));
  gl_FragColor = vec4(mix(vec3(0.270, 0.305, 0.395), vec3(0.040, 0.047, 0.070), d), 1.0);
}`;

/** 地面：接住投影，腳邊再暗一點 */
export const FLOOR_VERT = 'varying vec2 vUv; varying vec3 vW; void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
export const FLOOR_FRAG = `
varying vec2 vUv; varying vec3 vW; uniform float contact;
${SHADOW}
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float fade = pow(max(0.0, 1.0 - d), 1.3);
  float dark = (1.0 - sunlight(vW, vec3(0.0, 1.0, 0.0), 9.0)) * 0.42 * smoothstep(0.0, 0.35, fade) + 0.5 * pow(max(0.0, 1.0 - d * contact), 2.0);
  gl_FragColor = vec4(0.0, 0.0, 0.012, min(0.75, dark));
}`;

/** 縫隙陰影（SSAO）：看周圍有沒有東西擋住 */
export const AO_FRAG = `
uniform sampler2D depth; uniform mat4 unproject; uniform mat4 project; uniform vec2 texel; uniform float radius;
varying vec2 vUv;
vec3 at(vec2 uv) { float z = textureLod(depth, uv, 0.0).r; vec4 p = unproject * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  if (texture2D(depth, vUv).r > 0.9999) { gl_FragColor = vec4(1.0); return; }
  vec3 p = at(vUv);
  vec3 r = at(vUv + vec2(texel.x, 0.0)) - p, l = p - at(vUv - vec2(texel.x, 0.0));
  vec3 u = at(vUv + vec2(0.0, texel.y)) - p, b = p - at(vUv - vec2(0.0, texel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(b.z) ? u : b));
  float a = grain(gl_FragCoord.xy) * 6.2831853, sum = 0.0;
  vec2 span = vec2(project[0][0], project[1][1]) * radius / -p.z * 0.5;
  for (int i = 0; i < 20; i++) {
    float k = (float(i) + 0.5) / 20.0, t = a + float(i) * 2.3999632;
    vec3 q = at(vUv + vec2(cos(t), sin(t)) * span * k) - p;
    float dist = length(q);
    sum += max(0.0, dot(n, q) / max(dist, 1e-5) - 0.12) * smoothstep(radius * 1.6, radius * 0.4, dist);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - sum / 20.0 * 2.3, 0.0, 1.0)), 1.0);
}`;
/** 把縫隙陰影的雜點抹平，不跨過深度差很多的邊 */
export const AO_BLUR = `
uniform sampler2D ao; uniform sampler2D depth; uniform vec2 texel; uniform vec2 nearFar; varying vec2 vUv;
float z(vec2 uv) { float d = textureLod(depth, uv, 0.0).r * 2.0 - 1.0; return 2.0 * nearFar.x * nearFar.y / (nearFar.y + nearFar.x - d * (nearFar.y - nearFar.x)); }
void main() {
  float c = z(vUv), sum = 0.0, w = 0.0;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
    vec2 q = vUv + vec2(float(x), float(y)) * texel;
    float k = exp(-abs(z(q) - c) / (c * 0.006));
    sum += texture2D(ao, q).r * k; w += k;
  }
  gl_FragColor = vec4(vec3(sum / w), 1.0);
}`;
export const GLOW_FRAG = `
uniform sampler2D src; uniform vec2 dir; uniform float cut; varying vec2 vUv;
void main() {
  vec3 s = vec3(0.0); float w = 0.0;
  for (int i = -6; i <= 6; i++) { float k = exp(-float(i * i) / 14.0); vec3 c = texture2D(src, vUv + dir * float(i)).rgb; s += max(min(c, vec3(4.0)) - cut, 0.0) * k; w += k; }
  gl_FragColor = vec4(s / w, 1.0);
}`;
// 亮部慢慢收，白衣服不會糊成一片
/** 最後：縫隙陰影、柔光、對比，轉成螢幕的顏色 */
export const FINAL_FRAG = `
uniform sampler2D src; uniform sampler2D ao; uniform sampler2D glow; varying vec2 vUv;
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec3 c = texture2D(src, vUv).rgb;
  float a = texture2D(ao, vUv).r;
  c *= mix(mix(vec3(0.30, 0.22, 0.28), vec3(1.0), a), vec3(1.0), 0.12);
  c += texture2D(glow, vUv).rgb * 0.30;
  c = min(c, 0.70) + 0.30 * (1.0 - exp(-max(c - 0.70, 0.0) / 0.34));
  vec3 s = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float y = dot(s, vec3(0.299, 0.587, 0.114));
  s = mix(vec3(y), s, 1.08);
  s = mix(s, smoothstep(0.0, 1.0, s), 0.22);
  gl_FragColor = vec4(s + (grain(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;
