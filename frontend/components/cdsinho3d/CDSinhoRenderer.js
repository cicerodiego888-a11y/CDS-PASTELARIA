/**
 * CDSinhoRenderer — renderizador WebGL do CDSinho (three.js r128).
 *
 * Carrega o GLB uma única vez (cache de {scene, animations}), clona a
 * cena por instância, reutiliza os AnimationClips (binding por nome de
 * nó), suspende o RAF quando oculto e libera GPU no destroy.
 * Browser-only: exige window.THREE e THREE.GLTFLoader carregados.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CDSinhoRenderer = api;
}(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const MODELO_URL_PADRAO = '/assets/cdsinho/model/cdsinho.glb';
  const LIMITE_PIXEL_RATIO = 2;
  const FPS_MAX_PADRAO = 30; // mascote pequeno: 30 FPS basta e reduz CPU (SwiftShader)

  let cacheModelo = null;   // Promise<{scene, animations}>

  function exigirThree() {
    if (!root.THREE || !root.THREE.GLTFLoader) {
      throw new Error('CDSinhoRenderer: THREE/GLTFLoader não carregados.');
    }
    return root.THREE;
  }

  function carregarModelo(THREE, url) {
    if (!cacheModelo) {
      cacheModelo = new Promise((resolve, reject) => {
        const loader = new THREE.GLTFLoader();
        // GLTFLoader.load(url, onLoad, onProgress, onError) — o callback de
        // erro é o 4º argumento; passar na 3ª posição o transforma em onProgress.
        loader.load(url, (gltf) => resolve({
          scene: gltf.scene,
          animations: Array.isArray(gltf.animations) ? gltf.animations : []
        }), undefined, (err) => {
          cacheModelo = null; // permite nova tentativa
          const detalhe = err && err.target
            ? ('type=' + (err.type || '?') + ' status=' + err.target.status + ' statusText=' + err.target.statusText + ' readyState=' + err.target.readyState)
            : (err && err.message ? err.message : String(err));
          reject(new Error('GLB ' + url + ' falhou: ' + detalhe));
        });
      });
    }
    return cacheModelo.then((modelo) => {
      // SkeletonUtils.clone refaz o vínculo osso↔skin na cópia
      const cena = (root.THREE.SkeletonUtils && root.THREE.SkeletonUtils.clone)
        ? root.THREE.SkeletonUtils.clone(modelo.scene)
        : modelo.scene.clone(true);
      return { cena, animations: modelo.animations };
    });
  }

  /**
   * Cria um renderizador dentro de `container`.
   * opcoes: { urlModelo?, altura?, estadoInicial?, transicao?, aoPronto?, aoErro? }
   * Retorna { definirEstado, estado, controller, pronto, destruir } ou null.
   */
  function criar(container, opcoes) {
    const cfg = opcoes || {};
    const urlModelo = cfg.urlModelo || MODELO_URL_PADRAO;
    let THREE;
    try { THREE = exigirThree(); } catch (e) {
      console.error('[CDSinho3D][Renderer] THREE/GLTFLoader indisponíveis:', e && e.message ? e.message : e);
      if (cfg.aoErro) cfg.aoErro(e);
      return null;
    }
    if (!container || !container.appendChild) return null;

    const wrap = document.createElement('div');
    wrap.className = 'cdsinho-3d';
    wrap.style.width = '100%';
    wrap.style.height = cfg.altura || '120px';
    wrap.style.position = 'relative';
    container.appendChild(wrap);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    } catch (e) {
      console.error('[CDSinho3D][Renderer] Falha ao criar WebGLRenderer (contexto WebGL indisponível?):', e && e.message ? e.message : e);
      wrap.remove();
      if (cfg.aoErro) cfg.aoErro(e);
      return null;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, LIMITE_PIXEL_RATIO));
    renderer.setClearColor(0x000000, 0); // fundo transparente
    const canvas = renderer.domElement;
    canvas.className = 'cdsinho-3d-canvas';
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    wrap.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 20);
    camera.position.set(0, 0.74, 2.15);
    camera.lookAt(0, 0.60, 0);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.95));
    const dir = new THREE.DirectionalLight(0xffffff, 0.85);
    dir.position.set(1.2, 2.0, -1.6);
    scene.add(dir);
    const fill = new THREE.DirectionalLight(0xfff2dd, 0.35);
    fill.position.set(-1.4, 1.2, -1.0);
    scene.add(fill);

    const mixerRef = { mixer: null, controller: null };
    let boundsPersonagem = null;
    let rafId = null;
    let destruido = false;
    let visivel = true;
    const relogio = new THREE.Clock();
    const fpsMax = Number.isFinite(cfg.fpsMax) && cfg.fpsMax > 0 ? cfg.fpsMax : FPS_MAX_PADRAO;
    const frameMs = 1000 / fpsMax;
    let ultimoRenderMs = 0;

    function ajustarCamera() {
      const w = wrap.clientWidth || 1;
      const h = wrap.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      if (boundsPersonagem) {
        const box = boundsPersonagem;
        const center = new THREE.Vector3();
        box.getCenter(center);
        const size = new THREE.Vector3();
        box.getSize(size);
        const vFov = THREE.MathUtils.degToRad(camera.fov);
        const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
        const alturaModelo = Math.max(size.y, 1.6);
        const distanciaVertical = alturaModelo / (2 * Math.tan(vFov / 2));
        const distanciaHorizontal = size.x / (2 * Math.tan(hFov / 2));
        const distancia = Math.max(distanciaVertical, distanciaHorizontal) * 1.12;
        camera.position.set(center.x, center.y, center.z - distancia);
        camera.lookAt(center);
      }
      camera.updateProjectionMatrix();
    }

    function loop() {
      if (destruido) return;
      rafId = requestAnimationFrame(loop);
      if (!visivel || !mixerRef.mixer) return;
      // Janela oculta/minimizada: não consome CPU renderizando.
      if (typeof document !== 'undefined' && document.hidden) return;
      // Teto de FPS: o dt acumulado mantém a animação em tempo real;
      // apenas a rasterização (caro em SwiftShader) é limitada.
      const agora = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (agora - ultimoRenderMs < frameMs) return;
      ultimoRenderMs = agora;
      const dt = relogio.getDelta();
      if (dt > 0.1) return; // aba inativa: não acumula salto
      mixerRef.mixer.update(dt);
      renderer.render(scene, camera);
    }

    function iniciarLoop() {
      if (rafId == null && !destruido) {
        relogio.start();
        rafId = requestAnimationFrame(loop);
      }
    }

    const io = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
          visivel = entries.some((en) => en.isIntersecting);
          if (visivel) iniciarLoop();
        }, { threshold: 0.05 })
      : null;
    if (io) io.observe(wrap);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(ajustarCamera) : null;
    if (ro) ro.observe(wrap);

    const pronto = carregarModelo(THREE, urlModelo).then((modelo) => {
      if (destruido) return null;
      const personagem = modelo.cena;
      personagem.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) o.frustumCulled = false; });
      personagem.scale.setScalar(1.15);
      personagem.updateMatrixWorld(true);
      personagem.traverse((o) => {
        if (!o.isMesh || !o.parent || !o.parent.isBone) return;
        o.position.add(o.parent.worldToLocal(new THREE.Vector3(0, 0, 0)));
      });
      scene.add(personagem);
      personagem.updateMatrixWorld(true);
      boundsPersonagem = new THREE.Box3().setFromObject(personagem);

      const mixer = new THREE.AnimationMixer(personagem);
      const porNome = {};
      modelo.animations.forEach((c) => { porNome[c.name] = c; });
      const acoes = {};
      ['idle', 'waiting', 'success', 'error', 'sleeping', 'waking'].forEach((nome) => {
        const clip = porNome[nome] || modelo.animations[0];
        if (clip) acoes[nome] = mixer.clipAction(clip);
      });
      mixerRef.mixer = mixer;

      const Ctrl = root.CDSinhoAnimationController;
      if (Ctrl && Ctrl.criarControlador) {
        mixerRef.controller = Ctrl.criarControlador(acoes, { transicao: cfg.transicao });
        if (mixer.addEventListener) {
          mixer.addEventListener('finished', (ev) => {
            if (mixerRef.controller && ev && ev.action) {
              mixerRef.controller.notificarConcluida(ev.action);
            }
          });
        }
      }
      if (mixerRef.controller) mixerRef.controller.definirEstado(cfg.estadoInicial || 'idle');
      ajustarCamera();
      iniciarLoop();
      if (cfg.aoPronto) cfg.aoPronto(mixerRef.controller);
      return mixerRef.controller;
    }).catch((err) => {
      console.error('[CDSinho3D][Renderer] Falha ao carregar modelo GLB:', urlModelo, err && err.message ? err.message : err);
      if (cfg.aoErro) cfg.aoErro(err);
      return null;
    });

    return {
      definirEstado(estado) {
        if (mixerRef.controller) mixerRef.controller.definirEstado(estado);
      },
      estado() { return mixerRef.controller ? mixerRef.controller.estado() : 'carregando'; },
      controller() { return mixerRef.controller; },
      pronto,
      destruir() {
        if (destruido) return;
        destruido = true;
        if (rafId != null) cancelAnimationFrame(rafId);
        rafId = null;
        if (io) io.disconnect();
        if (ro) ro.disconnect();
        if (mixerRef.mixer) mixerRef.mixer.stopAllAction();
        if (renderer) {
          renderer.dispose();
          if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
        }
        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      }
    };
  }

  return { criar, MODELO_URL_PADRAO };
}));
