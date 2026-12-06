import * as THREE from './three.module.js';

/* ------------------------------------------------------------------ */
/* 基础工具                                                            */
/* ------------------------------------------------------------------ */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DOWN = new THREE.Vector3(0, -1, 0);

function hermite(keys, y) {
  let i = 0;
  while (i < keys.length - 2 && y > keys[i + 1][0]) i += 1;
  const k0 = keys[Math.max(0, i - 1)];
  const k1 = keys[i];
  const k2 = keys[i + 1];
  const k3 = keys[Math.min(keys.length - 1, i + 2)];
  const h = Math.max(1e-5, k2[0] - k1[0]);
  const t = clamp((y - k1[0]) / h, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  const out = [];
  for (let c = 1; c < k1.length; c += 1) {
    const p0 = k0[c], p1 = k1[c], p2 = k2[c], p3 = k3[c];
    const m1 = (p2 - p0) / Math.max(1e-5, k2[0] - k0[0]);
    const m2 = (p3 - p1) / Math.max(1e-5, k3[0] - k1[0]);
    out.push(
      (2 * t3 - 3 * t2 + 1) * p1 +
      (t3 - 2 * t2 + t) * h * m1 +
      (-2 * t3 + 3 * t2) * p2 +
      (t3 - t2) * h * m2
    );
  }
  return out;
}

function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function solidMat(hex, roughness = 0.5, opts = {}) {
  return new THREE.MeshPhysicalMaterial({
    color: hex,
    roughness,
    metalness: 0,
    clearcoat: 0.16,
    clearcoatRoughness: 0.6,
    ...opts,
  });
}

function quatFromDown(dir) {
  return new THREE.Quaternion().setFromUnitVectors(DOWN, dir.clone().normalize());
}

function paintY(geo, cTop, cBottom) {
  geo.computeBoundingBox();
  const { min, max } = geo.boundingBox;
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const a = new THREE.Color(cTop);
  const b = new THREE.Color(cBottom);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i += 1) {
    const t = clamp((pos.getY(i) - min.y) / Math.max(1e-5, max.y - min.y), 0, 1);
    tmp.copy(b).lerp(a, t);
    arr[i * 3] = tmp.r;
    arr[i * 3 + 1] = tmp.g;
    arr[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function limbMaterial(roughness = 0.62) {
  return new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness,
    metalness: 0,
    clearcoat: 0.08,
    clearcoatRoughness: 0.7,
  });
}

/* 带两节骨骼的平滑肢体 */
function buildSkinnedLimb({ length, boneAt, profile, colors, blend = 0.09, radial = 26, rows = 48 }) {
  const positions = [];
  const indices = [];
  const rings = rows + 1;
  for (let j = 0; j < rings; j += 1) {
    const d = (length * j) / rows;
    const r = Math.max(0.012, hermite(profile, d)[0]);
    for (let i = 0; i < radial; i += 1) {
      const a = (i / radial) * Math.PI * 2;
      positions.push(Math.sin(a) * r, -d, Math.cos(a) * r);
    }
  }
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < radial; i += 1) {
      const i2 = (i + 1) % radial;
      const a = j * radial + i;
      const b = j * radial + i2;
      const c = (j + 1) * radial + i;
      const dIdx = (j + 1) * radial + i2;
      indices.push(a, c, b, b, c, dIdx);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const cTop = new THREE.Color(colors[0]);
  const cMid = new THREE.Color(colors[1]);
  const cLow = new THREE.Color(colors[2]);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i += 1) {
    const d = -pos.getY(i);
    if (d <= boneAt) tmp.copy(cTop).lerp(cMid, clamp(d / boneAt, 0, 1));
    else tmp.copy(cMid).lerp(cLow, clamp((d - boneAt) / Math.max(0.001, length - boneAt), 0, 1));
    col[i * 3] = tmp.r;
    col[i * 3 + 1] = tmp.g;
    col[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const skIdx = new Uint16Array(pos.count * 4);
  const skW = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i += 1) {
    const d = -pos.getY(i);
    let w1 = 0;
    if (d >= boneAt + blend) w1 = 1;
    else if (d > boneAt - blend) w1 = smooth(boneAt - blend, boneAt + blend, d);
    skIdx[i * 4] = 0;
    skIdx[i * 4 + 1] = 1;
    skW[i * 4] = 1 - w1;
    skW[i * 4 + 1] = w1;
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skIdx, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skW, 4));

  const bone0 = new THREE.Bone();
  const bone1 = new THREE.Bone();
  bone1.position.set(0, -boneAt, 0);
  bone0.add(bone1);

  const mesh = new THREE.SkinnedMesh(geo, limbMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.add(bone0);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([bone0, bone1]));
  return { mesh, bone0, bone1 };
}

