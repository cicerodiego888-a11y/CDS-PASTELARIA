'use strict';

/**
 * Gerador do CDSinho 3D — CDS Sistemas.
 *
 * Sem Blender disponível no ambiente, o personagem é modelado
 * proceduralmente: primitivas paramétricas (esfera/cápsula/caixa)
 * montadas em um esqueleto humanoide com skinning rígido por osso,
 * malhas faciais articuladas e 4 clipes de animação (idle, waiting,
 * success, error). Saída: frontend/assets/cdsinho/model/cdsinho.glb
 *
 * Uso:  node tools/cdsinho/gerar-cdsinho-glb.js
 */

const fs = require('fs');
const path = require('path');

// ---------- Shims Node para three.js r128 + GLTFExporter ----------
global.self = global;
global.window = global;
if (typeof global.FileReader === 'undefined') {
  global.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        if (this.onloadend) this.onloadend();
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = 'data:application/octet-stream;base64,' + Buffer.from(buf).toString('base64');
        if (this.onloadend) this.onloadend();
      });
    }
  };
}

const THREE = require('../../frontend/lib/three/three.min.js');
global.THREE = THREE;
require('./GLTFExporter.js'); // registra THREE.GLTFExporter

const SAIDA = path.join(__dirname, '../../frontend/assets/cdsinho/model/cdsinho.glb');

// ---------- Geometria ----------

function paint(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function transformGeo(geo, px, py, pz, sx, sy, sz, rx, ry, rz) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0));
  m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz));
  geo.applyMatrix4(m);
  return geo;
}

function sphere(r, sx, sy, sz, cx, cy, cz, hex, seg = 20) {
  const g = new THREE.SphereGeometry(r, seg, Math.max(10, seg - 4));
  transformGeo(g, cx, cy, cz, sx, sy, sz);
  return paint(g, hex);
}

