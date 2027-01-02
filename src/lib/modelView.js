// 用 three.js（MIT）把 MOD 的模型畫出來。只在打開 3D 預覽時載入
// 一張畫面分幾步：從光的方向畫深度（投影）→ 畫模型 → 從深度算縫隙陰影 → 亮部柔光 → 合成。光跟著鏡頭左右轉，轉到哪一面都看得清楚
import {
  BackSide, BufferAttribute, BufferGeometry, Box3, CircleGeometry, Color, CompressedTexture, DataTexture, DepthTexture, DoubleSide, HalfFloatType, LinearFilter, LinearMipmapLinearFilter,
  Matrix4, Mesh, NearestFilter, NoColorSpace, OrthographicCamera, PerspectiveCamera, PlaneGeometry, RepeatWrapping, Scene, ShaderMaterial, SRGBColorSpace, Texture, UnsignedIntType,
  Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { parseDds } from './dds.js';
import {
  AO_BLUR, AO_FRAG, BACK_FRAG, CAST_FRAG, CAST_VERT, FINAL_FRAG, FLOOR_FRAG, FLOOR_VERT, FRAG, GLOW_FRAG, LINE_FRAG, LINE_VERT, SCREEN_VERT, VERT,
} from './modelShaders.js';

const TINT = { skin: 0xf0d2c4, dark: 0x4a3f42, eye: 0x6f7f96 }; // MOD 沒附貼圖的臉、手與眉眼（electron/model3d.cjs 的 tidy）
const PLAIN = 0xb9bed0;
const SHADOW_SIZE = 4096;
const SHOT = [1280, 960]; // 預覽圖：4:3，和卡片的比例接近
const bytes = (d) => d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);

/** 遊戲的座標：星鐵、原神 Y 朝上；絕區零、終末地 Z 朝上、面向 -Y。都轉成 Y 朝上、面向鏡頭 */
export function upright(parts) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.position.length; i++) { const k = i % 3; const v = p.position[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const zUp = hi[2] - lo[2] > (hi[1] - lo[1]) * 1.3;
  // 遊戲是左手座標，左右要翻過來才不會像照鏡子
  return (a) => { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) { out[i] = -a[i]; out[i + 1] = zUp ? a[i + 2] : a[i + 1]; out[i + 2] = zUp ? -a[i + 1] : a[i + 2]; } return out; };
}

/**
 * 三角形的正反面和法線對齊：各遊戲、翻過左右之後方向不一定，反了的話光影和描邊都會裡外顛倒
 * @returns { index, smooth: 同一個位置的法線平均（描邊用，貼圖接縫才不會裂開） }
 */
export function orient(position, normal, index) {
  const face = new Float32Array(position.length);
  let agree = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
    const [ux, uy, uz] = [position[b] - position[a], position[b + 1] - position[a + 1], position[b + 2] - position[a + 2]];
    const [wx, wy, wz] = [position[c] - position[a], position[c + 1] - position[a + 1], position[c + 2] - position[a + 2]];
    const n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) face[p + k] += n[k];
    if (normal) agree += n[0] * (normal[a] + normal[b] + normal[c]) + n[1] * (normal[a + 1] + normal[b + 1] + normal[c + 1]) + n[2] * (normal[a + 2] + normal[b + 2] + normal[c + 2]);
  }
  // 沒有法線可以比：翻過左右之後三角形一定反了，直接翻回來
  const flip = normal ? agree < 0 : true;
  if (!normal) for (let i = 0; i < face.length; i++) face[i] = -face[i];
  let order = index;
  if (flip) { order = index.slice(); for (let i = 0; i < order.length; i += 3) { const t = order[i + 1]; order[i + 1] = order[i + 2]; order[i + 2] = t; } }
  const src = normal || face;
  const at = new Map();
  const smooth = new Float32Array(position.length);
  const ids = new Uint32Array(position.length / 3);
  for (let i = 0; i < ids.length; i++) {
    const key = `${Math.round(position[i * 3] * 2e4)},${Math.round(position[i * 3 + 1] * 2e4)},${Math.round(position[i * 3 + 2] * 2e4)}`;
    let first = at.get(key);
    if (first === undefined) { first = i; at.set(key, i); }
    ids[i] = first;
    for (let k = 0; k < 3; k++) smooth[first * 3 + k] += src[i * 3 + k];
  }
  for (let i = 0; i < ids.length; i++) {
    const f = ids[i] * 3;
    const l = Math.hypot(smooth[f], smooth[f + 1], smooth[f + 2]) || 1;
    if (ids[i] === i) { smooth[f] /= l; smooth[f + 1] /= l; smooth[f + 2] /= l; } else { smooth[i * 3] = smooth[f]; smooth[i * 3 + 1] = smooth[f + 1]; smooth[i * 3 + 2] = smooth[f + 2]; }
  }
  return { index: order, smooth };
}

