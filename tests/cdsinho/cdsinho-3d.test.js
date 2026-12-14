'use strict';

/**
 * CDSinho 3D — integridade do GLB, carregamento no GLTFLoader (Node)
 * e máquina de estados do controlador de animação (actions fake).
 * Sem WebGL, sem banco, sem transmissões fiscais.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
global.self = global;
global.window = global;
const THREE = require(path.join(ROOT, 'frontend/lib/three/three.min.js'));
global.THREE = THREE;
require(path.join(ROOT, 'frontend/lib/three/GLTFLoader.js'));

const GLB = path.join(ROOT, 'frontend/assets/cdsinho/model/cdsinho.glb');
const Ctrl = require(path.join(ROOT, 'frontend/components/cdsinho3d/CDSinhoAnimationController.js'));

function lerGlbJson() {
  const buf = fs.readFileSync(GLB);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, 'magic GLB');
  assert.equal(buf.readUInt32LE(4), 2, 'versão GLB 2');
  assert.equal(buf.readUInt32LE(8), buf.length, 'tamanho total');
  const len = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, 'chunk JSON');
  return JSON.parse(buf.slice(20, 20 + len).toString('utf8'));
}

describe('CDSinho GLB — integridade', () => {
  it('header GLB válido e JSON parseável', () => {
    const json = lerGlbJson();
    assert.equal(json.asset.version, '2.0');
    assert.ok((json.meshes || []).length >= 5, 'malhas presentes');
    assert.ok((json.nodes || []).length >= 15, 'nós/rígido presentes');
    assert.equal((json.skins || []).length, 1, 'um skin');
    assert.ok((json.skins[0].joints || []).length >= 15, 'esqueleto humanoide');
  });

  it('6 animações com canais (idle/waiting/success/error/sleeping/waking)', () => {
    const json = lerGlbJson();
    const nomes = (json.animations || []).map(a => a.name).sort();
    assert.deepEqual(nomes, ['error', 'idle', 'sleeping', 'success', 'waiting', 'waking']);
    for (const a of json.animations) {
      assert.ok(a.channels.length >= 8, `${a.name} com canais suficientes`);
      assert.ok(a.samplers.length === a.channels.length);
    }
    // batida do pé existe no waiting (FootR.rotation)
    const nomesNodes = {};
    json.nodes.forEach((n, i) => { nomesNodes[i] = n.name; });
    const waiting = json.animations.find(a => a.name === 'waiting');
    const alvos = waiting.channels.map(c => nomesNodes[c.target.node] + '.' + c.target.path);
    assert.ok(alvos.includes('FootR.rotation'), 'waiting anima FootR (batida do pé)');
    assert.ok(alvos.includes('Hips.translation'), 'waiting transfere peso (Hips)');
    assert.ok(alvos.includes('Head.rotation'), 'waiting move a cabeça');
    assert.ok(alvos.includes('EyeL.scale'), 'waiting pisca');
  });

  it('carrega no GLTFLoader com cena, skin e 6 clips', async () => {
    const buf = fs.readFileSync(GLB);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const gltf = await new Promise((resolve, reject) => {
      new THREE.GLTFLoader().parse(ab, '', resolve, reject);
    });
    assert.ok(gltf.scene, 'scene');
    let skinned = 0, bones = 0;
    gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skinned++; if (o.isBone) bones++; });
    assert.equal(skinned, 1, 'uma malha skinned');
    assert.ok(bones >= 15, 'bones do rig');
    assert.deepEqual(gltf.animations.map(a => a.name).sort(), ['error', 'idle', 'sleeping', 'success', 'waiting', 'waking']);
    // clips têm duração esperada
    const porNome = {};
    gltf.animations.forEach(c => { porNome[c.name] = c; });
    assert.ok(Math.abs(porNome.idle.duration - 4) < 0.01);
    assert.ok(Math.abs(porNome.waiting.duration - 3.4) < 0.05);
    assert.ok(Math.abs(porNome.sleeping.duration - 6) < 0.05, 'sleeping ~6s');
    assert.ok(Math.abs(porNome.waking.duration - 3) < 0.05, 'waking ~3s');
  });
});

// ---------- Controlador de animação (actions fake) ----------

function acaoFake(nome) {
  const chamadas = [];
  return {
    nome,
    chamadas,
    reset() { chamadas.push('reset'); return this; },
    fadeIn(t) { chamadas.push('fadeIn:' + t); return this; },
    fadeOut(t) { chamadas.push('fadeOut:' + t); return this; },
    play() { chamadas.push('play'); return this; },
    stop() { chamadas.push('stop'); return this; },
    setLoop(modo, repeticoes) { chamadas.push(`setLoop:${modo}:${repeticoes}`); return this; },
    clampWhenFinished: false
  };
}

function controladorCompleto() {
  const acoes = { idle: acaoFake('idle'), waiting: acaoFake('waiting'), success: acaoFake('success'), error: acaoFake('error'), sleeping: acaoFake('sleeping'), waking: acaoFake('waking') };
  const ctrl = Ctrl.criarControlador(acoes, { transicao: 0.25 });
  ctrl.definirEstado('idle');
  return { ctrl, acoes };
}

describe('CDSinhoAnimationController', () => {
  it('normaliza apelidos e estados', () => {
    assert.equal(Ctrl.normalizarEstado('aguardando'), 'waiting');
    assert.equal(Ctrl.normalizarEstado('AUTORIZADA'), 'success');
    assert.equal(Ctrl.normalizarEstado('rejeitada'), 'error');
    assert.equal(Ctrl.normalizarEstado('qualquer'), null);
  });

  it('estado inicial idle e troca para waiting com crossfade', () => {
    const { ctrl, acoes } = controladorCompleto();
    assert.equal(ctrl.estado(), 'idle');
    const r = ctrl.definirEstado('waiting');
    assert.equal(r.ok, true);
    assert.equal(ctrl.estado(), 'waiting');
    assert.ok(acoes.waiting.chamadas.includes('play'));
    assert.ok(acoes.idle.chamadas.includes('fadeOut:0.25'));
    assert.ok(acoes.waiting.chamadas.some(c => c.startsWith('setLoop:2201')), 'waiting em loop');
  });

  it('mesmo estado não repete transição', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.definirEstado('waiting');
    const antes = acoes.waiting.chamadas.length;
    const r = ctrl.definirEstado('waiting');
    assert.equal(r.alterado, false);
    assert.equal(acoes.waiting.chamadas.length, antes);
  });

  it('waiting → success → volta ao idle ao concluir', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.definirEstado('waiting');
    ctrl.definirEstado('success');
    assert.equal(ctrl.estado(), 'success');
    assert.ok(acoes.success.chamadas.some(c => c.startsWith('setLoop:2200')), 'success one-shot');
    const r = ctrl.notificarConcluida(acoes.success);
    assert.equal(r.tratado, true);
    assert.equal(ctrl.estado(), 'idle');
  });

  it('waiting → error → volta ao idle ao concluir', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.definirEstado('error');
    assert.equal(ctrl.estado(), 'error');
    ctrl.notificarConcluida(acoes.error);
    assert.equal(ctrl.estado(), 'idle');
  });

  it('finished de ação errada não altera estado', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.definirEstado('waiting');
    const r = ctrl.notificarConcluida(acoes.success);
    assert.equal(r.tratado, false);
    assert.equal(ctrl.estado(), 'waiting');
  });

  it('estado inválido rejeitado sem efeito', () => {
    const { ctrl } = controladorCompleto();
    const r = ctrl.definirEstado('banana');
    assert.equal(r.ok, false);
    assert.equal(ctrl.estado(), 'idle');
  });

  it('destruir para tudo e ignora novos estados', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.destruir();
    assert.ok(acoes.idle.chamadas.includes('stop'));
    const r = ctrl.definirEstado('waiting');
    assert.equal(r.ok, false);
  });

  it('idle → sleeping (loop) e sleeping → waking → idle ao concluir', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.definirEstado('sleeping');
    assert.equal(ctrl.estado(), 'sleeping');
    assert.ok(acoes.sleeping.chamadas.some(c => c.startsWith('setLoop:2201')), 'sleeping em loop');
    assert.ok(acoes.sleeping.chamadas.includes('fadeIn:1.4'), 'transição lenta para deitar');
    ctrl.definirEstado('waking');
    assert.equal(ctrl.estado(), 'waking');
    assert.ok(acoes.waking.chamadas.some(c => c.startsWith('setLoop:2200')), 'waking one-shot');
    const r = ctrl.notificarConcluida(acoes.waking);
    assert.equal(r.tratado, true);
    assert.equal(ctrl.estado(), 'idle');
  });

  it('sleeping não retorna ao idle sozinho (loop contínuo)', () => {
    const { ctrl, acoes } = controladorCompleto();
    ctrl.definirEstado('sleeping');
    const r = ctrl.notificarConcluida(acoes.sleeping);
    assert.equal(r.tratado, false);
    assert.equal(ctrl.estado(), 'sleeping');
  });
});

describe('CDSinho UI provisória', () => {
  it('usa o PNG oficial com proporção, fallback e contenção', () => {
    const png = fs.readFileSync(path.join(ROOT, 'frontend/assets/cdsinho/cdsinho.png'));
    assert.equal(png.readUInt32BE(0), 0x89504e47, 'assinatura PNG');
    assert.equal(png.readUInt32BE(16), 1152, 'largura oficial');
    assert.equal(png.readUInt32BE(20), 768, 'altura oficial');

    const widget = fs.readFileSync(path.join(ROOT, 'frontend/shared/js/cds-copiloto-widget.js'), 'utf8');
    assert.ok(widget.includes('/assets/cdsinho/cdsinho.png'), 'asset oficial no FAB');
    assert.ok(widget.includes('cdsinho-fallback.svg'), 'fallback visual disponível');
    assert.ok(widget.includes('object-fit:contain'), 'proporção preservada');
    assert.ok(widget.includes('cdsinho-3d-slot{display:none!important}'), 'boneco anterior ocultado');
    assert.ok(widget.includes("pointerdown"), 'arrasto por ponteiro implementado');
    assert.ok(widget.includes("cdsinho_posicao_${origem}"), 'posição do mascote persistida');
    assert.ok(widget.includes('limitarFabAoViewport'), 'posição limitada ao viewport');
    assert.ok(widget.includes('touch-action:none'), 'arrasto por toque habilitado');
  });
});

describe('CDSinho3D — fachada', () => {
  it('módulos UMD exportam API esperada', () => {
    const Facade = require(path.join(ROOT, 'frontend/components/CDSinho3D.js'));
    const Renderer = require(path.join(ROOT, 'frontend/components/cdsinho3d/CDSinhoRenderer.js'));
    assert.equal(typeof Facade.exibir, 'function');
    assert.equal(typeof Facade.definirEstado, 'function');
    assert.equal(typeof Facade.destruir, 'function');
    assert.equal(typeof Renderer.criar, 'function');
    assert.equal(Renderer.MODELO_URL_PADRAO, '/assets/cdsinho/model/cdsinho.glb');
  });
});