function capsule(r, len, cx, cy, cz, hex, radial = 14) {
  // cilindro + 2 hemisférios => cápsula
  const cyl = new THREE.CylinderGeometry(r, r, len, radial, 1, false);
  const capT = new THREE.SphereGeometry(r, radial, Math.max(8, radial - 4), 0, Math.PI * 2, 0, Math.PI / 2);
  const capB = new THREE.SphereGeometry(r, radial, Math.max(8, radial - 4), 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  transformGeo(cyl, cx, cy, cz);
  transformGeo(capT, cx, cy + len / 2, cz);
  transformGeo(capB, cx, cy - len / 2, cz);
  return paint(mergeGeoms([cyl, capT, capB]), hex);
}

function box(w, h, d, cx, cy, cz, hex, rx, ry, rz) {
  const g = new THREE.BoxGeometry(w, h, d);
  transformGeo(g, cx, cy, cz, 1, 1, 1, rx, ry, rz);
  return paint(g, hex);
}

function mergeGeoms(geos) {
  // merge indexado simples (position/normal/color)
  let vCount = 0, iCount = 0;
  const parts = geos.map((g) => {
    const gg = g.index ? g.toNonIndexed() : g;
    vCount += gg.attributes.position.count;
    return gg;
  });
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const col = new Float32Array(vCount * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

// ---------- Cores ----------
const CORES = {
  pele: 0xf2c49b, peleSombra: 0xe0aa7d, cabelo: 0x191512, polo: 0xf6c400,
  gravata: 0x141414, suspensorio: 0x141414, bermuda: 0x41679c, tenis: 0xf7f7f7,
  sola: 0xd8d8d8, olho: 0x4a2f1b, brilho: 0xffffff, sobrancelha: 0x241a12,
  boca: 0xa8433a, letras: 0x1c1c1c
};

// ---------- Esqueleto ----------
const OSSOS = [
  // [nome, pai, posLocal]
  ['Hips', null, [0, 0.56, 0]],
  ['Spine', 'Hips', [0, 0.10, 0]],
  ['Chest', 'Spine', [0, 0.13, 0]],
  ['Neck', 'Chest', [0, 0.12, 0]],
  ['Head', 'Neck', [0, 0.11, 0]],
  ['ShoulderL', 'Chest', [-0.16, 0.09, 0]],
  ['UpperArmL', 'ShoulderL', [-0.065, -0.11, 0]],
  ['ForearmL', 'UpperArmL', [-0.02, -0.14, 0]],
  ['HandL', 'ForearmL', [-0.01, -0.12, 0]],
  ['ShoulderR', 'Chest', [0.16, 0.09, 0]],
  ['UpperArmR', 'ShoulderR', [0.065, -0.11, 0]],
  ['ForearmR', 'UpperArmR', [0.02, -0.14, 0]],
  ['HandR', 'ForearmR', [0.01, -0.12, 0]],
  ['ThighL', 'Hips', [-0.095, -0.04, 0]],
  ['ShinL', 'ThighL', [0, -0.20, 0]],
  ['FootL', 'ShinL', [0, -0.20, 0]],
  ['ThighR', 'Hips', [0.095, -0.04, 0]],
  ['ShinR', 'ThighR', [0, -0.20, 0]],
  ['FootR', 'ShinR', [0, -0.20, 0]]
];
const ossoIndex = {};
OSSOS.forEach((o, i) => { ossoIndex[o[0]] = i; });

// ---------- Malhas esqueléticas (parte -> osso) ----------
const PARTES = [
  // cabeça / rosto base
  ['cabeca', 'Head', [sphere(0.150, 0.96, 1.06, 0.98, 0, 1.105, 0.005, CORES.pele)]],
  ['orelhas', 'Head', [
    sphere(0.020, 0.55, 1, 0.75, -0.143, 1.095, 0.0, CORES.pele),
    sphere(0.020, 0.55, 1, 0.75, 0.143, 1.095, 0.0, CORES.pele)
  ]],
  ['cabelo', 'Head', [sphere(0.158, 1.0, 0.72, 1.03, 0, 1.165, -0.028, CORES.cabelo, 24)]],
  ['franja', 'Head', [sphere(0.152, 1.0, 0.5, 0.9, 0, 1.19, 0.075, CORES.cabelo, 20)]], // franja sobre a testa
  ['pescoco', 'Neck', [capsule(0.048, 0.07, 0, 0.93, 0, CORES.pele)]],
  // tronco / roupa
  ['tronco', 'Chest', [capsule(0.132, 0.16, 0, 0.785, 0, CORES.polo, 18)]],
  ['barriga', 'Spine', [sphere(0.125, 1.05, 0.9, 0.95, 0, 0.665, 0.005, CORES.polo, 18)]],
  ['bermuda', 'Hips', [sphere(0.155, 1.32, 0.80, 1.0, 0, 0.50, 0.005, CORES.bermuda, 20)]],
  // braços
  ['bracoSupL', 'UpperArmL', [capsule(0.052, 0.07, -0.235, 0.80, 0, CORES.polo)]],
  ['bracoSupR', 'UpperArmR', [capsule(0.052, 0.07, 0.235, 0.80, 0, CORES.polo)]],
  ['antebracoL', 'ForearmL', [capsule(0.041, 0.085, -0.25, 0.665, 0, CORES.pele)]],
  ['antebracoR', 'ForearmR', [capsule(0.041, 0.085, 0.25, 0.665, 0, CORES.pele)]],
  ['maoL', 'HandL', [sphere(0.05, 0.85, 1.15, 0.5, -0.255, 0.55, 0.008, CORES.pele),
                  sphere(0.016, 1, 1.2, 0.8, -0.285, 0.575, 0.03, CORES.pele)]],
  ['maoR', 'HandR', [sphere(0.05, 0.85, 1.15, 0.5, 0.255, 0.55, 0.008, CORES.pele),
                  sphere(0.016, 1, 1.2, 0.8, 0.285, 0.575, 0.03, CORES.pele)]],
  // pernas
  ['pernaL', 'ShinL', [capsule(0.048, 0.15, -0.095, 0.27, 0, CORES.pele)]],
  ['pernaR', 'ShinR', [capsule(0.048, 0.15, 0.095, 0.27, 0, CORES.pele)]],
  ['tenisL', 'FootL', [
    box(0.095, 0.055, 0.16, -0.095, 0.05, 0.05, CORES.tenis),
    sphere(0.048, 1, 0.72, 1.15, -0.095, 0.042, 0.125, CORES.tenis),
    box(0.098, 0.018, 0.17, -0.095, 0.016, 0.05, CORES.sola)
  ]],
  ['tenisR', 'FootR', [
    box(0.095, 0.055, 0.16, 0.095, 0.05, 0.05, CORES.tenis),
    sphere(0.048, 1, 0.72, 1.15, 0.095, 0.042, 0.125, CORES.tenis),
    box(0.098, 0.018, 0.17, 0.095, 0.016, 0.05, CORES.sola)
  ]]
];

// ---------- Malhas rígidas filhas de joints (rosto, letras, detalhes) ----------
function meshDe(geo, nome, pai) {
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.55, metalness: 0.05
  }));
  m.name = nome;
  pai.add(m);
  return m;
}