/** 角色頭像 → 髮色：上面中間那一塊最多、又最鮮明的顏色 */
async function hairOf(bytes_) {
  try {
    const bmp = await createImageBitmap(new Blob([bytes_]));
    const c = document.createElement('canvas');
    c.width = 48; c.height = 48;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0, 48, 48);
    bmp.close();
    const d = g.getImageData(0, 0, 48, 48).data;
    const bins = new Map();
    for (let y = 3; y < 19; y++) {
      for (let x = 12; x < 36; x++) {
        const o = (y * 48 + x) * 4;
        if (d[o + 3] < 200) continue;
        const key = (d[o] >> 5) * 64 + (d[o + 1] >> 5) * 8 + (d[o + 2] >> 5);
        const b = bins.get(key) || [0, 0, 0, 0];
        b[0]++; b[1] += d[o]; b[2] += d[o + 1]; b[3] += d[o + 2];
        bins.set(key, b);
      }
    }
    const score = ([n, r, gr, b]) => { const [hi, lo] = [Math.max(r, gr, b) / n, Math.min(r, gr, b) / n]; return n * (0.5 + (hi - lo) / 160) * (hi < 45 ? 0.5 : 1); };
    const top = [...bins.values()].sort((a, b) => score(b) - score(a))[0];
    return top ? (Math.round(top[1] / top[0]) << 16) | (Math.round(top[2] / top[0]) << 8) | Math.round(top[3] / top[0]) : null;
  } catch { return null; }
}

/** 一路縮到 4 以下、每層大小都對的才能直接用；缺層的顯示卡會畫成黑的 */
function wholeChain(d) {
  const list = [];
  let [w, h] = [d.width, d.height];
  for (const m of d.mipmaps) { if (m.width !== w || m.height !== h || !m.data?.byteLength) return []; list.push(m); if (w === 1 && h === 1) break; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); }
  const last = list[list.length - 1];
  return last && last.width === 1 && last.height === 1 ? list : [];
}

