// 用 three.js（MIT）把 MOD 的模型畫出來。只在打開 3D 預覽時載入
import {
  BufferAttribute, BufferGeometry, Box3, CompressedTexture, DataTexture, DirectionalLight, DoubleSide, HemisphereLight, LinearFilter, LinearMipmapLinearFilter,
  Mesh, MeshLambertMaterial, PerspectiveCamera, RepeatWrapping, Scene, SRGBColorSpace, Texture, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { parseDds } from './dds.js';

const BG = 0x20242e;
const TINT = { skin: 0xf0d2c4, dark: 0x4a3f42 }; // MOD 沒附貼圖的臉、手與眉眼（electron/model3d.cjs 的 tidy）
const bytes = (d) => d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);

async function textureOf(img) {
  let t = null;
  try {
    if (img.ext === 'dds') {
      const d = parseDds(img.data);
      if (!d) return null;
      t = d.compressed ? new CompressedTexture(d.mipmaps, d.width, d.height, d.format) : new DataTexture(d.mipmaps[0].data, d.width, d.height, d.format);
      t.magFilter = LinearFilter;
      t.minFilter = d.compressed && d.mipmaps.length > 1 ? LinearMipmapLinearFilter : LinearFilter;
    } else {
      const bmp = await createImageBitmap(new Blob([bytes(img.data)]), { resizeWidth: 1024, resizeQuality: 'medium' });
      t = new Texture(bmp);
      t.flipY = false;
    }
    t.colorSpace = SRGBColorSpace;
    t.wrapS = RepeatWrapping;
    t.wrapT = RepeatWrapping;
    t.needsUpdate = true;
  } catch (e) { console.warn('貼圖讀不懂：', e); t?.dispose(); return null; }
  return t;
}

/** 遊戲的座標：星鐵、原神 Y 朝上；絕區零 Z 朝上、面向 -Y。都轉成 Y 朝上、面向鏡頭 */
export function upright(parts) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.position.length; i++) { const k = i % 3; const v = p.position[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const zUp = hi[2] - lo[2] > (hi[1] - lo[1]) * 1.3;
  // 遊戲是左手座標，左右要翻過來才不會像照鏡子
  return (a) => { const out = new Float32Array(a.length); for (let i = 0; i < a.length; i += 3) { out[i] = -a[i]; out[i + 1] = zUp ? a[i + 2] : a[i + 1]; out[i + 2] = zUp ? -a[i + 1] : a[i + 2]; } return out; };
}

/** @returns { dispose, shot() → JPEG data URL, reset, load(model, { keep }) 換成另一個模型；keep = 角度不變 } */
export async function showModel(canvas, model) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(BG);
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.01, 200);
  scene.add(new HemisphereLight(0xffffff, 0x8a8fa5, 2.4));
  const sun = new DirectionalLight(0xffffff, 1.3);
  camera.add(sun);
  sun.position.set(0.6, 1, 1);
  scene.add(camera);
  let trash = [];
  let meshes = [];
  let size = new Vector3();
  let mid = new Vector3();
  let gone = false;
  const clear = () => {
    scene.remove(...meshes);
    for (const x of trash) { x.image?.close?.(); x.dispose(); }
    trash = [];
    meshes = [];
  };
  const build = async (m3) => {
    const textures = await Promise.all(m3.images.map(textureOf));
    if (gone) { for (const t of textures) { t?.image?.close?.(); t?.dispose(); } return; }
    clear();
    fill(m3, textures);
  };
  function fill(m3, textures) {
    const turn = upright(m3.parts);
    trash = [...textures.filter(Boolean)];
    for (const p of m3.parts) {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(turn(p.position), 3));
      if (p.uv) g.setAttribute('uv', new BufferAttribute(p.uv, 2));
      g.setIndex(new BufferAttribute(p.index, 1));
      if (p.normal) g.setAttribute('normal', new BufferAttribute(turn(p.normal), 3)); else g.computeVertexNormals();
      const map = p.image >= 0 ? textures[p.image] : null;
      const m = new MeshLambertMaterial({ side: DoubleSide, map, color: map ? 0xffffff : TINT[p.tint] || 0xb9bed0 });
      meshes.push(new Mesh(g, m));
      trash.push(g, m);
    }
    scene.add(...meshes);
    const box = new Box3();
    for (const m of meshes) box.expandByObject(m);
    size = box.getSize(new Vector3());
    mid = box.getCenter(new Vector3());
  }
  await build(model);
  const controls = new OrbitControls(camera, canvas);
  let queued = 0;
  const draw = () => { queued = 0; renderer.render(scene, camera); };
  const ask = () => { if (!queued) queued = requestAnimationFrame(draw); }; // 有動才畫，不一直吃顯示卡
  const reset = () => {
    const fov = (camera.fov * Math.PI) / 360;
    const far = Math.max(size.y / 2 / Math.tan(fov), size.x / 2 / Math.tan(fov) / camera.aspect) * 1.12 + size.z / 2;
    controls.target.copy(mid);
    camera.position.set(mid.x + far * 0.22, mid.y + far * 0.04, mid.z + far);
    camera.near = far / 100;
    camera.far = far * 20;
    camera.updateProjectionMatrix();
    controls.update();
    ask();
  };
  const fit = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    ask();
  };
  controls.addEventListener('change', ask);
  const ro = new ResizeObserver(fit);
  ro.observe(canvas);
  fit();
  reset();
  return {
    reset,
    async load(next, { keep = false } = {}) { await build(next); if (gone) return; if (keep) ask(); else reset(); },
    shot() { draw(); return canvas.toDataURL('image/jpeg', 0.9); },
    dispose() {
      gone = true;
      cancelAnimationFrame(queued);
      ro.disconnect();
      controls.dispose();
      clear();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