function partesRigidas(headBone, chestBone, neckBone) {
  // rosto — filhas do osso Head (herdam animação da cabeça)
  meshDe(sphere(0.024, 1, 1.18, 0.72, -0.058, 1.118, 0.150, CORES.olho), 'EyeL', headBone);
  meshDe(sphere(0.024, 1, 1.18, 0.72, 0.058, 1.118, 0.150, CORES.olho), 'EyeR', headBone);
  meshDe(sphere(0.0075, 1, 1, 1, -0.051, 1.128, 0.168, CORES.brilho), 'EyeHiL', headBone);
  meshDe(sphere(0.0075, 1, 1, 1, 0.065, 1.128, 0.168, CORES.brilho), 'EyeHiR', headBone);
  meshDe(box(0.038, 0.010, 0.014, -0.058, 1.152, 0.150, CORES.sobrancelha), 'BrowL', headBone);
  meshDe(box(0.038, 0.010, 0.014, 0.058, 1.152, 0.150, CORES.sobrancelha), 'BrowR', headBone);
  meshDe(sphere(0.013, 0.85, 1.05, 0.9, 0, 1.088, 0.170, CORES.peleSombra), 'Nose', headBone);
  meshDe(sphere(0.030, 1.45, 0.55, 0.55, 0, 1.022, 0.150, CORES.boca), 'Mouth', headBone);

  // letras CDS no peito — filhas do osso Chest
  const letras = [];
  const L = CORES.letras, y = 0.868, z = 0.128;
  // C
  letras.push(box(0.009, 0.044, 0.010, -0.048, y, z, L));
  letras.push(box(0.032, 0.009, 0.010, -0.034, y + 0.0175, z, L));
  letras.push(box(0.032, 0.009, 0.010, -0.034, y - 0.0175, z, L));
  // D
  letras.push(box(0.009, 0.044, 0.010, -0.004, y, z, L));
  letras.push(box(0.034, 0.009, 0.010, 0.012, y + 0.0175, z, L));
  letras.push(box(0.034, 0.009, 0.010, 0.012, y - 0.0175, z, L));
  letras.push(box(0.009, 0.020, 0.010, 0.029, y + 0.012, z, L));
  letras.push(box(0.009, 0.020, 0.010, 0.029, y - 0.012, z, L));
  // S
  letras.push(box(0.034, 0.009, 0.010, 0.058, y + 0.013, z, L));
  letras.push(box(0.009, 0.013, 0.010, 0.042, y + 0.0065, z, L));
  letras.push(box(0.034, 0.009, 0.010, 0.058, y, z, L));
  letras.push(box(0.009, 0.013, 0.010, 0.074, y - 0.0065, z, L));
  letras.push(box(0.034, 0.009, 0.010, 0.058, y - 0.013, z, L));
  meshDe(mergeGeoms(letras), 'CDSLetters', chestBone);

  // suspensórios — filhas do Chest
  const susp = [
    box(0.026, 0.34, 0.012, -0.078, 0.80, 0.118, CORES.suspensorio, -0.06, 0, 0.02),
    box(0.026, 0.34, 0.012, 0.078, 0.80, 0.118, CORES.suspensorio, -0.06, 0, -0.02)
  ];
  meshDe(mergeGeoms(susp), 'Suspenders', chestBone);

  // gravata-borboleta — filha do Neck
  const bow = [
    box(0.016, 0.020, 0.016, 0, 0.918, 0.088, CORES.gravata),
    box(0.052, 0.030, 0.010, -0.034, 0.918, 0.088, CORES.gravata, 0, 0.35, 0),
    box(0.052, 0.030, 0.010, 0.034, 0.918, 0.088, CORES.gravata, 0, -0.35, 0)
  ];
  meshDe(mergeGeoms(bow), 'Bowtie', neckBone);
}

// ---------- Animações ----------
function quat(e) { return new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0] || 0, e[1] || 0, e[2] || 0)); }

function clipTrilha(nomeClip, duracao, trilas) {
  const tracks = [];
  for (const t of trilas) {
    const times = t.times;
    if (t.prop === 'rotation') {
      const vals = [];
      for (const e of t.values) { const q = quat(e); vals.push(q.x, q.y, q.z, q.w); }
      // glTF exporter r128 resolve 'quaternion' -> path 'rotation'
      tracks.push(new THREE.QuaternionKeyframeTrack(`${t.node}.quaternion`, times, vals));
    } else {
      const vals = [];
      for (const v of t.values) vals.push(v[0], v[1], v[2]);
      tracks.push(new THREE.VectorKeyframeTrack(`${t.node}.${t.prop}`, times, vals));
    }
  }
  return new THREE.AnimationClip(nomeClip, duracao, tracks);
}

const E = (x, y, z) => [x || 0, y || 0, z || 0];
const V = (x, y, z) => [x || 0, y || 0, z || 0];