/* 沿曲线生成两端渐细的圆管，用于发束、眉毛、绳带 */
function taperedTube(points, r0, r1, { radial = 10, segments = 36, wobble = 0, squash = 1 } = {}) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segments, false);
  const positions = [];
  const indices = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = lerp(r0, r1, t) * (1 + wobble * Math.sin(t * Math.PI * 5));
    for (let j = 0; j < radial; j += 1) {
      const a = (j / radial) * Math.PI * 2;
      positions.push(
        p.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * r,
        p.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * r,
        p.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * r * squash
      );
    }
  }
  for (let i = 0; i < segments; i += 1) {
    for (let j = 0; j < radial; j += 1) {
      const j2 = (j + 1) % radial;
      const a = i * radial + j;
      const b = i * radial + j2;
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + j2;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------------ */
/* 纹理                                                                */
/* ------------------------------------------------------------------ */
function makeClothingTexture() {
  const [c, g] = canvas2d(1024, 1024);

  /* 外套：深炭黑 */
  const base = g.createLinearGradient(0, 0, 0, 1024);
  base.addColorStop(0, '#20232b');
  base.addColorStop(0.45, '#15171e');
  base.addColorStop(1, '#0e0f14');
  g.fillStyle = base;
  g.fillRect(0, 0, 1024, 1024);

  /* 外套上的暗灰兽纹 / 叶纹 */
  g.save();
  g.globalAlpha = 0.30;
  g.strokeStyle = '#8b909b';
  g.fillStyle = 'rgba(130,134,144,0.40)';
  g.lineCap = 'round';
  const motifs = [
    [70, 330, 1], [205, 610, -1], [18, 820, 1], [310, 220, -1],
    [740, 250, 1], [860, 610, -1], [680, 830, 1], [940, 400, -1],
  ];
  for (const [mx, my, dir] of motifs) {
    g.save();
    g.translate(mx, my);
    g.rotate(dir * 0.35);
    for (let i = 0; i < 5; i += 1) {
      g.beginPath();
      g.ellipse((i - 2) * 17, i * 10, 9, 24, -0.5, 0, Math.PI * 2);
      g.fill();
    }
    g.beginPath();
    g.moveTo(0, -72);
    g.bezierCurveTo(54, -28, 44, 62, -6, 102);
    g.lineWidth = 8;
    g.stroke();
    g.restore();
  }
  g.restore();

  /* 中间黑色 T 恤区域 */
  const tee = g.createLinearGradient(404, 0, 620, 0);
  tee.addColorStop(0, '#14161c');
  tee.addColorStop(0.5, '#22252d');
  tee.addColorStop(1, '#14161c');
  g.fillStyle = tee;
  g.fillRect(404, 90, 216, 934);

  /* T 恤细针织纹理 */
  g.save();
  g.globalAlpha = 0.18;
  g.strokeStyle = '#4b505b';
  g.lineWidth = 1;
  for (let x = 410; x < 618; x += 4) {
    g.beginPath();
    g.moveTo(x, 120);
    g.lineTo(x + 4, 1010);
    g.stroke();
  }
  g.restore();

  /* 外套与 T 恤的立体包边 */
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(396, 80, 10, 944);
  g.fillRect(618, 80, 10, 944);
  g.fillStyle = 'rgba(195,202,218,0.16)';
  g.fillRect(406, 80, 2, 944);
  g.fillRect(616, 80, 2, 944);

  /* 领口阴影 */
  const neckShade = g.createRadialGradient(512, 60, 10, 512, 80, 210);
  neckShade.addColorStop(0, 'rgba(0,0,0,0.9)');
  neckShade.addColorStop(0.45, 'rgba(0,0,0,0.45)');
  neckShade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = neckShade;
  g.fillRect(330, 0, 364, 260);

  /* 衣服下摆与褶皱 */
  g.strokeStyle = 'rgba(120,126,140,0.12)';
  g.lineWidth = 3;
  for (let i = 0; i < 8; i += 1) {
    const x = 420 + i * 26;
    g.beginPath();
    g.moveTo(x, 760);
    g.bezierCurveTo(x - 12, 830, x + 10, 910, x - 4, 1000);
    g.stroke();
  }

  /* 细微布料颗粒 */
  for (let i = 0; i < 18000; i += 1) {
    const x = Math.random() * 1024;
    const y = Math.random() * 1024;
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.013)' : 'rgba(0,0,0,0.04)';
    g.fillRect(x, y, 2, 1);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function makeIrisTexture() {
  const [c, g] = canvas2d(256, 256);
  g.translate(128, 128);

  g.fillStyle = '#25160f';
  g.beginPath();
  g.arc(0, 0, 122, 0, Math.PI * 2);
  g.fill();

  const iris = g.createRadialGradient(-22, -28, 8, 0, 0, 114);
  iris.addColorStop(0.00, '#a77b55');
  iris.addColorStop(0.30, '#7d5638');
  iris.addColorStop(0.64, '#5e3f2a');
  iris.addColorStop(0.88, '#402a1d');
  iris.addColorStop(1.00, '#2a1a12');
  g.fillStyle = iris;
  g.beginPath();
  g.arc(0, 0, 112, 0, Math.PI * 2);
  g.fill();

  g.globalAlpha = 0.24;
  g.strokeStyle = '#d8b58c';
  g.lineWidth = 1.6;
  for (let i = 0; i < 48; i += 1) {
    const a = (i / 48) * Math.PI * 2;
    const r0 = 62;
    const r1 = 108;
    g.beginPath();
    g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    g.lineTo(Math.cos(a + 0.025) * r1, Math.sin(a + 0.025) * r1);
    g.stroke();
  }
  g.globalAlpha = 1;

  const pupil = g.createRadialGradient(-10, -12, 3, 0, 0, 58);
  pupil.addColorStop(0, '#221712');
  pupil.addColorStop(0.58, '#0b0806');
  pupil.addColorStop(1, '#020202');
  g.fillStyle = pupil;
  g.beginPath();
  g.arc(0, 0, 56, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath();
  g.ellipse(-24, -28, 21, 16, -0.45, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.38)';
  g.beginPath();
  g.ellipse(25, 24, 9, 7, 0.3, 0, Math.PI * 2);
  g.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeMouthTexture() {
  const [c, g] = canvas2d(128, 128);
  const grad = g.createRadialGradient(58, 82, 4, 64, 64, 72);
  grad.addColorStop(0.00, '#7c3934');
  grad.addColorStop(0.34, '#5a211e');
  grad.addColorStop(0.74, '#330e0c');
  grad.addColorStop(1.00, '#170404');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const shade = g.createLinearGradient(0, 0, 0, 62);
  shade.addColorStop(0, 'rgba(0,0,0,0.58)');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = shade;
  g.fillRect(0, 0, 128, 62);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBlushTexture() {
  const [c, g] = canvas2d(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(230,124,112,0.42)');
  grad.addColorStop(0.55, 'rgba(230,124,112,0.20)');
  grad.addColorStop(1, 'rgba(230,124,112,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* 圆角矩形 */
function roundedRect(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function roundedRectPath(w, h, r) {
  const p = new THREE.Path();
  const x = -w / 2;
  const y = -h / 2;
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  p.quadraticCurveTo(x + w, y, x + w, y + r);
  p.lineTo(x + w, y + h - r);
  p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h);
  p.quadraticCurveTo(x, y + h, x, y + h - r);
  p.lineTo(x, y + r);
  p.quadraticCurveTo(x, y, x + r, y);
  return p;
}

/* ------------------------------------------------------------------ */
/* 身体轮廓                                                            */
/* ------------------------------------------------------------------ */
const TORSO = [
  [1.00, 0.410, 0.266, 0.006],
  [1.06, 0.424, 0.274, 0.008],
  [1.20, 0.424, 0.270, 0.008],
  [1.34, 0.416, 0.266, 0.007],
  [1.50, 0.426, 0.272, 0.006],
  [1.66, 0.446, 0.282, 0.005],
  [1.82, 0.468, 0.294, 0.004],
  [1.97, 0.502, 0.318, 0.003],
  [2.10, 0.552, 0.342, 0.002],
  [2.23, 0.612, 0.368, 0.001],
  [2.36, 0.662, 0.388, 0.000],
  [2.46, 0.678, 0.394, 0.000],
  [2.54, 0.642, 0.382, 0.000],
  [2.60, 0.505, 0.334, 0.000],
  [2.64, 0.330, 0.254, 0.000],
];

const HEAD = [
  [0.02, 0.160, 0.140, 0.000],
  [0.035, 0.236, 0.206, 0.000],
  [0.070, 0.300, 0.262, 0.004],
  [0.125, 0.378, 0.326, 0.009],
  [0.205, 0.446, 0.378, 0.014],
  [0.305, 0.492, 0.414, 0.018],
  [0.420, 0.520, 0.440, 0.019],
  [0.535, 0.528, 0.452, 0.017],
  [0.650, 0.518, 0.446, 0.012],
  [0.760, 0.500, 0.434, 0.006],
  [0.860, 0.460, 0.404, -0.001],
  [0.950, 0.402, 0.360, -0.007],
  [1.020, 0.324, 0.302, -0.011],
  [1.080, 0.222, 0.214, -0.013],
  [1.120, 0.104, 0.106, -0.014],
  [1.140, 0.000, 0.000, -0.014],
];

function profileRadius(keys, y) {
  return hermite(keys, y);
}

/* ------------------------------------------------------------------ */
/* 角色                                                                */
/* ------------------------------------------------------------------ */
export class GlassesGuy {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'glasses-guy';
    this.ready = true;
    this.hitMeshes = [];

    this.clothTex = makeClothingTexture();
    this.irisTex = makeIrisTexture();
    this.mouthTex = makeMouthTexture();
    this.blushTex = makeBlushTexture();

    this.skinMat = solidMat(0xf3cdb4, 0.62);
    this.skinDarkMat = solidMat(0xe5b598, 0.64);
    this.hairMat = new THREE.MeshStandardMaterial({
      color: 0x151317,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.hairMat2 = new THREE.MeshStandardMaterial({
      color: 0x1a171b,
      roughness: 0.94,
      metalness: 0.01,
    });
    this.frameMat = new THREE.MeshPhysicalMaterial({
      color: 0x0e0f11,
      roughness: 0.3,
      metalness: 0.12,
      clearcoat: 0.25,
      clearcoatRoughness: 0.3,
    });
    this.lensMat = new THREE.MeshPhysicalMaterial({
      color: 0xbfd3e6,
      roughness: 0.08,
      metalness: 0.0,
      transparent: true,
      opacity: 0.10,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shirtMat = new THREE.MeshPhysicalMaterial({
      map: this.clothTex,
      roughness: 0.9,
      metalness: 0.01,
      clearcoat: 0.02,
      clearcoatRoughness: 0.9,
      sheen: 0.12,
      sheenColor: new THREE.Color(0x5a606a),
      sheenRoughness: 0.9,
    });

    this._buildBody();
    this._buildHead();
    this._buildHair();
    this._buildGlasses();
    this._buildArms();
    this._buildLegs();
    this._buildHits();

    this.mouthOpen = 0;
    this.handPose = 0;
    this.blink = 0;
    this.blinkPhase = -1;
    this.nextBlink = 2.2 + Math.random() * 2.6;
    this.armCur = [V(-0.80, -0.72, 0.16), V(0.80, -0.72, 0.16)];
    this.baseBrowY = this.brows.map((b) => b.position.y);
  }

  /* ---------------- 躯干与衣服 ---------------- */
  _buildBody() {
    const NX = 136;
    const NY = 176;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let j = 0; j <= NY; j += 1) {
      const v = j / NY;
      const y = 1.0 + 1.64 * v;
      const [rx, rz, zoff] = profileRadius(TORSO, y);
      for (let i = 0; i <= NX; i += 1) {
        const u = i / NX;
        const theta = -Math.PI + u * Math.PI * 2;
        positions.push(rx * Math.sin(theta), y, rz * Math.cos(theta) + zoff);
        uvs.push(u, v);
      }
    }
    for (let j = 0; j < NY; j += 1) {
      for (let i = 0; i < NX; i += 1) {
        const a = j * (NX + 1) + i;
        const b = a + 1;
        const c = a + NX + 1;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const hip = new THREE.Bone();
    hip.position.set(0, 1.02, 0);
    const spine = new THREE.Bone();
    spine.position.set(0, 0.46, 0);
    hip.add(spine);
    const chest = new THREE.Bone();
    chest.position.set(0, 0.58, 0);
    spine.add(chest);
    const head = new THREE.Bone();
    head.position.set(0, 0.58, 0);
    chest.add(head);

    const bones = [hip, spine, chest];
    const heights = [1.02, 1.48, 2.06];
    const skinIndices = new Uint16Array((positions.length / 3) * 4);
    const skinWeights = new Float32Array((positions.length / 3) * 4);

    for (let i = 0; i < positions.length / 3; i += 1) {
      const y = positions[i * 3 + 1];
      let b0 = 0;
      if (y <= heights[0]) b0 = 0;
      else if (y >= heights[2]) b0 = 2;
      else {
        while (b0 < 1 && y > heights[b0 + 1]) b0 += 1;
      }
      let w = 0;
      let b1 = b0;
      if (b0 < 2 && y > heights[b0]) {
        b1 = b0 + 1;
        w = smooth(0, 1, (y - heights[b0]) / (heights[b1] - heights[b0]));
      }
      if (y >= heights[2]) {
        b0 = 2;
        b1 = 2;
        w = 0;
      }
      skinIndices[i * 4] = b0;
      skinIndices[i * 4 + 1] = b1;
      skinWeights[i * 4] = 1 - w;
      skinWeights[i * 4 + 1] = w;
    }

    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    this.body = new THREE.SkinnedMesh(geo, this.shirtMat);
    this.body.castShadow = true;
    this.body.receiveShadow = false;
    this.body.frustumCulled = false;
    this.body.add(hip);
    this.body.updateMatrixWorld(true);
    this.body.bind(new THREE.Skeleton(bones));

    this.root.add(this.body);
    this.hip = hip;
    this.spine = spine;
    this.chest = chest;
    this.head = head;

    /* 脖子 */
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.158, 0.176, 0.26, 24, 2), this.skinMat);
    neck.position.set(0, 0.535, 0);
    neck.castShadow = true;
    this.chest.add(neck);

    /* 领口 */
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.188, 0.026, 8, 34), solidMat(0x0a0b0e, 0.82));
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.492, 0.0);
    collar.scale.set(1.18, 0.92, 1);
    collar.castShadow = true;
    this.chest.add(collar);

    /* 参考照片里的米白色抽绳 */
    const cordMat = solidMat(0xdfd0ae, 0.78);
    for (const side of [-1, 1]) {
      const pts = [
        V(side * 0.155, 0.54, 0.22),
        V(side * 0.235, 0.46, 0.275),
        V(side * 0.195, 0.26, 0.322),
        V(side * 0.235, 0.04, 0.326),
        V(side * 0.205, -0.34, 0.30),
      ];
      const cord = new THREE.Mesh(taperedTube(pts, 0.0085, 0.0065, { radial: 7, segments: 40 }), cordMat);
      cord.castShadow = true;
      this.chest.add(cord);

      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.05, 8), solidMat(0xb6a884, 0.5));
      tip.position.set(side * 0.205, -0.365, 0.30);
      this.chest.add(tip);
    }
  }

  /* ---------------- 头、五官 ---------------- */
  _buildHead() {
    const NX = 96;
    const NY = 112;
    const positions = [];
    const uvs = [];
    const indices = [];

    for (let j = 0; j <= NY; j += 1) {
      const v = j / NY;
      const y = 0.02 + 1.12 * v;
      const [rx, rz, zoff] = profileRadius(HEAD, y);
      for (let i = 0; i <= NX; i += 1) {
        const u = i / NX;
        const theta = -Math.PI + u * Math.PI * 2;
        positions.push(rx * Math.sin(theta), y, rz * Math.cos(theta) + zoff);
        uvs.push(u, v);
      }
    }
    for (let j = 0; j < NY; j += 1) {
      for (let i = 0; i < NX; i += 1) {
        const a = j * (NX + 1) + i;
        const b = a + 1;
        const c = a + NX + 1;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    const headGeo = new THREE.BufferGeometry();
    headGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    headGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    headGeo.setIndex(indices);
    headGeo.computeVertexNormals();

    const headMesh = new THREE.Mesh(headGeo, this.skinMat);
    headMesh.castShadow = true;
    headMesh.receiveShadow = false;
    this.head.add(headMesh);

    /* 耳朵 */
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 16), this.skinMat);
      ear.scale.set(0.062, 0.098, 0.042);
      ear.position.set(side * 0.524, 0.492, 0.0);
      ear.rotation.y = side * 0.20;
      ear.castShadow = true;
      this.head.add(ear);

      const inner = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 12), this.skinDarkMat);
      inner.scale.set(0.028, 0.050, 0.014);
      inner.position.set(side * 0.547, 0.490, 0.008);
      inner.rotation.y = side * 0.2;
      this.head.add(inner);
    }

    /* 眼睛 */
    this.eyes = [];
    const scleraMat = solidMat(0xf8f4ec, 0.34);
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(side * 0.198, 0.560, 0.418);
      eye.rotation.y = side * 0.10;
      eye.rotation.x = -0.02;
      this.head.add(eye);

      const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), scleraMat);
      ball.scale.set(0.106, 0.091, 0.050);
      ball.castShadow = false;
      eye.add(ball);

      const iris = new THREE.Group();
      iris.position.z = 0.047;
      eye.add(iris);

      const discGeo = new THREE.CircleGeometry(0.068, 40);
      const dp = discGeo.attributes.position;
      for (let i = 0; i < dp.count; i += 1) {
        const x = dp.getX(i);
        const y = dp.getY(i);
        const r2 = (x * x + y * y) / (0.068 * 0.068);
        dp.setZ(i, 0.004 * Math.max(0, 1 - r2) + 0.0005);
      }
      discGeo.computeVertexNormals();
      const disc = new THREE.Mesh(
        discGeo,
        new THREE.MeshStandardMaterial({ map: this.irisTex, roughness: 0.34, metalness: 0 })
      );
      disc.renderOrder = 1;
      iris.add(disc);

      /* 上睫毛线 */
      const lashPts = [
        V(-0.100, 0.054, 0.054),
        V(-0.048, 0.080, 0.058),
        V(0.000, 0.087, 0.059),
        V(0.048, 0.080, 0.058),
        V(0.100, 0.054, 0.054),
      ];
      const lash = new THREE.Mesh(
        taperedTube(lashPts, 0.0055, 0.0045, { radial: 6, segments: 18 }),
        solidMat(0x2a1b16, 0.44)
      );
      lash.renderOrder = 2;
      eye.add(lash);

      this.eyes.push({ group: eye, iris, disc, side });
    }

    /* 眉毛 */
    this.brows = [];
    for (const side of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(side * 0.203, 0.692, 0.421);
      g.rotation.z = side * 0.02;
      const pts = [
        V(-0.112, 0.002, 0.005),
        V(-0.060, 0.014, 0.014),
        V(-0.008, 0.018, 0.018),
        V(0.048, 0.013, 0.015),
        V(0.108, -0.004, 0.005),
      ];
      const mesh = new THREE.Mesh(
        taperedTube(pts, 0.016, 0.005, { radial: 7, segments: 22 }),
        solidMat(0x2a1d18, 0.58)
      );
      mesh.castShadow = false;
      g.add(mesh);
      this.head.add(g);
      this.brows.push(g);
    }

    /* 鼻子 */
    const bridge = new THREE.Mesh(
      taperedTube(
        [V(0, 0.666, 0.428), V(0, 0.565, 0.466), V(0, 0.470, 0.498), V(0, 0.421, 0.512)],
        0.030, 0.044,
        { radial: 9, segments: 20 }
      ),
      this.skinDarkMat
    );
    bridge.castShadow = true;
    this.head.add(bridge);

    const tip = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), this.skinMat);
    tip.scale.set(0.082, 0.058, 0.064);
    tip.position.set(0, 0.402, 0.518);
    tip.castShadow = true;
    this.head.add(tip);

    for (const side of [-1, 1]) {
      const nostril = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), solidMat(0xa8745c, 0.7));
      nostril.scale.set(0.016, 0.008, 0.011);
      nostril.position.set(side * 0.037, 0.380, 0.552);
      this.head.add(nostril);
    }

    /* 嘴 */
    this.mouthGroup = new THREE.Group();
    this.mouthGroup.position.set(0, 0.302, 0.442);
    this.head.add(this.mouthGroup);

    const smilePts = [];
    const halfW = 0.168;
    for (let i = 0; i <= 22; i += 1) {
      const t = i / 22;
      const x = -halfW + 2 * halfW * t;
      const nx = x / halfW;
      smilePts.push(V(x, 0.004 - 0.008 * nx * nx, -0.022 * nx * nx + 0.002));
    }
    this.seamMat = new THREE.MeshStandardMaterial({
      color: 0x7c4b43,
      roughness: 0.62,
      transparent: true,
    });
    const seam = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(smilePts), 56, 0.0036, 7, false),
      this.seamMat
    );
    this.mouthGroup.add(seam);
    this.seam = seam;

    const upperMat = new THREE.MeshStandardMaterial({
      color: 0xb4746a,
      roughness: 0.62,
      transparent: true,
    });
    const lowerMat = new THREE.MeshStandardMaterial({
      color: 0xc08578,
      roughness: 0.6,
      transparent: true,
    });
    this.upperLipMat = upperMat;
    this.lowerLipMat = lowerMat;

    const upperPts = [];
    const lowerPts = [];
    for (let i = 0; i <= 22; i += 1) {
      const t = i / 22;
      const x = -0.152 + 0.304 * t;
      const nx = x / 0.152;
      const yUp = 0.007 + 0.003 * nx * nx;
      const yLow = -0.025 + 0.006 * nx * nx;
      const z = -0.022 * nx * nx + 0.004;
      upperPts.push(V(x, yUp, z));
      lowerPts.push(V(x, yLow, z + 0.003));
    }
    const upper = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(upperPts), 50, 0.0046, 7, false),
      upperMat
    );
    const lower = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lowerPts), 50, 0.0076, 8, false),
      lowerMat
    );
    this.mouthGroup.add(upper);
    this.mouthGroup.add(lower);
    this.upperLip = upper;
    this.lowerLip = lower;

    const openGroup = new THREE.Group();
    openGroup.position.y = 0.002;
    this.mouthGroup.add(openGroup);
    this.openGroup = openGroup;

    const RX = 0.166;
    const RY = 0.112;
    const CY = -0.084;
    const CURVE_X = 0.042;
    const CURVE_Y = 0.022;

    const circle = new THREE.CircleGeometry(1, 56);
    const cp = circle.attributes.position;
    for (let i = 0; i < cp.count; i += 1) {
      const x = cp.getX(i) * RX;
      const y = cp.getY(i) * RY + CY;
      const z = -CURVE_X * (x / RX) ** 2 - CURVE_Y * ((y - CY) / RY) ** 2;
      cp.setXYZ(i, x, y, z);
    }
    circle.computeVertexNormals();
    const cavity = new THREE.Mesh(
      circle,
      new THREE.MeshBasicMaterial({ map: this.mouthTex, toneMapped: true })
    );
    cavity.renderOrder = 3;
    openGroup.add(cavity);

    const lipPts = [];
    for (let i = 0; i <= 72; i += 1) {
      const a = (i / 72) * Math.PI * 2;
      const x = Math.cos(a) * RX;
      const y = CY + Math.sin(a) * RY;
      const z = -CURVE_X * Math.cos(a) ** 2 - CURVE_Y * Math.sin(a) ** 2 + 0.002;
      lipPts.push(V(x, y, z));
    }
    this.lipRingMat = new THREE.MeshStandardMaterial({
      color: 0xb2766b,
      roughness: 0.58,
      transparent: true,
      opacity: 0,
    });
    const lipRing = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lipPts, true), 80, 0.0085, 7, true),
      this.lipRingMat
    );
    lipRing.renderOrder = 4;
    openGroup.add(lipRing);

    const teethPts = [];
    for (let i = 0; i <= 26; i += 1) {
      const a = Math.PI * (0.18 + 0.64 * (i / 26));
      const x = Math.cos(a) * (RX - 0.024);
      const y = CY + Math.sin(a) * (RY - 0.014);
      const z = -CURVE_X * Math.cos(a) ** 2 - CURVE_Y * Math.sin(a) ** 2 + 0.007;
      teethPts.push(V(x, y, z));
    }
    this.teethMat = new THREE.MeshStandardMaterial({
      color: 0xfff3df,
      roughness: 0.3,
      transparent: true,
      opacity: 0,
    });
    const teeth = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(teethPts), 40, 0.0105, 7, false),
      this.teethMat
    );
    teeth.renderOrder = 5;
    openGroup.add(teeth);
    this.teeth = teeth;

    this.tongueMat = new THREE.MeshStandardMaterial({ color: 0x9a4640, roughness: 0.55 });
    const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 14), this.tongueMat);
    tongue.scale.set(0.058, 0.028, 0.022);
    tongue.position.set(0, CY - 0.048, -0.020);
    tongue.renderOrder = 5;
    openGroup.add(tongue);
    this.tongue = tongue;

    openGroup.scale.y = 0.08;
    openGroup.visible = false;

    /* 腮红 */
    this.blushMat = new THREE.MeshBasicMaterial({
      map: this.blushTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    for (const side of [-1, 1]) {
      const blush = new THREE.Mesh(new THREE.PlaneGeometry(0.165, 0.105), this.blushMat);
      blush.position.set(side * 0.312, 0.392, 0.418);
      blush.rotation.y = side * 0.33;
      this.head.add(blush);
    }
  }

  /* ---------------- 头发 ---------------- */
  _buildHair() {
    const thetaSeg = 96;
    const phiSeg = 30;
    const positions = [];
    const indices = [];
    const cy = 0.58;
    const rx = 0.556;
    const ry = 0.604;
    const rz = 0.505;

    const phiMax = (theta) =>
      1.62 - 0.32 * Math.cos(theta) + 0.02 * Math.sin(theta) * Math.sin(theta)
      + 0.010 * Math.sin(theta * 8);

    for (let i = 0; i <= thetaSeg; i += 1) {
      const theta = (i / thetaSeg) * Math.PI * 2;
      const max = phiMax(theta);
      for (let j = 0; j <= phiSeg; j += 1) {
        const phi = (j / phiSeg) * max;
        const wob = 1 + 0.010 * Math.sin(theta * 7 + phi * 3);
        positions.push(
          Math.sin(phi) * Math.sin(theta) * rx * wob,
          cy + Math.cos(phi) * ry * wob,
          Math.sin(phi) * Math.cos(theta) * rz * wob
        );
      }
    }
    for (let i = 0; i < thetaSeg; i += 1) {
      for (let j = 0; j < phiSeg; j += 1) {
        const a = i * (phiSeg + 1) + j;
        const b = (i + 1) * (phiSeg + 1) + j;
        const c = a + 1;
        const d = b + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    const capGeo = new THREE.BufferGeometry();
    capGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    capGeo.setIndex(indices);
    capGeo.computeVertexNormals();
    const cap = new THREE.Mesh(
      capGeo,
      new THREE.MeshStandardMaterial({
        color: 0x100e12,
        roughness: 0.94,
        metalness: 0.01,
        side: THREE.DoubleSide,
      })
    );
    cap.castShadow = true;
    this.head.add(cap);

    /* 发际线卷边，遮住发帽的薄边 */
    const rimPts = [];
    for (let i = 0; i <= thetaSeg; i += 1) {
      const theta = (i / thetaSeg) * Math.PI * 2;
      const phi = phiMax(theta);
      rimPts.push(V(
        Math.sin(phi) * Math.sin(theta) * rx * 1.004,
        cy + Math.cos(phi) * ry * 1.004,
        Math.sin(phi) * Math.cos(theta) * rz * 1.004
      ));
    }
    const rim = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPts, true), 150, 0.016, 7, true),
      this.hairMat2
    );
    rim.castShadow = true;
    this.head.add(rim);

    const addLock = (pts, r0, r1, mat = this.hairMat, radial = 10, segments = 30, squash = 1) => {
      const m = new THREE.Mesh(
        taperedTube(pts, r0, r1, { radial, segments, wobble: 0.035, squash }),
        mat
      );
      m.castShadow = true;
      this.head.add(m);
      return m;
    };

    /* 覆盖额头的斜刘海 */
    addLock([
      V(0.208, 1.045, 0.242),
      V(0.278, 0.950, 0.420),
      V(0.318, 0.846, 0.502),
      V(0.334, 0.766, 0.482),
      V(0.334, 0.748, 0.452),
    ], 0.086, 0.014, this.hairMat, 11, 32, 0.68);
    addLock([
      V(0.140, 1.078, 0.196),
      V(0.198, 0.964, 0.418),
      V(0.216, 0.842, 0.520),
      V(0.206, 0.752, 0.512),
      V(0.186, 0.764, 0.474),
    ], 0.080, 0.012, this.hairMat2, 10, 32, 0.66);
    addLock([
      V(0.088, 1.090, 0.170),
      V(0.060, 0.968, 0.412),
      V(0.022, 0.848, 0.526),
      V(-0.018, 0.754, 0.516),
      V(-0.058, 0.752, 0.478),
    ], 0.074, 0.012, this.hairMat, 10, 32, 0.66);
    addLock([
      V(0.042, 1.100, 0.152),
      V(-0.040, 0.988, 0.402),
      V(-0.140, 0.868, 0.514),
      V(-0.230, 0.780, 0.500),
      V(-0.298, 0.742, 0.452),
    ], 0.080, 0.012, this.hairMat2, 10, 32, 0.64);
    addLock([
      V(-0.030, 1.092, 0.150),
      V(-0.140, 0.980, 0.390),
      V(-0.268, 0.870, 0.480),
      V(-0.358, 0.790, 0.444),
      V(-0.396, 0.752, 0.396),
    ], 0.072, 0.010, this.hairMat, 9, 30, 0.7);
    addLock([
      V(0.116, 1.085, 0.182),
      V(0.126, 0.970, 0.430),
      V(0.100, 0.850, 0.534),
      V(0.086, 0.744, 0.522),
      V(0.076, 0.772, 0.484),
    ], 0.052, 0.008, this.hairMat2, 8, 30, 0.6);

    /* 两侧外扩的鬓发 */
    addLock([
      V(-0.060, 1.080, 0.100),
      V(-0.190, 0.996, 0.300),
      V(-0.352, 0.902, 0.400),
      V(-0.460, 0.802, 0.362),
    ], 0.092, 0.010, this.hairMat, 10, 30, 0.82);
    addLock([
      V(0.060, 1.080, 0.100),
      V(0.190, 0.996, 0.300),
      V(0.354, 0.904, 0.402),
      V(0.456, 0.808, 0.366),
    ], 0.092, 0.010, this.hairMat, 10, 30, 0.82);

    /* 两侧鬓角 */
    for (const side of [-1, 1]) {
      addLock([
        V(side * 0.375, 0.982, 0.148),
        V(side * 0.485, 0.845, 0.305),
        V(side * 0.516, 0.700, 0.310),
        V(side * 0.508, 0.612, 0.244),
      ], 0.074, 0.010, this.hairMat, 10, 28);
    }

    /* 顶部发流：贴着发帽向后梳，避免出现尖角 */
    addLock([
      V(0.020, 1.140, 0.080),
      V(-0.040, 1.180, 0.010),
      V(-0.140, 1.190, -0.100),
      V(-0.250, 1.130, -0.190),
    ], 0.080, 0.012, this.hairMat, 10, 28, 0.9);
    addLock([
      V(0.120, 1.130, 0.030),
      V(0.200, 1.170, -0.060),
      V(0.300, 1.120, -0.150),
      V(0.390, 1.030, -0.210),
    ], 0.060, 0.008, this.hairMat2, 9, 26, 0.9);

    /* 后脑勺发束，增加从侧面看的体积 */
    for (const side of [-1, 1]) {
      addLock([
        V(side * 0.050, 1.110, -0.150),
        V(side * 0.190, 1.078, -0.340),
        V(side * 0.330, 0.938, -0.450),
        V(side * 0.405, 0.720, -0.438),
        V(side * 0.420, 0.510, -0.390),
      ], 0.092, 0.008, this.hairMat, 10, 30);
    }

    /* 几根贴着头顶的碎发 */
    const strandMat = solidMat(0x161315, 0.85);
    const flyaways = [
      [V(-0.050, 1.158, 0.060), V(-0.140, 1.202, 0.020), V(-0.238, 1.198, -0.050)],
      [V(0.060, 1.168, 0.020), V(0.170, 1.208, -0.030), V(0.268, 1.188, -0.110)],
      [V(-0.180, 1.138, -0.080), V(-0.280, 1.178, -0.140), V(-0.358, 1.148, -0.220)],
    ];
    for (const pts of flyaways) {
      const m = new THREE.Mesh(
        taperedTube(pts, 0.012, 0.002, { radial: 6, segments: 16, squash: 0.8 }),
        strandMat
      );
      this.head.add(m);
    }
  }

  /* ---------------- 黑框眼镜 ---------------- */
  _buildGlasses() {
    const centerY = 0.556;
    for (const side of [-1, 1]) {
      const cx = side * 0.198;
      const frameShape = roundedRect(0.322, 0.232, 0.058);
      frameShape.holes.push(roundedRectPath(0.300, 0.210, 0.047));
      const frameGeo = new THREE.ExtrudeGeometry(frameShape, {
        depth: 0.018,
        bevelEnabled: true,
        bevelThickness: 0.0032,
        bevelSize: 0.0032,
        bevelSegments: 2,
        steps: 1,
      });
      const frame = new THREE.Mesh(frameGeo, this.frameMat);
      frame.position.set(cx, centerY, 0.494);
      frame.castShadow = true;
      this.head.add(frame);

      const lensGeo = new THREE.ShapeGeometry(roundedRect(0.298, 0.208, 0.046));
      const lens = new THREE.Mesh(lensGeo, this.lensMat);
      lens.position.set(cx, centerY, 0.504);
      lens.renderOrder = 4;
      this.head.add(lens);

      const glint = new THREE.Mesh(
        new THREE.PlaneGeometry(0.045, 0.120),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.10,
          depthWrite: false,
        })
      );
      glint.position.set(cx - side * 0.055, centerY + 0.006, 0.511);
      glint.rotation.z = side * 0.50;
      glint.renderOrder = 5;
      this.head.add(glint);

      /* 镜腿 */
      const templePts = [
        V(side * 0.360, centerY + 0.010, 0.485),
        V(side * 0.440, centerY + 0.010, 0.350),
        V(side * 0.505, centerY - 0.010, 0.115),
        V(side * 0.505, centerY - 0.060, -0.090),
      ];
      const temple = new THREE.Mesh(
        taperedTube(templePts, 0.009, 0.007, { radial: 7, segments: 20 }),
        this.frameMat
      );
      temple.castShadow = true;
      this.head.add(temple);

      const hinge = new THREE.Mesh(
        new THREE.BoxGeometry(0.024, 0.036, 0.026),
        this.frameMat
      );
      hinge.position.set(side * 0.362, centerY + 0.006, 0.494);
      this.head.add(hinge);
    }

    const bridge = new THREE.Mesh(
      taperedTube(
        [V(-0.055, 0.565, 0.514), V(0, 0.582, 0.526), V(0.055, 0.565, 0.514)],
        0.0125, 0.0125,
        { radial: 8, segments: 12 }
      ),
      this.frameMat
    );
    bridge.castShadow = true;
    this.head.add(bridge);
  }

  /* ---------------- 手臂 ---------------- */
  _buildArms() {
    this.arms = [];
    const L1 = 0.62;
    const L2 = 0.58;
    const profile = [
      [0.00, 0.070],
      [0.025, 0.102],
      [0.080, 0.124],
      [0.170, 0.120],
      [0.300, 0.110],
      [0.470, 0.092],
      [0.560, 0.086],
      [0.620, 0.084],
      [0.690, 0.086],
      [0.790, 0.090],
      [0.930, 0.078],
      [1.070, 0.066],
      [1.180, 0.058],
    ];
    const sleeveMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a1c22,
      roughness: 0.9,
      metalness: 0.01,
      sheen: 0.15,
      sheenColor: new THREE.Color(0x5c626c),
      sheenRoughness: 0.9,
    });
    const handMat = this.skinMat;

    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.635, 0.44, 0.015);
      this.chest.add(shoulder);

      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.140, 0.124, 0.355, 22, 3, false),
        sleeveMat
      );
      sleeve.position.y = -0.178;
      sleeve.castShadow = true;
      shoulder.add(sleeve);

      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), sleeveMat);
      shoulderCap.scale.set(0.145, 0.118, 0.136);
      shoulderCap.position.y = -0.004;
      shoulderCap.castShadow = true;
      shoulder.add(shoulderCap);

      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.123, 0.012, 7, 22), sleeveMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.y = -0.352;
      shoulder.add(cuff);

      const limb = buildSkinnedLimb({
        length: L1 + L2,
        boneAt: L1,
        profile,
        colors: [0xeec2a4, 0xf3cdb2, 0xf6d4bc],
        blend: 0.09,
      });
      shoulder.add(limb.mesh);

      const hand = new THREE.Group();
      hand.position.y = -L2;
      limb.bone1.add(hand);

      const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), handMat);
      palm.scale.set(0.112, 0.132, 0.054);
      palm.position.y = -0.082;
      palm.castShadow = true;
      hand.add(palm);

      const fingers = [];
      const base = [-0.070, -0.024, 0.024, 0.070];
      for (let f = 0; f < 4; f += 1) {
        const fg = new THREE.Group();
        fg.position.set(base[f], -0.158, 0);
        const cap = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, 0.068, 6, 12), handMat);
        cap.position.y = -0.050;
        cap.castShadow = true;
        fg.add(cap);
        fg.userData.spread = (f - 1.5) * 0.15;
        fg.rotation.z = fg.userData.spread;
        hand.add(fg);
        fingers.push(fg);
      }

      const thumb = new THREE.Group();
      thumb.position.set(side * 0.090, -0.112, 0.020);
      const thumbCap = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.060, 6, 12), handMat);
      thumbCap.position.y = -0.044;
      thumbCap.castShadow = true;
      thumb.add(thumbCap);
      thumb.rotation.z = side * 0.52;
      hand.add(thumb);

      this.arms.push({
        side,
        shoulder,
        limb,
        hand,
        fingers,
        thumb,
        L1,
        L2,
        S: shoulder.position.clone(),
        pole: V(side * 0.58, -1.0, -0.20).normalize(),
      });
    }
  }

  /* ---------------- 腿与白鞋 ---------------- */
  _buildLegs() {
    this.legs = [];
    const THIGH = 0.52;
    const SHIN = 0.50;
    const profile = [
      [0.00, 0.105],
      [0.035, 0.152],
      [0.120, 0.162],
      [0.280, 0.148],
      [0.440, 0.126],
      [0.520, 0.118],
      [0.580, 0.120],
      [0.700, 0.132],
      [0.840, 0.112],
      [0.960, 0.082],
      [1.020, 0.074],
    ];

    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.272, 1.08, 0);
      hip.rotation.z = side * 0.025;
      this.root.add(hip);

      const limb = buildSkinnedLimb({
        length: THIGH + SHIN,
        boneAt: THIGH,
        profile,
        colors: [0x1a1b20, 0x202127, 0x16171b],
        blend: 0.09,
        radial: 24,
      });
      limb.mesh.material.roughness = 0.86;
      hip.add(limb.mesh);

      const foot = new THREE.Group();
      foot.position.y = -SHIN + 0.02;
      foot.rotation.y = side * 0.045;
      limb.bone1.add(foot);

      const soleMat = solidMat(0xd5d6d2, 0.82);
      const shoeMat = solidMat(0xf2f1ed, 0.7);
      const shoeDark = solidMat(0x7b7f82, 0.72);

      const sole = new THREE.Mesh(new THREE.SphereGeometry(1, 26, 18), soleMat);
      sole.scale.set(0.158, 0.052, 0.298);
      sole.position.set(0, -0.030, 0.105);
      sole.castShadow = true;
      foot.add(sole);

      const upper = new THREE.Mesh(new THREE.SphereGeometry(1, 26, 18), shoeMat);
      upper.scale.set(0.143, 0.094, 0.232);
      upper.position.set(0, 0.038, 0.072);
      upper.castShadow = true;
      foot.add(upper);

      const toe = new THREE.Mesh(new THREE.SphereGeometry(1, 26, 18), shoeMat);
      toe.scale.set(0.140, 0.068, 0.118);
      toe.position.set(0, 0.015, 0.216);
      toe.castShadow = true;
      foot.add(toe);

      const heel = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), shoeMat);
      heel.scale.set(0.128, 0.082, 0.095);
      heel.position.set(0, 0.044, -0.065);
      heel.castShadow = true;
      foot.add(heel);

      for (let i = 0; i < 3; i += 1) {
        const lace = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.012, 0.017), shoeDark);
        lace.position.set(0, 0.094 - i * 0.011, -0.010 + i * 0.062);
        lace.rotation.x = 0.18;
        foot.add(lace);
      }

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.035, 0.155), shoeDark);
      stripe.position.set(side * 0.137, 0.030, 0.120);
      stripe.rotation.y = side * 0.03;
      foot.add(stripe);

      this.legs.push({
        side,
        hip,
        limb,
        foot,
        baseHipZ: side * 0.025,
        baseFootY: side * 0.045,
        THIGH,
        SHIN,
      });
    }
  }

  /* ---------------- 交互判定 ---------------- */
  _buildHits() {
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const add = (part, x, y, z, r) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), mat);
      m.position.set(x, y, z);
      m.userData.part = part;
      this.root.add(m);
      this.hitMeshes.push(m);
    };
    add('head', 0, 3.24, 0.12, 0.58);
    add('belly', 0, 1.86, 0.31, 0.52);
    add('footL', -0.30, 0.11, 0.18, 0.24);
    add('footR', 0.30, 0.11, 0.18, 0.24);
  }

  /* ---------------- 手臂 IK ---------------- */
  _solveArm(arm, target, handPose) {
    const S = arm.S;
    const L1 = arm.L1;
    const L2 = arm.L2;
    const delta = target.clone().sub(S);
    let d = delta.length();
    const maxD = L1 + L2 - 0.006;
    const minD = Math.abs(L1 - L2) + 0.08;
    d = clamp(d, minD, maxD);
    const u = delta.normalize();

    const cosA = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const A = Math.acos(cosA);

    let perp = arm.pole.clone().sub(u.clone().multiplyScalar(arm.pole.dot(u)));
    if (perp.lengthSq() < 1e-5) perp = V(0, 0, -1);
    perp.normalize();

    const upperDir = u.clone().multiplyScalar(Math.cos(A)).add(perp.multiplyScalar(Math.sin(A))).normalize();
    const elbowPos = S.clone().add(upperDir.clone().multiplyScalar(L1));
    let lowerDir = target.clone().sub(elbowPos);
    if (lowerDir.lengthSq() < 1e-6) lowerDir = upperDir.clone();
    lowerDir.normalize();

    const qUpper = quatFromDown(upperDir);
    arm.shoulder.quaternion.copy(qUpper);

    const lowerLocal = lowerDir.clone().applyQuaternion(qUpper.clone().invert()).normalize();
    arm.limb.bone1.quaternion.copy(quatFromDown(lowerLocal));

    const idleYaw = -arm.side * 1.40;
    const bellyYaw = arm.side * 0.22;
    arm.hand.rotation.set(
      0.08 * handPose,
      idleYaw * (1 - handPose) + bellyYaw * handPose,
      0.06 * handPose * arm.side
    );
    const spread = 0.08 + 0.28 * handPose;
    for (const fg of arm.fingers) {
      fg.rotation.z = fg.userData.spread * spread * arm.side;
    }
    arm.thumb.rotation.z = arm.side * (0.52 + 0.10 * handPose);
  }

  /* ---------------- 逐帧更新 ---------------- */
  update(dt, t, input) {
    const gaze = input.gaze || { x: 0, y: 0 };
    const action = input.action || null;
    let laughW = 0, danceW = 0, petW = 0, pokeW = 0, tickleW = 0;
    let at = 0;

    if (action) {
      at = Math.max(0, action.at || 0);
      const dur = Math.max(0.3, action.duration || 1);
      if (action.type === 'laugh') laughW = smooth(0, 0.16, at) * (1 - smooth(dur - 0.5, dur, at));
      else if (action.type === 'dance') danceW = smooth(0, 0.22, at) * (1 - smooth(dur - 0.55, dur, at));
      else if (action.type === 'pet') petW = smooth(0, 0.10, at) * (1 - smooth(dur - 0.55, dur, at));
      else if (action.type === 'poke') pokeW = smooth(0, 0.04, at) * (1 - smooth(dur - 0.6, dur, at));
      else if (action.type === 'tickle') tickleW = smooth(0, 0.04, at) * (1 - smooth(dur - 0.3, at));
    }

    const speaking = !!input.speaking;
    const breath = Math.sin(t * 1.52);
    let rootY = 0;
    let rootX = 0;
    let sx = 1;
    let sy = 1;

    let hipX = 0;
    let hipZ = 0.006 * Math.sin(t * 0.72);
    let spineX = 0.008 + 0.005 * Math.sin(t * 1.18 + 0.5);
    let spineZ = 0;
    let chestX = 0.004 * Math.sin(t * 1.35);
    let chestZ = 0;
    let chestScaleX = 1 + 0.005 * breath;
    let chestScaleY = 1 + 0.003 * breath;
    let chestScaleZ = 1 + 0.007 * breath;
    let headX = 0.011 * Math.sin(t * 1.24) - gaze.y * 0.028;
    let headY = gaze.x * 0.125;
    let headZ = -gaze.x * 0.024;
    let mouth = speaking ? clamp((input.mouth - 0.08) / 0.95, 0, 1) : 0;
    let squint = 0;
    let wide = 0;
    let browLift = 0;
    let handPoseT = 0;

    const idleL = V(-0.80, -0.72 + 0.006 * Math.sin(t * 1.2), 0.16 + 0.008 * Math.sin(t * 1.05 + 1));
    const idleR = V(0.80, -0.72 + 0.006 * Math.sin(t * 1.2 + 2), 0.16 + 0.008 * Math.sin(t * 1.05));
    const targetL = idleL.clone();
    const targetR = idleR.clone();
    const legAction = [
      { hipX: 0, hipZ: 0, knee: 0, footX: 0 },
      { hipX: 0, hipZ: 0, knee: 0, footX: 0 },
    ];

    if (speaking) {
      rootY += 0.003 * Math.abs(Math.sin(t * 6.0));
      hipZ += 0.010;
      headX += 0.020 * Math.sin(t * 6.8);
      headY += 0.016 * Math.sin(t * 3.0);
      browLift += 0.022;
    }
    if (input.recording) {
      hipZ += 0.022;
      headX += 0.024;
      headZ += 0.016;
      browLift += 0.034;
    }

    if (laughW > 0) {
      const beat = Math.abs(Math.sin(at * 6.6));
      const wob = Math.sin(at * 6.6 + 0.4);
      rootY += 0.034 * laughW * beat;
      sy *= 1 - 0.016 * laughW + 0.008 * laughW * Math.sin(at * 13.2);
      sx *= 1 + 0.007 * laughW;
      hipX -= 0.008 * laughW;
      spineX -= 0.030 * laughW;
      chestX -= 0.045 * laughW;
      chestZ += 0.022 * laughW * wob;
      headX -= 0.050 * laughW + 0.020 * laughW * wob;
      headZ += 0.024 * laughW * Math.sin(at * 6.6 + 0.8);
      chestScaleX += 0.011 * laughW * Math.sin(at * 13.2);
      mouth = Math.max(mouth, 0.96 * laughW + 0.025 * Math.sin(at * 21) * laughW);
      squint = Math.max(squint, 0.74 * laughW);
      browLift += 0.020 * laughW;
      handPoseT = Math.max(handPoseT, laughW);
      targetL.lerp(V(-0.300, -0.315 + 0.012 * Math.sin(at * 6.6), 0.462), laughW);
      targetR.lerp(V(0.300, -0.315 + 0.012 * Math.sin(at * 6.6 + 1.4), 0.462), laughW);
      const knee = 0.10 * laughW;
      legAction[0].knee += knee;
      legAction[1].knee += knee;
    }

    if (danceW > 0) {
      const phase = at * 2 * Math.PI * 1.78;
      const s = Math.sin(phase);
      const s2 = Math.sin(phase * 2);
      rootY += 0.040 * danceW * Math.abs(s);
      rootX += 0.045 * danceW * s;
      hipZ += 0.075 * danceW * s;
      spineZ -= 0.042 * danceW * s;
      chestZ += 0.052 * danceW * Math.sin(phase + 0.42);
      headZ -= 0.055 * danceW * s;
      headY += 0.14 * danceW * Math.sin(phase * 0.5);
      headX += 0.022 * danceW * Math.abs(s);
      sy *= 1 + 0.009 * danceW * s2;
      sx *= 1 - 0.005 * danceW * s2;
      browLift += 0.012 * danceW;
      handPoseT = Math.max(handPoseT, 0.40 * danceW);
      targetL.lerp(V(-1.02, 0.10 + 0.32 * s, 0.34 + 0.05 * Math.cos(phase)), danceW);
      targetR.lerp(V(1.02, 0.10 - 0.32 * s, 0.34 - 0.05 * Math.cos(phase)), danceW);
      const liftL = Math.max(0, s) * danceW;
      const liftR = Math.max(0, -s) * danceW;
      legAction[0].hipX += -0.28 * liftL;
      legAction[0].knee += 0.52 * liftL;
      legAction[0].footX += -0.20 * liftL;
      legAction[1].hipX += -0.28 * liftR;
      legAction[1].knee += 0.52 * liftR;
      legAction[1].footX += -0.20 * liftR;
      legAction[0].hipZ += 0.018 * danceW * s;
      legAction[1].hipZ += 0.018 * danceW * s;
    }

    if (petW > 0) {
      const side = action.side || 1;
      headZ += side * 0.17 * petW;
      headX += 0.065 * petW;
      chestZ -= side * 0.023 * petW;
      hipZ -= side * 0.014 * petW;
      rootY += 0.005 * petW * Math.sin(t * 9.0);
      squint = Math.max(squint, 0.44 * petW);
      browLift += 0.012 * petW;
    }

    if (pokeW > 0) {
      const pulse = Math.sin(at * 18);
      sy *= 1 - 0.050 * pokeW + 0.022 * pokeW * pulse;
      sx *= 1 + 0.024 * pokeW - 0.008 * pokeW * pulse;
      headX += 0.100 * pokeW;
      chestX += 0.050 * pokeW;
      mouth = Math.max(mouth, 0.36 * pokeW);
      wide = Math.max(wide, 0.38 * pokeW);
      browLift += 0.040 * pokeW;
      targetL.lerp(V(-1.00, -0.60, 0.12), pokeW * 0.7);
      targetR.lerp(V(1.00, -0.60, 0.12), pokeW * 0.7);
    }

    if (tickleW > 0) {
      const wig = Math.sin(t * 19.0);
      rootY += 0.020 * tickleW * Math.abs(wig);
      hipZ += 0.050 * tickleW * wig;
      headZ += 0.045 * tickleW * Math.sin(t * 16.5);
      mouth = Math.max(mouth, 0.82 * tickleW);
      squint = Math.max(squint, 0.52 * tickleW);
      browLift += 0.028 * tickleW;
      handPoseT = Math.max(handPoseT, 0.22 * tickleW);
      targetL.lerp(V(-1.02, -0.26 + 0.13 * Math.sin(t * 18), 0.32), tickleW);
      targetR.lerp(V(1.02, -0.26 + 0.13 * Math.sin(t * 18 + 2), 0.32), tickleW);
      const kickL = Math.max(0, Math.sin(t * 16.5)) * tickleW;
      const kickR = Math.max(0, Math.sin(t * 16.5 + 2.2)) * tickleW;
      legAction[0].hipX += -0.32 * kickL;
      legAction[0].knee += 0.45 * kickL;
      legAction[0].footX += -0.16 * kickL;
      legAction[1].hipX += -0.32 * kickR;
      legAction[1].knee += 0.45 * kickR;
      legAction[1].footX += -0.16 * kickR;
    }

    /* 眨眼 */
    if (laughW < 0.25) {
      this.nextBlink -= dt;
      if (this.nextBlink <= 0) {
        this.blinkPhase = 0;
        this.nextBlink = 2.6 + Math.random() * 3.6;
      }
    }
    if (this.blinkPhase >= 0) {
      this.blinkPhase += dt;
      const k = this.blinkPhase / 0.17;
      if (k >= 1) {
        this.blinkPhase = -1;
        this.blink = 0;
      } else {
        this.blink = Math.sin(Math.PI * k);
      }
    }

    /* 姿态应用 */
    this.root.position.set(rootX, rootY, 0);
    this.root.scale.set(sx, sy, sx);

    this.hip.rotation.set(hipX, 0, hipZ);
    this.spine.rotation.set(spineX, 0, spineZ);
    this.chest.rotation.set(chestX, 0, chestZ);
    this.chest.scale.set(chestScaleX, chestScaleY, chestScaleZ);
    this.head.rotation.set(headX, headY, headZ);

    /* 手臂 */
    handPoseT = clamp(handPoseT, 0, 1);
    this.handPose = damp(this.handPose, handPoseT, 10, dt);
    const follow = 1 - Math.exp(-12 * dt);
    this.armCur[0].lerp(targetL, follow);
    this.armCur[1].lerp(targetR, follow);
    for (let i = 0; i < 2; i += 1) {
      this._solveArm(this.arms[i], this.armCur[i], this.handPose);
    }

    /* 腿 */
    for (let i = 0; i < 2; i += 1) {
      const leg = this.legs[i];
      const A = legAction[i];
      const baseZ = i === 0 ? 0.025 : -0.025;
      leg.hip.rotation.x = damp(leg.hip.rotation.x, A.hipX, 18, dt);
      leg.hip.rotation.z = damp(leg.hip.rotation.z, baseZ + A.hipZ, 12, dt);
      leg.limb.bone1.rotation.x = damp(leg.limb.bone1.rotation.x, A.knee, 18, dt);
      leg.foot.rotation.x = damp(leg.foot.rotation.x, A.footX - A.hipX - A.knee, 18, dt);
    }

    /* 眼睛与眉毛 */
    const eyeScaleY = Math.max(0.07, (1 - 0.90 * this.blink) * (1 - 0.48 * squint));
    const eyeScaleX = 1 + 0.06 * wide - 0.03 * squint;
    for (const eye of this.eyes) {
      eye.group.scale.set(eyeScaleX, eyeScaleY, 1);
      eye.iris.position.x = gaze.x * 0.0075;
      eye.iris.position.y = gaze.y * 0.0055;
      eye.group.rotation.z = -eye.side * 0.018 + eye.side * squint * 0.10;
    }
    for (let i = 0; i < this.brows.length; i += 1) {
      const b = this.brows[i];
      b.position.y = this.baseBrowY[i] + browLift;
      b.rotation.z = (i === 0 ? -1 : 1) * (0.035 + 0.02 * wide);
    }
    this.blushMat.opacity = clamp(0.65 + 0.25 * laughW + 0.22 * petW + 0.15 * tickleW, 0, 1);

    /* 嘴 */
    this.mouthOpen = damp(this.mouthOpen, clamp(mouth, 0, 1), 24, dt);
    const mo = this.mouthOpen;
    this.openGroup.visible = mo > 0.03;
    this.openGroup.scale.y = 0.08 + 0.94 * mo;
    const closed = clamp(1 - mo * 5, 0, 1);
    this.seamMat.opacity = closed;
    this.upperLipMat.opacity = closed;
    this.lowerLipMat.opacity = closed;
    this.lipRingMat.opacity = smooth(0.04, 0.30, mo);
    this.teethMat.opacity = smooth(0.32, 0.78, mo);
    this.teeth.visible = mo > 0.30;
    this.tongue.visible = mo > 0.20;
    this.tongue.scale.set(0.078, 0.036 * (0.62 + 0.38 * mo), 0.028);
  }
}

export function createGlassesGuy() {
  return new GlassesGuy();
}