/** 貼圖內容 → 顯示卡上的貼圖。壓縮貼圖多半沒附縮小版，縮小看會閃、有雜點：畫進一張新的、做好縮小版再用 */
async function textureOf(renderer, img, color, max) {
  let raw = null;
  let size = null;
  let full = [];
  let keep = false; // 原圖留著：近看用原圖、遠看用縮小版
  try {
    if (img.ext === 'dds') {
      const d = parseDds(img.data);
      if (!d) return null;
      size = [d.width, d.height];
      if (d.compressed) full = wholeChain(d);
      raw = d.compressed ? new CompressedTexture(d.mipmaps.slice(0, 1), d.width, d.height, d.format) : new DataTexture(d.mipmaps[0].data, d.width, d.height, d.format);
    } else {
      const bmp = await createImageBitmap(new Blob([bytes(img.data)]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      size = [bmp.width, bmp.height];
      raw = new Texture(bmp);
      raw.flipY = false;
    }
    raw.magFilter = LinearFilter;
    raw.minFilter = LinearFilter;
    raw.colorSpace = color ? SRGBColorSpace : NoColorSpace;
    raw.needsUpdate = true;
    // 自帶縮小版的壓縮貼圖：直接用，最清楚也最省記憶體
    if (full.length > 3 && Math.max(...size) <= max * 2) {
      const t = new CompressedTexture(full, size[0], size[1], raw.format);
      Object.assign(t, { magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, colorSpace: raw.colorSpace, anisotropy: renderer.capabilities.getMaxAnisotropy(), needsUpdate: true });
      return { texture: t, width: size[0], height: size[1], dispose: () => t.dispose() };
    }
    const k = Math.min(1, max / Math.max(...size));
    const target = new WebGLRenderTarget(Math.max(1, Math.round(size[0] * k)), Math.max(1, Math.round(size[1] * k)), {
      depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping,
      colorSpace: raw.colorSpace, anisotropy: renderer.capabilities.getMaxAnisotropy(),
    });
    const mat = new ShaderMaterial({ uniforms: { t: { value: raw } }, vertexShader: SCREEN_VERT, fragmentShader: 'uniform sampler2D t; varying vec2 vUv; void main() { gl_FragColor = texture2D(t, vUv); }', depthTest: false, depthWrite: false });
    const quad = new Mesh(new PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    renderer.setRenderTarget(target);
    renderer.render(quad, new OrthographicCamera());
    renderer.setRenderTarget(null);
    quad.geometry.dispose();
    mat.dispose();
    if (color && k < 1 && raw.isCompressedTexture && Math.max(...size) <= renderer.capabilities.maxTextureSize) {
      keep = true;
      Object.assign(raw, { wrapS: RepeatWrapping, wrapT: RepeatWrapping });
      const sharp = raw;
      return { texture: target.texture, sharp, width: target.width, height: target.height, dispose: () => { target.dispose(); sharp.dispose(); } };
    }
    return target;
  } catch (e) { console.warn('貼圖讀不懂：', e); return null; } finally { if (!keep) { raw?.image?.close?.(); raw?.dispose(); } }
}

/**
 * 只換圖片的 MOD：一張一張轉成看得到的圖（DDS 瀏覽器打不開，要靠顯示卡解）
 * @param onPicture({ name, url, width, height }) 做好一張就給一張；alive() 回 false 就停
 */
export async function showPictures(pictures, { fetchImage, onPicture, alive = () => true }) {
  const canvas = document.createElement('canvas');
  const renderer = new WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
  const mat = new ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: SCREEN_VERT, depthTest: false, fragmentShader: `uniform sampler2D t; varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(t, vec2(vUv.x, 1.0 - vUv.y)).rgb, 1.0);
  #include <colorspace_fragment>
}` });
  const quad = new Mesh(new PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  try {
    for (const p of pictures) {
      if (!alive()) return;
      let t = null;
      try { t = await textureOf(renderer, { ...p, data: await fetchImage(p.id) }, true, 1600); } catch (e) { console.warn('圖片拿不到：', e); }
      if (!t) continue;
      if (!alive()) { t.dispose(); return; }
      renderer.setSize(t.width, t.height, false);
      mat.uniforms.t.value = t.texture;
      renderer.render(quad, new OrthographicCamera());
      onPicture({ name: p.name, url: canvas.toDataURL('image/jpeg', 0.92), width: t.width, height: t.height });
      t.dispose();
    }
  } finally { quad.geometry.dispose(); mat.dispose(); renderer.dispose(); renderer.forceContextLoss(); }
}

/**
 * @param o { fetchImage(id) → 貼圖內容：model.images 只給 id 的時候用，同一張只拿一次；onTouch：使用者自己動了鏡頭（自動旋轉會停） }
 * @returns { dispose, shot() → JPEG data URL, reset, look(name), spin(on), load(model, { keep }) 換成另一個模型；keep = 角度不變 }
 */
export async function showModel(canvas, model, { fetchImage, onTouch } = {}) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  const density = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)); // 一般螢幕也多畫一點再縮小，邊緣比較細緻
  renderer.setPixelRatio(density);
  renderer.autoClear = true;
  const scene = new Scene();
  const camera = new PerspectiveCamera(26, 1, 0.01, 200);
  scene.add(camera);
  const pixel = { value: new Vector2(1, 1) };
  const shared = { pixel, sun: { value: new Vector3(0, 0, 1) }, shadowMap: { value: null }, shadowMatrix: { value: new Matrix4() }, shadowSpan: { value: new Vector2(1, 1) } };
  const back = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ vertexShader: SCREEN_VERT, fragmentShader: BACK_FRAG, depthTest: false, depthWrite: false }));
  back.frustumCulled = false;
  back.renderOrder = -10;
  scene.add(back);
  const floor = new Mesh(new CircleGeometry(1, 64), new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, vertexShader: FLOOR_VERT, fragmentShader: FLOOR_FRAG,
    uniforms: { shadowMap: shared.shadowMap, shadowMatrix: shared.shadowMatrix, shadowSpan: shared.shadowSpan, contact: { value: 3 } },
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -5;
  scene.add(floor);

  // ---- 分步畫的暫存畫面 ----
  const depthOf = (w, h) => { const d = new DepthTexture(w, h, UnsignedIntType); d.minFilter = NearestFilter; d.magFilter = NearestFilter; return d; };
  const casters = new Scene();
  const lamp = new OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  const shade = new WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthTexture: depthOf(SHADOW_SIZE, SHADOW_SIZE) });
  shared.shadowMap.value = shade.depthTexture;
  const half = { type: HalfFloatType, depthBuffer: false };
  const rt = { main: new WebGLRenderTarget(2, 2, { type: HalfFloatType, samples: 4, depthTexture: depthOf(2, 2) }), ao: new WebGLRenderTarget(2, 2, { depthBuffer: false }), ao2: new WebGLRenderTarget(2, 2, { depthBuffer: false }), glow: new WebGLRenderTarget(2, 2, half), glow2: new WebGLRenderTarget(2, 2, half) };
  const step = (fragmentShader, uniforms) => new ShaderMaterial({ vertexShader: SCREEN_VERT, fragmentShader, depthTest: false, depthWrite: false, uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])) });
  const steps = {
    ao: step(AO_FRAG, { depth: rt.main.depthTexture, unproject: camera.projectionMatrixInverse, project: camera.projectionMatrix, texel: new Vector2(), radius: 0.06 }),
    blur: step(AO_BLUR, { ao: rt.ao.texture, depth: rt.main.depthTexture, texel: new Vector2(), nearFar: new Vector2() }),
    glow: step(GLOW_FRAG, { src: rt.main.texture, dir: new Vector2(), cut: 0.85 }),
    final: step(FINAL_FRAG, { src: rt.main.texture, ao: rt.ao2.texture, glow: rt.glow.texture }),
  };
  const sheet = new Mesh(new PlaneGeometry(2, 2), steps.final);
  sheet.frustumCulled = false;
  const flatCam = new OrthographicCamera();
  const pass = (material, target) => { sheet.material = material; renderer.setRenderTarget(target); renderer.render(sheet, flatCam); };
  function resize(w, h) {
    rt.main.setSize(w, h);
    for (const k of ['ao', 'ao2']) rt[k].setSize(w, h);
    const [gw, gh] = [Math.max(1, w >> 2), Math.max(1, h >> 2)];
    for (const k of ['glow', 'glow2']) rt[k].setSize(gw, gh);
    steps.ao.uniforms.texel.value.set(1 / w, 1 / h);
    steps.blur.uniforms.texel.value.set(1 / w, 1 / h);
    steps.glowSize = [1 / gw, 1 / gh];
  }

  const kept = new Map(); // 貼圖 id → 做好的貼圖：切換造型時大多數是同一張
  let trash = [];
  let meshes = [];
  let size = new Vector3();
  let mid = new Vector3();
  let faceAt = null; // 臉的範圍：特寫對準這裡
  let gone = false;
  let turn3 = 0; // 只認最後一次 load
  let last = model;
  const forget = () => { for (const t of kept.values()) t?.dispose(); kept.clear(); };
  const alive = () => { if (renderer.getContext().isContextLost()) throw new Error('顯示卡忙不過來，3D 畫面中斷了，請關掉再打開'); };
  const clear = () => {
    scene.remove(...meshes);
    casters.clear();
    for (const x of trash) x.dispose();
    trash = [];
    meshes = [];
  };
  const material = (p, map, bump, mat, sharp) => {
    const defines = { ...(map && { MAP: 1 }), ...(bump && !p.face && { BUMP: 1 }), ...(mat && !p.face && { MAT: 1 }), ...(mat && p.maps && { [p.maps]: 1 }), ...(sharp && { SHARP: 1 }), ...(p.hair && { HAIR: 1 }), ...(p.cut && map && { CUT: 1 }), ...(p.face && { FACE: 1 }), ...(p.tint === 'eye' && { EYE: 1 }), ...(p.made && { MADE: 1 }), ...(p.tone !== undefined && { TONE: 1 }), ...(p.made?.painted && map && { PAINTED: 1 }) };
    return new ShaderMaterial({
      defines, side: DoubleSide, alphaToCoverage: Boolean(defines.CUT), vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { ...shared, map: { value: map }, bump: { value: bump }, mat: { value: mat }, ...(sharp && { fine: { value: sharp }, fineSize: { value: new Vector2(sharp.image.width, sharp.image.height) } }), ...(p.tone !== undefined && { tone: { value: new Color(p.tone) } }), tint: { value: new Color(p.color ?? TINT[p.made ? 'skin' : p.tint] ?? PLAIN) },
        ...(p.made && { eye: { value: new Vector4(p.made.x, p.made.y, p.made.w, p.made.h) }, iris: { value: p.made.iris ? new Vector4(p.made.iris.x, p.made.iris.y, p.made.iris.w, p.made.iris.h) : new Vector4() } }) },
    });
  };
  async function build(m) {
    const mine = ++turn3;
    last = m;
    alive();
    const colors = new Set(m.parts.map((p) => p.image));
    const list = [];
    // 圖很多的 MOD 一張只管一小塊，小一點看不出來；整套衣服塞在一兩張大圖裡的要夠大才清楚
    const many = colors.size;
    const wide = many > 24 ? 1024 : many > 6 ? 2048 : 4096;
    const rest = many > 24 ? 1024 : many > 3 ? 2048 : 4096;
    // 一張一張來：大貼圖解開後很占記憶體，同時做好幾張會爆
    for (let i = 0; i < m.images.length; i++) {
      const img = m.images[i];
      const key = `${img.id || `#${mine}:${i}`}|${colors.has(i)}`;
      if (!kept.has(key)) {
        let t = null;
        try { t = await textureOf(renderer, img.data ? img : { ...img, data: await fetchImage(img.id) }, colors.has(i), colors.has(i) ? wide : rest); } catch (e) { console.warn('貼圖拿不到：', e); }
        if (gone || mine !== turn3) { t?.dispose(); return false; }
        kept.set(key, t);
      }
      list.push(key);
    }
    for (const [k, t] of kept) if (!list.includes(k)) { t?.dispose(); kept.delete(k); }
    const hair = m.portrait ? await hairOf(m.portrait) : null;
    if (gone || mine !== turn3) return false;
    for (const p of m.parts) if (p.tint === 'hair' && hair !== null) p.color = hair;
    clear();
    const turn = upright(m.parts);
    for (const p of m.parts) {
      const position = turn(p.position);
      const normal = p.normal && turn(p.normal);
      const { index, smooth } = orient(position, normal, p.index);
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(position, 3));
      g.setAttribute('normal', new BufferAttribute(normal || smooth, 3));
      g.setAttribute('smoothN', new BufferAttribute(smooth, 3));
      if (p.uv) g.setAttribute('uv', new BufferAttribute(p.uv, 2));
      g.setIndex(new BufferAttribute(index, 1));
      const map = p.image >= 0 ? kept.get(list[p.image])?.texture || null : null;
      const sharp = map && !p.made ? kept.get(list[p.image]).sharp || null : null;
      const bump = map && p.bump >= 0 ? kept.get(list[p.bump])?.texture || null : null;
      const mat = map && p.mat >= 0 ? kept.get(list[p.mat])?.texture || null : null;
      const body = material(p, map, bump, mat, sharp);
      const cast = new ShaderMaterial({ defines: p.cut && map ? { CUT: 1 } : {}, side: DoubleSide, colorWrite: false, vertexShader: CAST_VERT, fragmentShader: CAST_FRAG, uniforms: { map: { value: map } } });
      casters.add(new Mesh(g, cast));
      trash.push(cast);
      meshes.push(new Mesh(g, body));
      trash.push(g, body);
      if (!p.cut && !p.made && index.length > 180) {
        const line = new ShaderMaterial({ defines: map ? { MAP: 1 } : {}, side: BackSide, vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: { map: { value: map }, tint: { value: new Color(p.color ?? TINT[p.tint] ?? PLAIN) }, pixel, width: { value: p.face ? 0.55 : 0.95 } } });
        meshes.push(new Mesh(g, line));
        trash.push(line);
      }
    }
    scene.add(...meshes);
    faceAt = null;
    m.parts.forEach((p, i) => {
      if (!p.face || p.index.length < 4500) return;
      const g = meshes.filter((x) => x.material.fragmentShader === FRAG)[i].geometry;
      g.computeBoundingBox();
      faceAt = g.boundingBox;
    });
    const box = new Box3();
    for (const x of meshes) box.expandByObject(x);
    size = box.getSize(new Vector3());
    mid = box.getCenter(new Vector3());
    floor.position.set(mid.x, box.min.y - size.y * 0.002, mid.z);
    floor.scale.setScalar(Math.max(0.3, size.y * 0.75));
    floor.material.uniforms.contact.value = (size.y * 0.75) / Math.max(0.1, Math.min(size.x * 0.34, size.y * 0.2));
    steps.ao.uniforms.radius.value = Math.max(size.y, size.x) * 0.032;
    floor.visible = size.y > size.x * 0.9; // 站著的才有地面；武器、配件沒有
    return true;
  }
  await build(model);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.zoomToCursor = true;
  controls.autoRotateSpeed = 1.6;
  let queued = 0;
  let drawn = 0;
  const spot = new Vector3();
  const light = () => {
    // 光在鏡頭左前上方，只跟著左右轉：低頭抬頭看的時候明暗不會跑
    spot.subVectors(camera.position, controls.target);
    const yaw = Math.atan2(spot.x, spot.z) - 0.62;
    const dir = new Vector3(Math.sin(yaw) * 0.78, 0.66, Math.cos(yaw) * 0.78).normalize();
    const r = size.length() * 0.52 + 0.01;
    lamp.position.copy(mid).addScaledVector(dir, r * 2);
    lamp.up.set(0, 1, 0);
    lamp.lookAt(mid);
    Object.assign(lamp, { left: -r, right: r, top: r, bottom: -r, near: r * 0.5, far: r * 3.5 });
    lamp.updateProjectionMatrix();
    lamp.updateMatrixWorld();
    shared.shadowMatrix.value.multiplyMatrices(lamp.projectionMatrix, lamp.matrixWorldInverse);
    shared.shadowSpan.value.set(1 / SHADOW_SIZE, (r * 2) / SHADOW_SIZE);
    camera.updateMatrixWorld();
    shared.sun.value.copy(dir).transformDirection(camera.matrixWorldInverse);
  };
  const draw = () => {
    light();
    renderer.setRenderTarget(shade);
    renderer.clear();
    renderer.render(casters, lamp);
    renderer.setRenderTarget(rt.main);
    renderer.render(scene, camera);
    steps.blur.uniforms.nearFar.value.set(camera.near, camera.far);
    pass(steps.ao, rt.ao);
    pass(steps.blur, rt.ao2);
    const g = steps.glow.uniforms;
    g.src.value = rt.main.texture; g.cut.value = 0.85; g.dir.value.set(steps.glowSize[0], 0);
    pass(steps.glow, rt.glow2);
    g.src.value = rt.glow2.texture; g.cut.value = 0; g.dir.value.set(0, steps.glowSize[1]);
    pass(steps.glow, rt.glow);
    pass(steps.final, null);
    drawn++;
  };
  const frame = () => {
    queued = 0;
    const moving = controls.update();
    draw();
    if (moving || controls.autoRotate) ask();
  };
  function ask() { if (!queued && !gone) queued = requestAnimationFrame(frame); } // 有動才畫，不一直吃顯示卡
  const tall = () => size.y > 1.1 && size.y > size.x * 0.9;
  /** @param name front | side | back | face（臉部特寫；不是站著的人就放大中間） */
  const look = (name = 'front') => {
    const close = name === 'face';
    const target = mid.clone();
    let [w, h] = [size.x, size.y];
    if (close && faceAt) { faceAt.getCenter(target); h = Math.max(0.3, (faceAt.max.y - faceAt.min.y) * 1.9); w = h; target.y += h * 0.06; } else if (close && tall()) { target.y = mid.y + size.y * 0.5 - size.y * 0.13; h = size.y * 0.3; w = h; } else if (close) { h *= 0.5; w *= 0.5; }
    if (name === 'side') w = size.z;
    const fov = (camera.fov * Math.PI) / 360;
    if (!close) target.y -= h * 0.035; // 下面留一點給按鈕列，腳才不會被擋住
    const far = Math.max(h / 2 / Math.tan(fov), w / 2 / Math.tan(fov) / camera.aspect) * (close ? 1.08 : 1.17) + (close ? size.z * 0.2 : (name === 'side' ? size.x : size.z) / 2);
    const a = { front: 0.2, side: Math.PI / 2, back: Math.PI + 0.2, face: 0.24 }[name] ?? 0.2;
    controls.target.copy(target);
    camera.position.set(target.x + Math.sin(a) * far, target.y + far * (close ? 0.02 : 0.05), target.z + Math.cos(a) * far);
    camera.near = Math.max(0.005, far / 200);
    camera.far = far * 20;
    controls.minDistance = Math.max(0.05, size.length() * 0.06);
    controls.maxDistance = size.length() * 6;
    camera.updateProjectionMatrix();
    controls.update();
    ask();
  };
  const fit = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    resize(Math.round(w * density), Math.round(h * density));
    pixel.value.set(2 / w, 2 / h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    ask();
  };
  controls.addEventListener('change', ask);
  controls.addEventListener('start', () => { controls.autoRotate = false; onTouch?.(); });
  // 顯示卡重置（睡眠、驅動更新）後貼圖都沒了：重做一次
  const back2 = () => { forget(); build(last).then((ok) => ok && ask()).catch((e) => console.warn('3D 畫面恢復失敗：', e)); };
  canvas.addEventListener('webglcontextrestored', back2);
  const ro = new ResizeObserver(fit);
  ro.observe(canvas);
  fit();
  look();
  draw();
  return {
    look,
    reset: () => look('front'),
    spin(on) { controls.autoRotate = on; ask(); },
    async load(next, { keep = false } = {}) { if (!keep) forget(); if (!await build(next)) return; if (keep) ask(); else { look(); } },
    /** 存成預覽圖：固定大小，不受視窗影響 */
    shot() {
      alive();
      const { clientWidth: w, clientHeight: h } = canvas;
      renderer.setPixelRatio(1);
      renderer.setSize(SHOT[0], SHOT[1], false);
      resize(SHOT[0] * 2, SHOT[1] * 2); // 畫兩倍大再縮，細節比較乾淨
      pixel.value.set((2 / SHOT[0]) * 0.9, (2 / SHOT[1]) * 0.9);
      camera.aspect = SHOT[0] / SHOT[1];
      camera.updateProjectionMatrix();
      draw();
      const url = canvas.toDataURL('image/jpeg', 0.92);
      alive(); // 畫到一半斷掉會存成空白圖
      renderer.setPixelRatio(density);
      if (w && h) fit();
      draw();
      return url;
    },
    stats: () => ({ drawn, textures: kept.size }),
    dispose() {
      gone = true;
      cancelAnimationFrame(queued);
      ro.disconnect();
      controls.dispose();
      clear();
      canvas.removeEventListener('webglcontextrestored', back2);
      forget();
      for (const x of [back, floor, sheet]) { x.geometry.dispose(); x.material.dispose(); }
      for (const k of ['ao', 'blur', 'glow', 'final']) steps[k].dispose();
      for (const x of [shade, ...Object.values(rt)]) { x.depthTexture?.dispose(); x.dispose(); }
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