function montarClips() {
  const clips = [];

  // ===== IDLE — 4.0s respirando, peso, micro-movimentos, piscar =====
  clips.push(clipTrilha('idle', 4.0, [
    { node: 'Hips', prop: 'position', times: [0, 1, 2, 3, 4],
      values: [V(0, 0.56, 0), V(0.008, 0.558, 0), V(0, 0.56, 0), V(-0.008, 0.558, 0), V(0, 0.56, 0)] },
    { node: 'Chest', prop: 'scale', times: [0, 0.55, 1.1, 1.65, 2.2, 2.75, 3.3, 4.0],
      values: [V(1, 1, 1), V(1.02, 1, 1.03), V(1, 1, 1), V(1.02, 1, 1.03), V(1, 1, 1), V(1.02, 1, 1.03), V(1, 1, 1), V(1, 1, 1)] },
    { node: 'Chest', prop: 'rotation', times: [0, 1, 2, 3, 4],
      values: [E(0.01, 0, 0), E(-0.01, 0, 0.01), E(0.01, 0, -0.01), E(-0.01, 0, 0.01), E(0.01, 0, 0)] },
    { node: 'Head', prop: 'rotation', times: [0, 0.9, 1.7, 2.5, 3.3, 4.0],
      values: [E(0.02, 0, 0.01), E(-0.01, 0.06, -0.02), E(0.01, -0.05, 0.02), E(-0.02, 0.03, -0.01), E(0.01, -0.02, 0.01), E(0.02, 0, 0.01)] },
    { node: 'Spine', prop: 'rotation', times: [0, 2, 4],
      values: [E(0, 0, 0.01), E(0, 0, -0.012), E(0, 0, 0.01)] },
    { node: 'UpperArmL', prop: 'rotation', times: [0, 1, 2, 3, 4],
      values: [E(0, 0, 0.05), E(0, 0, 0.07), E(0, 0, 0.05), E(0, 0, 0.06), E(0, 0, 0.05)] },
    { node: 'UpperArmR', prop: 'rotation', times: [0, 1, 2, 3, 4],
      values: [E(0, 0, -0.05), E(0, 0, -0.07), E(0, 0, -0.05), E(0, 0, -0.06), E(0, 0, -0.05)] },
    { node: 'ForearmL', prop: 'rotation', times: [0, 2, 4], values: [E(0.06, 0, 0), E(0.08, 0, 0), E(0.06, 0, 0)] },
    { node: 'ForearmR', prop: 'rotation', times: [0, 2, 4], values: [E(0.06, 0, 0), E(0.08, 0, 0), E(0.06, 0, 0)] },
    // piscar — escala Y dos olhos
    { node: 'EyeL', prop: 'scale', times: [0.8, 0.85, 0.9, 2.9, 2.95, 3.0, 4.0],
      values: [V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1)] },
    { node: 'EyeR', prop: 'scale', times: [0.8, 0.85, 0.9, 2.9, 2.95, 3.0, 4.0],
      values: [V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1)] }
  ]));

  // ===== WAITING — 3.4s impaciência: peso, batida de pé, mãos na cintura =====
  clips.push(clipTrilha('waiting', 3.4, [
    // transferência de peso esquerda/direita
    { node: 'Hips', prop: 'position', times: [0, 0.7, 1.4, 2.1, 2.8, 3.4],
      values: [V(0, 0.56, 0), V(-0.016, 0.556, 0), V(0.016, 0.556, 0), V(-0.016, 0.556, 0), V(0.016, 0.555, 0), V(0, 0.56, 0)] },
    // batida do pé direito — rotX positivo = ponta do pé no chão; intervalos irregulares
    { node: 'FootR', prop: 'rotation', times: [0, 0.5, 0.58, 0.72, 1.3, 1.95, 2.03, 2.17, 2.8, 3.05, 3.13, 3.27, 3.4],
      values: [E(0, 0, 0), E(0, 0, 0), E(0.45, 0, 0), E(-0.08, 0, 0), E(0, 0, 0),
               E(0, 0, 0), E(0.45, 0, 0), E(-0.08, 0, 0), E(0, 0, 0),
               E(0, 0, 0), E(0.45, 0, 0), E(-0.08, 0, 0), E(0, 0, 0)] },
    // quadril acompanha a batida (leve afundada no instante do toque)
    { node: 'Hips', prop: 'position', times: [0, 0.58, 0.72, 1.4, 2.03, 2.17, 2.8, 3.13, 3.27, 3.4],
      values: [V(0, 0.56, 0), V(-0.016, 0.552, 0), V(-0.016, 0.557, 0), V(0.016, 0.556, 0),
               V(0.016, 0.552, 0), V(0.016, 0.557, 0), V(-0.016, 0.556, 0), V(-0.016, 0.552, 0),
               V(-0.016, 0.557, 0), V(0, 0.56, 0)] },
    // perna direita compensa
    { node: 'ShinR', prop: 'rotation', times: [0, 0.5, 0.58, 0.72, 1.3, 1.95, 2.03, 2.17, 2.8, 3.05, 3.13, 3.27, 3.4],
      values: [E(0, 0, 0), E(0, 0, 0), E(-0.12, 0, 0), E(0.02, 0, 0), E(0, 0, 0),
               E(0, 0, 0), E(-0.12, 0, 0), E(0.02, 0, 0), E(0, 0, 0),
               E(0, 0, 0), E(-0.12, 0, 0), E(0.02, 0, 0), E(0, 0, 0)] },
    // braço direito na cintura (cotovelo dobrado, mão na lateral)
    { node: 'UpperArmR', prop: 'rotation', times: [0, 0.35, 3.4],
      values: [E(0, 0, -0.55), E(0.1, 0, -0.6), E(0.1, 0, -0.6)] },
    { node: 'ForearmR', prop: 'rotation', times: [0, 0.35, 3.4],
      values: [E(-1.15, 0, 0), E(-1.05, 0, 0), E(-1.05, 0, 0)] },
    { node: 'HandR', prop: 'rotation', times: [0, 0.35, 3.4],
      values: [E(0, 0, 0.4), E(0, 0, 0.3), E(0, 0, 0.3)] },
    // braço esquerdo apoiado levemente
    { node: 'UpperArmL', prop: 'rotation', times: [0, 1.1, 2.2, 3.4],
      values: [E(0, 0, 0.12), E(0.05, 0, 0.1), E(-0.03, 0, 0.12), E(0, 0, 0.12)] },
    { node: 'ForearmL', prop: 'rotation', times: [0, 1.1, 2.2, 3.4],
      values: [E(0.22, 0, 0), E(0.18, 0, 0), E(0.26, 0, 0), E(0.22, 0, 0)] },
    // cabeça: inclina e olha para os lados (expectativa)
    { node: 'Head', prop: 'rotation', times: [0, 0.85, 1.7, 2.55, 3.4],
      values: [E(-0.03, -0.12, 0.07), E(-0.02, 0.14, -0.06), E(-0.04, -0.10, 0.05),
               E(-0.02, 0.10, -0.07), E(-0.03, 0, 0.06)] },
    { node: 'Neck', prop: 'rotation', times: [0, 0.85, 1.7, 2.55, 3.4],
      values: [E(0, 0, 0.02), E(0, 0, -0.02), E(0, 0, 0.02), E(0, 0, -0.02), E(0, 0, 0.02)] },
    // respiração um pouco mais rápida
    { node: 'Chest', prop: 'scale', times: [0, 0.4, 0.8, 1.2, 1.6, 2.0, 2.4, 2.8, 3.2, 3.4],
      values: [V(1, 1, 1), V(1.018, 1, 1.025), V(1, 1, 1), V(1.018, 1, 1.025), V(1, 1, 1),
               V(1.018, 1, 1.025), V(1, 1, 1), V(1.018, 1, 1.025), V(1, 1, 1), V(1, 1, 1)] },
    // sobrancelhas erguidas (expectativa)
    { node: 'BrowL', prop: 'rotation', times: [0, 0.4, 3.4], values: [E(-0.22, 0, 0.12), E(-0.25, 0, 0.12), E(-0.25, 0, 0.12)] },
    { node: 'BrowR', prop: 'rotation', times: [0, 0.4, 3.4], values: [E(-0.22, 0, -0.12), E(-0.25, 0, -0.12), E(-0.25, 0, -0.12)] },
    // piscar
    { node: 'EyeL', prop: 'scale', times: [1.3, 1.35, 1.4, 2.7, 2.75, 2.8, 3.4],
      values: [V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1)] },
    { node: 'EyeR', prop: 'scale', times: [1.3, 1.35, 1.4, 2.7, 2.75, 2.8, 3.4],
      values: [V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1), V(1, 0.12, 1), V(1, 1, 1), V(1, 1, 1)] }
  ]));

  // ===== SUCCESS — 2.2s comemoração: agachada, pulinho, positivo =====
  clips.push(clipTrilha('success', 2.2, [
    // agachada -> salto -> aterrissagem
    { node: 'Hips', prop: 'position', times: [0, 0.22, 0.3, 0.55, 0.68, 2.2],
      values: [V(0, 0.56, 0), V(0, 0.52, 0), V(0, 0.60, 0), V(0, 0.575, 0), V(0, 0.56, 0), V(0, 0.56, 0)] },
    { node: 'ThighL', prop: 'rotation', times: [0, 0.22, 0.3, 0.55, 0.68, 2.2],
      values: [E(0, 0, 0), E(0.45, 0, 0), E(-0.55, 0, 0), E(-0.15, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    { node: 'ThighR', prop: 'rotation', times: [0, 0.22, 0.3, 0.55, 0.68, 2.2],
      values: [E(0, 0, 0), E(0.45, 0, 0), E(-0.55, 0, 0), E(-0.15, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    { node: 'ShinL', prop: 'rotation', times: [0, 0.22, 0.3, 0.55, 0.68, 2.2],
      values: [E(0, 0, 0), E(0.7, 0, 0), E(0.9, 0, 0), E(0.35, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    { node: 'ShinR', prop: 'rotation', times: [0, 0.22, 0.3, 0.55, 0.68, 2.2],
      values: [E(0, 0, 0), E(0.7, 0, 0), E(0.9, 0, 0), E(0.35, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    // braço direito positivo (polegar pra cima)
    { node: 'UpperArmR', prop: 'rotation', times: [0, 0.35, 0.6, 2.2],
      values: [E(0, 0, -0.4), E(0, 0, -2.3), E(0.1, 0, -2.35), E(0.1, 0, -2.35)] },
    { node: 'ForearmR', prop: 'rotation', times: [0, 0.35, 0.6, 2.2],
      values: [E(0.3, 0, 0), E(-0.35, 0, 0), E(-0.3, 0, 0), E(-0.3, 0, 0)] },
    { node: 'HandR', prop: 'rotation', times: [0, 0.5, 2.2],
      values: [E(0, 0, 0), E(0.3, 0, 0.2), E(0.3, 0, 0.2)] },
    { node: 'UpperArmL', prop: 'rotation', times: [0, 0.4, 0.7, 2.2],
      values: [E(0, 0, 0.15), E(0, 0, 0.85), E(0, 0, 0.6), E(0, 0, 0.6)] },
    // aceno de cabeça feliz
    { node: 'Head', prop: 'rotation', times: [0, 0.35, 0.55, 0.8, 1.1, 1.5, 2.2],
      values: [E(0.05, 0, 0), E(-0.15, 0, 0), E(0.18, 0, 0), E(-0.1, 0, 0), E(0.1, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    // sorriso grande + sobrancelhas erguidas
    { node: 'Mouth', prop: 'scale', times: [0, 0.5, 2.2],
      values: [V(1.45, 0.55, 0.55), V(1.9, 0.7, 0.6), V(1.9, 0.7, 0.6)] },
    { node: 'BrowL', prop: 'rotation', times: [0, 0.5, 2.2], values: [E(-0.15, 0, 0.12), E(-0.3, 0, 0.12), E(-0.3, 0, 0.12)] },
    { node: 'BrowR', prop: 'rotation', times: [0, 0.5, 2.2], values: [E(-0.15, 0, -0.12), E(-0.3, 0, -0.12), E(-0.3, 0, -0.12)] },
    { node: 'EyeL', prop: 'scale', times: [0, 0.5, 2.2], values: [V(1, 1, 1), V(1, 1.12, 1), V(1, 1.12, 1)] },
    { node: 'EyeR', prop: 'scale', times: [0, 0.5, 2.2], values: [V(1, 1, 1), V(1, 1.12, 1), V(1, 1.12, 1)] },
    { node: 'Chest', prop: 'scale', times: [0, 0.55, 0.8, 2.2],
      values: [V(1, 1, 1), V(1.03, 1, 1.04), V(1.02, 1, 1.03), V(1, 1, 1)] }
  ]));

  // ===== ERROR — 2.6s preocupação: cabeça baixa, ombros caídos, testa franzida =====
  clips.push(clipTrilha('error', 2.6, [
    { node: 'Head', prop: 'rotation', times: [0, 0.4, 0.8, 1.2, 1.6, 2.0, 2.4, 2.6],
      values: [E(0.22, 0, 0), E(0.2, 0.05, 0.06), E(0.23, -0.04, -0.05), E(0.21, 0.04, 0.06),
               E(0.24, -0.03, -0.04), E(0.22, 0.03, 0.05), E(0.23, 0, 0), E(0.22, 0, 0)] },
    { node: 'Neck', prop: 'rotation', times: [0, 0.8, 1.6, 2.6],
      values: [E(0.12, 0, 0), E(0.14, 0, 0), E(0.13, 0, 0), E(0.12, 0, 0)] },
    // ombros caídos / braços fechados à frente
    { node: 'UpperArmL', prop: 'rotation', times: [0, 0.5, 2.6],
      values: [E(0.3, 0, 0.18), E(0.35, 0, 0.15), E(0.3, 0, 0.18)] },
    { node: 'UpperArmR', prop: 'rotation', times: [0, 0.5, 2.6],
      values: [E(0.3, 0, -0.18), E(0.35, 0, -0.15), E(0.3, 0, -0.18)] },
    { node: 'ForearmL', prop: 'rotation', times: [0, 0.5, 2.6], values: [E(0.5, 0, 0), E(0.55, 0, 0), E(0.5, 0, 0)] },
    { node: 'ForearmR', prop: 'rotation', times: [0, 0.5, 2.6], values: [E(0.5, 0, 0), E(0.55, 0, 0), E(0.5, 0, 0)] },
    { node: 'Chest', prop: 'rotation', times: [0, 1.3, 2.6], values: [E(0.09, 0, 0), E(0.11, 0, 0), E(0.09, 0, 0)] },
    { node: 'Hips', prop: 'position', times: [0, 1.3, 2.6],
      values: [V(0, 0.555, 0), V(0, 0.552, 0), V(0, 0.555, 0)] },
    // testa franzida: sobrancelhas descem e sobem no centro
    { node: 'BrowL', prop: 'rotation', times: [0, 0.5, 1.3, 2.6],
      values: [E(-0.05, 0, 0.35), E(-0.1, 0, 0.4), E(-0.05, 0, 0.32), E(-0.1, 0, 0.38)] },
    { node: 'BrowR', prop: 'rotation', times: [0, 0.5, 1.3, 2.6],
      values: [E(-0.05, 0, -0.35), E(-0.1, 0, -0.4), E(-0.05, 0, -0.32), E(-0.1, 0, -0.38)] },
    // boca cerrada/leve preocupação
    { node: 'Mouth', prop: 'scale', times: [0, 0.6, 2.6],
      values: [V(1.15, 0.45, 0.5), V(1.25, 0.38, 0.5), V(1.15, 0.45, 0.5)] },
    // olhar baixo
    { node: 'EyeL', prop: 'scale', times: [0, 1.4, 1.45, 1.5, 2.6],
      values: [V(1, 0.92, 1), V(1, 0.92, 1), V(1, 0.15, 1), V(1, 0.92, 1), V(1, 0.92, 1)] },
    { node: 'EyeR', prop: 'scale', times: [0, 1.4, 1.45, 1.5, 2.6],
      values: [V(1, 0.92, 1), V(1, 0.92, 1), V(1, 0.15, 1), V(1, 0.92, 1), V(1, 0.92, 1)] }
  ]));

  // ===== SLEEPING — 6.0s dormindo encolhido: joelhos flexionados, cabeça no peito,
  // olhos fechados, respiração lenta =====
  clips.push(clipTrilha('sleeping', 6.0, [
    // corpo abaixa e enrola (com leve balanço de sono no X)
    { node: 'Hips', prop: 'position', times: [0, 1.2, 3.0, 4.8, 6.0],
      values: [V(0, 0.56, 0), V(0, 0.42, 0.02), V(0.006, 0.415, 0.02), V(0, 0.42, 0.02), V(0, 0.42, 0.02)] },
    { node: 'Spine', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(0.55, 0, 0), E(0.55, 0, 0)] },
    { node: 'Chest', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0.05, 0, 0), E(0.45, 0, 0), E(0.45, 0, 0)] },
    // joelhos flexionam (agachamento enrolado)
    { node: 'ThighL', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(-0.95, 0, 0.06), E(-0.95, 0, 0.06)] },
    { node: 'ThighR', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(-0.95, 0, -0.06), E(-0.95, 0, -0.06)] },
    { node: 'ShinL', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(1.35, 0, 0), E(1.35, 0, 0)] },
    { node: 'ShinR', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(1.35, 0, 0), E(1.35, 0, 0)] },
    // cabeça baixa sobre o peito
    { node: 'Neck', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(0.5, 0, 0), E(0.5, 0, 0)] },
    { node: 'Head', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0), E(0.85, 0.06, 0.04), E(0.85, 0.06, 0.04)] },
    // braços relaxados à frente do corpo
    { node: 'UpperArmL', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, 0.08), E(0.55, 0, 0.18), E(0.55, 0, 0.18)] },
    { node: 'UpperArmR', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0, 0, -0.08), E(0.55, 0, -0.18), E(0.55, 0, -0.18)] },
    { node: 'ForearmL', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0.08, 0, 0), E(1.0, 0, 0), E(1.0, 0, 0)] },
    { node: 'ForearmR', prop: 'rotation', times: [0, 1.2, 6.0],
      values: [E(0.08, 0, 0), E(1.0, 0, 0), E(1.0, 0, 0)] },
    // olhos fechados o clip inteiro
    { node: 'EyeL', prop: 'scale', times: [0, 0.4, 5.6, 6.0],
      values: [V(1, 1, 1), V(1, 0.05, 1), V(1, 0.05, 1), V(1, 0.05, 1)] },
    { node: 'EyeR', prop: 'scale', times: [0, 0.4, 5.6, 6.0],
      values: [V(1, 1, 1), V(1, 0.05, 1), V(1, 0.05, 1), V(1, 0.05, 1)] },
    // boca relaxada
    { node: 'Mouth', prop: 'scale', times: [0, 1.0, 6.0],
      values: [V(1.45, 0.55, 0.55), V(1.2, 0.32, 0.5), V(1.2, 0.32, 0.5)] },
    // respiração lenta (2 ciclos em 6s)
    { node: 'Chest', prop: 'scale', times: [0, 1.5, 3.0, 4.5, 6.0],
      values: [V(1, 1, 1), V(1.014, 1, 1.018), V(1, 1, 1), V(1.014, 1, 1.018), V(1, 1, 1)] }
  ]));

  // ===== WAKING — 3.0s sonolento: abre olhos, espreguiça, levanta =====
  clips.push(clipTrilha('waking', 3.0, [
    // fase 1 (0–0.9): olhos tremem e abrem, cabeça ainda baixa
    // (olhos: dormindo → tremelique → aberto → 2 piscadas ao acordar)
    { node: 'EyeL', prop: 'scale', times: [0, 0.15, 0.3, 0.5, 0.75, 0.9, 1.9, 1.95, 2.0, 2.4, 2.45, 2.5, 3.0],
      values: [V(1, 0.05, 1), V(1, 0.4, 1), V(1, 0.08, 1), V(1, 0.9, 1), V(1, 0.3, 1), V(1, 1, 1),
               V(1, 1, 1), V(1, 0.15, 1), V(1, 1, 1), V(1, 1, 1), V(1, 0.15, 1), V(1, 1, 1), V(1, 1, 1)] },
    { node: 'EyeR', prop: 'scale', times: [0, 0.15, 0.3, 0.5, 0.75, 0.9, 1.9, 1.95, 2.0, 2.4, 2.45, 2.5, 3.0],
      values: [V(1, 0.05, 1), V(1, 0.4, 1), V(1, 0.08, 1), V(1, 0.9, 1), V(1, 0.3, 1), V(1, 1, 1),
               V(1, 1, 1), V(1, 0.15, 1), V(1, 1, 1), V(1, 1, 1), V(1, 0.15, 1), V(1, 1, 1), V(1, 1, 1)] },
    { node: 'Head', prop: 'rotation', times: [0, 0.5, 0.9, 1.6, 2.2, 3.0],
      values: [E(0.85, 0.06, 0.04), E(0.7, 0.05, 0.03), E(0.45, 0, 0), E(0.12, 0, 0), E(0.02, 0, 0), E(0, 0, 0)] },
    { node: 'Neck', prop: 'rotation', times: [0, 0.9, 1.6, 3.0],
      values: [E(0.5, 0, 0), E(0.3, 0, 0), E(0.05, 0, 0), E(0, 0, 0)] },
    // fase 2 (0.9–1.8): levanta o corpo e espreguiça os braços para cima
    { node: 'Hips', prop: 'position', times: [0, 0.9, 1.5, 2.0, 3.0],
      values: [V(0, 0.42, 0.02), V(0.46, 0.47, 0.01), V(0, 0.545, 0), V(0, 0.56, 0), V(0, 0.56, 0)] },
    { node: 'Spine', prop: 'rotation', times: [0, 1.0, 1.6, 2.2, 3.0],
      values: [E(0.55, 0, 0), E(0.3, 0, 0), E(-0.12, 0, 0), E(0.02, 0, 0), E(0, 0, 0)] },
    { node: 'Chest', prop: 'rotation', times: [0, 1.0, 1.6, 2.2, 3.0],
      values: [E(0.45, 0, 0), E(0.2, 0, 0), E(-0.1, 0, 0), E(0.02, 0, 0), E(0, 0, 0)] },
    { node: 'ThighL', prop: 'rotation', times: [0, 1.0, 1.6, 2.2, 3.0],
      values: [E(-0.95, 0, 0.06), E(-0.5, 0, 0.03), E(0, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    { node: 'ThighR', prop: 'rotation', times: [0, 1.0, 1.6, 2.2, 3.0],
      values: [E(-0.95, 0, -0.06), E(-0.5, 0, -0.03), E(0, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    { node: 'ShinL', prop: 'rotation', times: [0, 1.0, 1.6, 2.2, 3.0],
      values: [E(1.35, 0, 0), E(0.7, 0, 0), E(0.1, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    { node: 'ShinR', prop: 'rotation', times: [0, 1.0, 1.6, 2.2, 3.0],
      values: [E(1.35, 0, 0), E(0.7, 0, 0), E(0.1, 0, 0), E(0, 0, 0), E(0, 0, 0)] },
    // braços: saem da frente e espreguiçam para cima, depois descem
    { node: 'UpperArmL', prop: 'rotation', times: [0, 0.9, 1.5, 2.0, 2.5, 3.0],
      values: [E(0.55, 0, 0.18), E(0.4, 0, 0.5), E(0, 0, -2.2), E(0, 0, -2.5), E(0, 0, -0.15), E(0, 0, 0.08)] },
    { node: 'UpperArmR', prop: 'rotation', times: [0, 0.9, 1.5, 2.0, 2.5, 3.0],
      values: [E(0.55, 0, -0.18), E(0.4, 0, -0.5), E(0, 0, 2.2), E(0, 0, 2.5), E(0, 0, 0.15), E(0, 0, -0.08)] },
    { node: 'ForearmL', prop: 'rotation', times: [0, 0.9, 1.5, 2.0, 2.5, 3.0],
      values: [E(1.0, 0, 0), E(0.6, 0, 0), E(-0.3, 0, 0), E(-0.4, 0, 0), E(0.1, 0, 0), E(0.08, 0, 0)] },
    { node: 'ForearmR', prop: 'rotation', times: [0, 0.9, 1.5, 2.0, 2.5, 3.0],
      values: [E(1.0, 0, 0), E(0.6, 0, 0), E(-0.3, 0, 0), E(-0.4, 0, 0), E(0.1, 0, 0), E(0.08, 0, 0)] },
    // bocejo sonolento
    { node: 'Mouth', prop: 'scale', times: [0, 0.7, 1.1, 1.4, 2.4, 3.0],
      values: [V(1.2, 0.32, 0.5), V(1.2, 0.32, 0.5), V(1.5, 0.85, 0.6), V(1.5, 0.7, 0.6), V(1.45, 0.55, 0.55), V(1.45, 0.55, 0.55)] },
    // sobrancelhas voltam ao normal + piscadas ao acordar
    { node: 'BrowL', prop: 'rotation', times: [0, 1.5, 3.0],
      values: [E(-0.15, 0, 0.2), E(-0.1, 0, 0.12), E(-0.1, 0, 0.12)] },
    { node: 'BrowR', prop: 'rotation', times: [0, 1.5, 3.0],
      values: [E(-0.15, 0, -0.2), E(-0.1, 0, -0.12), E(-0.1, 0, -0.12)] }
  ]));

  return clips;
}

// ---------- Montagem da cena ----------

function construirCena() {
  const root = new THREE.Group();
  root.name = 'CDSinho';

  const bones = [];
  const boneObjs = {};
  for (const [nome, paiNome, pos] of OSSOS) {
    const b = new THREE.Bone();
    b.name = nome;
    b.position.set(pos[0], pos[1], pos[2]);
    boneObjs[nome] = b;
    bones.push(b);
    if (paiNome) boneObjs[paiNome].add(b);
    else root.add(b);
  }

  // malha skinned única com vertex colors
  const geosSkinned = [];
  const skinIndex = [];
  const skinWeight = [];
  for (const [nomeParte, osso, geos] of PARTES) {
    const merged = mergeGeoms(geos);
    const count = merged.attributes.position.count;
    const bi = ossoIndex[osso];
    const si = new Uint16Array(count * 4);
    const sw = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { si[i * 4] = bi; sw[i * 4] = 1; }
    merged.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    merged.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    geosSkinned.push(merged);
  }
  const geoFinal = mergeGeoms(geosSkinned);
  // reanexa skinIndex/skinWeight (mergeGeoms não os copia — refaz manualmente)
  let offset = 0;
  const siAll = new Uint16Array(geoFinal.attributes.position.count * 4);
  const swAll = new Float32Array(geoFinal.attributes.position.count * 4);
  for (const [nomeParte, osso] of PARTES) {
    const count = geosSkinned[PARTES.findIndex(p => p[0] === nomeParte)].attributes.position.count;
    const bi = ossoIndex[osso];
    for (let i = 0; i < count; i++) {
      const idx = (offset + i) * 4;
      siAll[idx] = bi; swAll[idx] = 1;
    }
    offset += count;
  }
  geoFinal.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(siAll, 4));
  geoFinal.setAttribute('skinWeight', new THREE.BufferAttribute(swAll, 4));

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.04 });
  const skinned = new THREE.SkinnedMesh(geoFinal, material);
  skinned.name = 'CDSinhoBody';
  skinned.frustumCulled = false;
  root.add(skinned);

  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skinned.bind(skeleton);

  // partes rígidas
  partesRigidas(boneObjs.Head, boneObjs.Chest, boneObjs.Neck);

  const clips = montarClips();
  return { cena: root, clips };
}

// ---------- Exportação ----------

const { cena, clips } = construirCena();

const exporter = new THREE.GLTFExporter();
exporter.parse(cena, (result) => {
  const buf = Buffer.isBuffer(result) ? result : Buffer.from(result);
  fs.mkdirSync(path.dirname(SAIDA), { recursive: true });
  fs.writeFileSync(SAIDA, buf);
  console.log('GLB gerado:', SAIDA, '(' + (buf.length / 1024).toFixed(1) + ' KB)');
  console.log('Clipes:', clips.map(c => c.name + '(' + c.duration.toFixed(2) + 's)').join(', '));
}, { binary: true, animations: clips });
