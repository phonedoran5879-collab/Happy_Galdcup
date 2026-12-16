// 3D 무대: 경기장, 아바타, 카드, 투표 연출, 꽃가루
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { renderCardCanvas, renderBackCanvas, FONT, rr } from './cardArt.js';

const CARD_W = 1.6, CARD_H = 1.6 * 716 / 512;
const STAGE_Y = 0.4, POD_TOP = 1.4, CARD_Y = 4.15;
const POD = { A: new THREE.Vector3(-2.6, 0, 0), B: new THREE.Vector3(2.6, 0, 0) };
const SIDE_COLOR = { A: 0x4dabff, B: 0xff5d73 };
const easeOut = k => 1 - Math.pow(1 - k, 3);
const easeOutBack = k => { const c = 1.7; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
const easeInOut = k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

function textSprite(text, { size = 46, color = '#fff', bg = 'rgba(10,4,24,.6)', height = 0.3, weight = 800, glow = 1 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `${weight} ${size}px ${FONT}`;
  const pad = Math.round(size * 0.45);
  const w = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const h = Math.ceil(size * 1.5);
  c.width = w; c.height = h;
  ctx.font = `${weight} ${size}px ${FONT}`;
  if (bg) { rr(ctx, 0, 0, w, h, h / 2); ctx.fillStyle = bg; ctx.fill(); }
  ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + size * 0.05);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: glow === 1 });
  if (glow !== 1) mat.color.setScalar(glow);
  const s = new THREE.Sprite(mat);
  s.scale.set(height * w / h, height, 1);
  return s;
}

function disposeTree(obj) {
  obj.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    mats.forEach(m => { if (m.map && m.map.userData?.own) m.map.dispose(); m.dispose(); });
  });
}

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.1;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0716);
    this.scene.fog = new THREE.FogExp2(0x0b0716, 0.04);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    this.camPos = new THREE.Vector3(0, 3.4, 10.5);
    this.camLook = new THREE.Vector3(0, 2.4, 0);
    this.curLook = this.camLook.clone();
    this.camera.position.copy(this.camPos);

    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.8, 0.55, 0.88);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.clock = new THREE.Clock();
    this.tweens = [];
    this.avatars = new Map();
    this.statusSprites = new Map();
    this.cards = { A: null, B: null };
    this.cardKey = null;
    this.carouselKey = '';
    this.viewShift = 0; this.viewShiftTarget = 0;
    this.onCardTap = null;

    const back = document.createElement('canvas'); back.width = 512; back.height = 716;
    renderBackCanvas(back);
    this.backTex = new THREE.CanvasTexture(back);
    this.backTex.colorSpace = THREE.SRGBColorSpace;
    this.glowTex = this.makeGlowTexture();

    this.buildWorld();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.raycaster = new THREE.Raycaster();
    canvas.addEventListener('pointerup', e => this.onTap(e));
    r.setAnimationLoop(() => this.tick());
  }

  makeGlowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.45, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    return t;
  }

  buildWorld() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0x9a88ff, 0x1a0a2a, 0.9));
    const key = new THREE.DirectionalLight(0xfff0e0, 1.4);
    key.position.set(2, 10, 7);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 30 });
    s.add(key);

    for (const side of ['A', 'B']) {
      const sp = new THREE.SpotLight(SIDE_COLOR[side], 90, 0, 0.5, 0.6, 2);
      sp.position.set(POD[side].x * 1.2, 8, 3);
      sp.target.position.set(POD[side].x, 1.4, 0);
      s.add(sp, sp.target);
    }

    // 바닥 + 네온 그리드
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64),
      new THREE.MeshStandardMaterial({ color: 0x120a22, roughness: 0.3, metalness: 0.5 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    s.add(floor);
    const grid = new THREE.GridHelper(80, 80, 0x5a2fb0, 0x2a1450);
    grid.position.y = 0.01; grid.material.transparent = true; grid.material.opacity = 0.5;
    s.add(grid);

    // 원형 무대
    const stage = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.9, STAGE_Y, 72),
      new THREE.MeshStandardMaterial({ color: 0x1c1035, roughness: 0.25, metalness: 0.6 }));
    stage.position.y = STAGE_Y / 2; stage.receiveShadow = true;
    s.add(stage);
    const ringMat = c => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.4 });
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(6.55, 0.05, 8, 128), ringMat(0xb57cff));
    ring1.rotation.x = Math.PI / 2; ring1.position.y = STAGE_Y + 0.01; s.add(ring1);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(3.6, 0.03, 8, 128), ringMat(0x22d3ee));
    ring2.rotation.x = Math.PI / 2; ring2.position.y = STAGE_Y + 0.01; s.add(ring2);
    this.ring2 = ring2;

    // 발표자 단상
    this.podRings = {};
    for (const side of ['A', 'B']) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, POD_TOP - STAGE_Y, 48),
        new THREE.MeshStandardMaterial({ color: 0x24143f, roughness: 0.3, metalness: 0.7 }));
      pod.position.set(POD[side].x, STAGE_Y + (POD_TOP - STAGE_Y) / 2, 0);
      pod.castShadow = pod.receiveShadow = true;
      s.add(pod);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.96, 0.045, 8, 64), ringMat(SIDE_COLOR[side]));
      rim.rotation.x = Math.PI / 2; rim.position.set(POD[side].x, POD_TOP, 0);
      s.add(rim);
      this.podRings[side] = rim;
      const label = textSprite(side === 'A' ? 'BLUE' : 'RED', { size: 40, bg: null, color: side === 'A' ? '#8fd0ff' : '#ff9aa8', height: 0.22, glow: 1.8 });
      label.position.set(POD[side].x, 0.9, 1.2);
      s.add(label);
    }

    // 우승 단상 (최종 결과에서 솟아오름)
    this.pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.2, 1, 48),
      new THREE.MeshStandardMaterial({ color: 0x3a2400, roughness: 0.25, metalness: 0.9, emissive: 0xffb020, emissiveIntensity: 0.25 }));
    this.pedestal.position.set(0, STAGE_Y, -0.8);
    this.pedestal.scale.y = 0.001;
    s.add(this.pedestal);
    this.pedestalK = 0;

    // 네온 간판
    const sign = document.createElement('canvas'); sign.width = 2048; sign.height = 512;
    const ctx = sign.getContext('2d');
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = '#ff4fd8'; ctx.shadowBlur = 40;
    ctx.fillStyle = '#ffd1f6'; ctx.font = `800 110px ${FONT}`;
    ctx.fillText('행복한 서버', 1024, 120);
    ctx.shadowColor = '#7c4dff'; ctx.shadowBlur = 60;
    ctx.fillStyle = '#fff3b0'; ctx.font = `900 260px ${FONT}`;
    ctx.fillText('갈드컵', 1024, 340);
    this.signTex = new THREE.CanvasTexture(sign);
    this.signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshBasicMaterial({ map: this.signTex, transparent: true, toneMapped: false, depthWrite: false });
    signMat.color.setScalar(1.6);
    this.sign = new THREE.Mesh(new THREE.PlaneGeometry(12, 3), signMat);
    this.sign.position.set(0, 7.3, -7);
    s.add(this.sign);
    this.redrawSignLater = () => {
      // 폰트가 늦게 로드되면 간판을 다시 그림
      ctx.clearRect(0, 0, 2048, 512);
      ctx.shadowColor = '#ff4fd8'; ctx.shadowBlur = 40;
      ctx.fillStyle = '#ffd1f6'; ctx.font = `800 110px ${FONT}`; ctx.fillText('행복한 서버', 1024, 120);
      ctx.shadowColor = '#7c4dff'; ctx.shadowBlur = 60;
      ctx.fillStyle = '#fff3b0'; ctx.font = `900 260px ${FONT}`; ctx.fillText('갈드컵', 1024, 340);
      this.signTex.needsUpdate = true;
    };
    document.fonts?.ready.then(this.redrawSignLater);

    // 뒤쪽 빛 기둥 (이퀄라이저처럼 움직임)
    this.pillars = [];
    for (let i = -6; i <= 6; i++) {
      const col = i % 2 ? 0xff4fd8 : 0x22d3ee;
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1, 0.14),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 2.2 }));
      m.position.set(i * 1.35, 0, -6.4 - Math.abs(i) * 0.12);
      m.userData.phase = Math.random() * 10;
      s.add(m);
      this.pillars.push(m);
    }

    // 떠다니는 먼지
    const N = 500, pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2, rad = 2 + Math.random() * 14;
      pos[i * 3] = Math.cos(a) * rad; pos[i * 3 + 1] = Math.random() * 10; pos[i * 3 + 2] = Math.sin(a) * rad - 2;
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(pg, new THREE.PointsMaterial({
      size: 0.06, color: 0xc7a6ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, map: this.glowTex,
    }));
    s.add(this.dust);

    // VS
    this.vs = textSprite('VS', { size: 130, bg: null, color: '#fff3b0', height: 0.9, weight: 900, glow: 2.2 });
    this.vs.position.set(0, CARD_Y, 0.4);
    this.vs.visible = false;
    this.vsBase = this.vs.scale.clone();
    s.add(this.vs);

    // 로비 카드 회전목마
    this.carousel = new THREE.Group();
    this.carousel.position.set(0, 3.6, -2.2);
    s.add(this.carousel);

    // 꽃가루
    const CN = 400;
    this.confetti = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.07, 0.13),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), CN);
    this.confetti.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confetti.frustumCulled = false;
    this.cData = Array.from({ length: CN }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), life: 0 }));
    const palette = [0xffd43b, 0xff5d73, 0x4dabff, 0x51cf66, 0xcc5de8, 0xffffff, 0xff922b];
    const tmp = new THREE.Color();
    for (let i = 0; i < CN; i++) this.confetti.setColorAt(i, tmp.setHex(palette[i % palette.length]).multiplyScalar(1.4));
    this.cIdx = 0;
    this.dummy = new THREE.Object3D();
    s.add(this.confetti);
  }

  /* ---------- 아바타 ---------- */
  makeAvatar(p) {
    const g = new THREE.Group();
    const col = new THREE.Color(p.color);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.45, 8, 20),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.35, metalness: 0.1, emissive: col, emissiveIntensity: 0.12 }));
    body.position.y = 0.55; body.castShadow = true;
    g.add(body);
    const eyeW = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
    const eyeB = new THREE.MeshBasicMaterial({ color: 0x111111 });
    const eyes = new THREE.Group();
    for (const x of [-0.11, 0.11]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), eyeW);
      e.position.set(x, 0, 0);
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 8), eyeB);
      pu.position.set(x, 0, 0.05);
      eyes.add(e, pu);
    }
    eyes.position.set(0, 0.78, 0.27);
    body.add(eyes); eyes.position.y -= 0.55;
    const name = textSprite(p.name, { size: 40, height: 0.26, color: '#fff', bg: 'rgba(10,4,24,.65)' });
    name.position.y = 1.38;
    g.add(name);
    g.userData = { target: new THREE.Vector3(), ry: 0, body, eyes, bob: Math.random() * 6, blink: 2 + Math.random() * 3, name: p.name, color: p.color };
    return g;
  }

  syncPlayers(players, phase, pres, final) {
    const ids = new Set(players.map(p => p.id));
    for (const [id, av] of this.avatars) {
      if (!ids.has(id)) { this.scene.remove(av); disposeTree(av); this.avatars.delete(id); this.setStatus(id, null); }
    }
    for (const p of players) {
      const av = this.avatars.get(p.id);
      if (!av) {
        const a = this.makeAvatar(p);
        a.position.set((Math.random() - 0.5) * 6, STAGE_Y, 7);
        this.scene.add(a);
        this.avatars.set(p.id, a);
      } else if (av.userData.name !== p.name) {
        this.scene.remove(av); disposeTree(av); this.avatars.delete(p.id);
        const a = this.makeAvatar(p); a.position.copy(av.position); this.scene.add(a); this.avatars.set(p.id, a);
      }
    }
    const place = (id, x, y, z, ry) => { const a = this.avatars.get(id); if (a) { a.userData.target.set(x, y, z); a.userData.ry = ry; } };
    let audience = [];
    if (phase === 'final' && final) {
      const rk = final.ranking.map(r => r.id).filter(id => ids.has(id));
      if (rk[0]) place(rk[0], 0, STAGE_Y + 1.6, -0.8, 0);
      if (rk[1]) place(rk[1], POD.A.x, POD_TOP, 0, 0.25);
      if (rk[2]) place(rk[2], POD.B.x, POD_TOP, 0, -0.25);
      audience = rk.slice(3);
      this.pedestalK = 1;
    } else if (phase !== 'lobby' && pres) {
      place(pres.A, POD.A.x, POD_TOP, 0, 0.3);
      place(pres.B, POD.B.x, POD_TOP, 0, -0.3);
      audience = players.map(p => p.id).filter(id => id !== pres.A && id !== pres.B);
      this.pedestalK = 0;
    } else {
      const n = players.length;
      players.forEach((p, i) => place(p.id, (i - (n - 1) / 2) * 1.15, STAGE_Y, 1.6 + Math.abs(i - (n - 1) / 2) * 0.12, 0));
      this.pedestalK = 0;
    }
    const n = audience.length;
    audience.forEach((id, i) => {
      const x = (i - (n - 1) / 2) * 1.25;
      place(id, x, STAGE_Y, 4.3 - Math.abs(x) * 0.15, Math.PI + x * 0.05);
    });
  }

  setStatus(id, text) {
    const cur = this.statusSprites.get(id);
    if (cur && cur.userData.text === text) return;
    if (cur) { cur.parent?.remove(cur); disposeTree(cur); this.statusSprites.delete(id); }
    if (!text) return;
    const av = this.avatars.get(id);
    if (!av) return;
    const sp = textSprite(text, { size: 60, bg: 'rgba(255,255,255,.9)', color: '#222', height: 0.34 });
    sp.position.set(0.45, 1.05, 0);
    sp.userData.text = text;
    av.add(sp);
    this.statusSprites.set(id, sp);
  }
  clearStatuses() { for (const id of [...this.statusSprites.keys()]) this.setStatus(id, null); }

  /* ---------- 카드 ---------- */
  makeCard(card, side) {
    const holder = new THREE.Group();
    holder.position.set(POD[side].x, CARD_Y, 0.2);
    const glowMat = new THREE.MeshBasicMaterial({ map: this.glowTex, color: SIDE_COLOR[side], transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.85 });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W * 1.9, CARD_H * 1.6), glowMat);
    glow.position.z = -0.15;
    holder.add(glow);

    const fc = document.createElement('canvas'); fc.width = 512; fc.height = 716;
    const frontTex = new THREE.CanvasTexture(fc);
    frontTex.colorSpace = THREE.SRGBColorSpace;
    frontTex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    frontTex.userData.own = true;
    renderCardCanvas(fc, card).then(() => { frontTex.needsUpdate = true; });
    const edge = new THREE.MeshStandardMaterial({ color: 0xd4a64a, metalness: 0.8, roughness: 0.3 });
    const front = new THREE.MeshStandardMaterial({ map: frontTex, emissive: 0xffffff, emissiveMap: frontTex, emissiveIntensity: 0.3, roughness: 0.45 });
    const back = new THREE.MeshStandardMaterial({ map: this.backTex, emissive: 0xffffff, emissiveMap: this.backTex, emissiveIntensity: 0.3, roughness: 0.45 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(CARD_W, CARD_H, 0.03), [edge, edge, edge, edge, front, back]);
    mesh.rotation.y = Math.PI;
    mesh.castShadow = true;
    mesh.userData.card = card;
    holder.add(mesh);
    holder.scale.setScalar(0.01);
    holder.userData = { mesh, glow, side, droop: 0, pulse: 0, t0: Math.random() * 5 };
    this.scene.add(holder);
    return holder;
  }

  showCards(a, b, key) {
    if (!a || !b || this.cardKey === key) return;
    this.removeCards(true);
    this.cardKey = key;
    this.cards.A = this.makeCard(a, 'A');
    this.cards.B = this.makeCard(b, 'B');
    ['A', 'B'].forEach((side, i) => {
      const h = this.cards[side];
      this.tween(0.55, k => h.scale.setScalar(0.01 + 0.99 * easeOutBack(k)), { delay: i * 0.15 });
      this.tween(1.1, k => { h.userData.mesh.rotation.y = Math.PI * 3 * (1 - easeOut(k)) + 0; }, { delay: 0.7 + i * 0.35 });
    });
    this.vs.visible = true;
    this.vs.scale.setScalar(0.001);
    this.tween(0.6, k => this.vs.scale.copy(this.vsBase).multiplyScalar(Math.max(0.001, easeOutBack(k))), { delay: 1.6 });
  }

  removeCards(instant = false) {
    for (const side of ['A', 'B']) {
      const h = this.cards[side];
      if (!h) continue;
      this.cards[side] = null;
      const kill = () => { this.scene.remove(h); disposeTree(h); };
      if (instant) kill();
      else this.tween(0.4, k => h.scale.setScalar(Math.max(0.001, 1 - easeOut(k))), { done: kill });
    }
    this.vs.visible = false;
  }
  clearCards() { if (this.cards.A || this.cards.B) this.removeCards(false); this.cardKey = null; }

  /* ---------- 로비 회전목마 ---------- */
  setCarousel(cards) {
    const list = (cards || []).slice(-12);
    const key = list.map(c => c.id).join(',');
    if (key === this.carouselKey) return;
    this.carouselKey = key;
    for (const ch of [...this.carousel.children]) { this.carousel.remove(ch); disposeTree(ch); }
    const n = list.length;
    const rad = Math.max(2.6, n * 0.42);
    list.forEach((card, i) => {
      const c = document.createElement('canvas'); c.width = 320; c.height = 448;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace; tex.userData.own = true;
      renderCardCanvas(c, card).then(() => { tex.needsUpdate = true; });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(CARD_W * 0.85, CARD_H * 0.85),
        new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35, side: THREE.DoubleSide }));
      const a = (i / n) * Math.PI * 2;
      m.position.set(Math.sin(a) * rad, Math.sin(i * 1.7) * 0.2, Math.cos(a) * rad);
      m.rotation.y = a;
      m.userData.card = card;
      this.carousel.add(m);
    });
  }

  /* ---------- 카메라 ---------- */
  setCamera(name, sideX = 0) {
    const P = {
      lobby: [[0, 3.4, 10.5], [0, 2.4, 0]],
      intro: [[0, 3.0, 8.5], [0, 2.1, 0]],
      cards: [[0, 4.3, 10.8], [0, 3.0, 0]],
      result: [[sideX * 1.15, 3.9, 7.6], [sideX, 3.1, 0]],
      final: [[0, 3.6, 9.2], [0, 2.6, 0]],
    }[name] || [[0, 3.4, 10.5], [0, 2.4, 0]];
    this.camPos.set(...P[0]);
    this.camLook.set(...P[1]);
  }
  setViewShift(px) { this.viewShiftTarget = px; }

  /* ---------- 연출 ---------- */
  playVotes(ballots, pres) {
    (ballots || []).forEach((b, i) => {
      const av = this.avatars.get(b.voter);
      if (!av) return;
      const from = av.position.clone().add(new THREE.Vector3(0, 1.2, 0));
      const holder = this.cards[b.side];
      const to = holder ? holder.position.clone() : new THREE.Vector3(POD[b.side].x, POD_TOP + 1, 0);
      const mid = from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 2.5, 0));
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(av.userData.color).multiplyScalar(2.2), toneMapped: false }));
      orb.position.copy(from);
      this.scene.add(orb);
      const p = new THREE.Vector3();
      this.tween(0.95, k => {
        const u = 1 - k;
        p.set(0, 0, 0).addScaledVector(from, u * u).addScaledVector(mid, 2 * u * k).addScaledVector(to, k * k);
        orb.position.copy(p);
      }, {
        delay: 0.3 + i * 0.22, ease: easeInOut,
        done: () => {
          this.scene.remove(orb); disposeTree(orb);
          if (holder) holder.userData.pulse = 1;
          this.burst(to, 10, 2);
        },
      });
    });
  }

  celebrate(side) {
    const win = this.cards[side], lose = this.cards[side === 'A' ? 'B' : 'A'];
    if (win) { win.userData.pulse = 1.4; this.tween(0.6, k => { win.userData.glow.material.opacity = 0.85 + 0.9 * k; }); }
    if (lose) this.tween(0.9, k => { lose.userData.droop = easeOut(k); lose.userData.glow.material.opacity = 0.85 * (1 - k * 0.8); });
    const pos = win ? win.position : new THREE.Vector3(POD[side].x, POD_TOP + 1, 0);
    this.burst(pos, 90, 5);
  }

  celebrateAt(x, y, z, n = 120) { this.burst(new THREE.Vector3(x, y, z), n, 6); }

  burst(pos, n, power) {
    for (let i = 0; i < n; i++) {
      const d = this.cData[this.cIdx];
      this.cIdx = (this.cIdx + 1) % this.cData.length;
      d.p.copy(pos);
      d.v.set((Math.random() - 0.5) * power, Math.random() * power * 0.9 + 1.5, (Math.random() - 0.5) * power);
      d.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      d.w.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      d.life = 2.5 + Math.random() * 1.5;
    }
  }

  /* ---------- 입력 ---------- */
  onTap(e) {
    if (!this.onCardTap) return;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets = [this.cards.A?.userData.mesh, this.cards.B?.userData.mesh, ...this.carousel.children].filter(Boolean);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (hit?.object.userData.card) this.onCardTap(hit.object.userData.card);
  }

  /* ---------- 루프 ---------- */
  tween(dur, fn, { delay = 0, ease = k => k, done } = {}) { this.tweens.push({ t: -delay, dur, fn, ease, done }); }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.applyViewOffset();
  }
  applyViewOffset() {
    const w = innerWidth, h = innerHeight;
    if (this.viewShift > 0.5) this.camera.setViewOffset(w, h, 0, this.viewShift / 2, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i];
      tw.t += dt;
      if (tw.t < 0) continue;
      const k = Math.min(1, tw.t / tw.dur);
      tw.fn(tw.ease(k));
      if (k >= 1) { this.tweens.splice(i, 1); tw.done && tw.done(); }
    }

    // 아바타
    const lerpK = 1 - Math.exp(-4 * dt);
    for (const av of this.avatars.values()) {
      const u = av.userData;
      const dist = av.position.distanceTo(u.target);
      av.position.lerp(u.target, lerpK);
      let dr = u.ry - av.rotation.y;
      dr = Math.atan2(Math.sin(dr), Math.cos(dr));
      av.rotation.y += dr * lerpK;
      const hop = dist > 0.05 ? Math.abs(Math.sin(t * 12)) * 0.15 : 0;
      u.body.position.y = 0.55 + hop + Math.sin(t * 2 + u.bob) * 0.03;
      u.body.scale.set(1 + Math.sin(t * 2 + u.bob) * 0.02, 1 - Math.sin(t * 2 + u.bob) * 0.02, 1);
      u.blink -= dt;
      u.eyes.scale.y = u.blink < 0.12 ? 0.1 : 1;
      if (u.blink < 0) u.blink = 2 + Math.random() * 3.5;
    }

    // 카드
    for (const side of ['A', 'B']) {
      const h = this.cards[side];
      if (!h) continue;
      const u = h.userData;
      u.pulse = Math.max(0, u.pulse - dt * 2.5);
      const sc = 1 + u.pulse * 0.12;
      if (h.scale.x > 0.98) h.scale.setScalar(sc);
      h.position.y = CARD_Y + Math.sin(t * 1.6 + u.t0) * 0.08 - u.droop * 0.5;
      h.rotation.z = Math.sin(t * 1.1 + u.t0) * 0.03 + (side === 'A' ? 1 : -1) * u.droop * 0.25;
      h.rotation.x = u.droop * 0.35;
      h.rotation.y = (side === 'A' ? 0.12 : -0.12);
    }
    if (this.vs.visible) this.vs.material.rotation = Math.sin(t * 3) * 0.06;

    this.carousel.rotation.y += dt * 0.25;
    this.carousel.children.forEach((m, i) => { m.position.y = Math.sin(t * 1.3 + i) * 0.2; });

    this.pillars.forEach(p => { const k = 2.5 + Math.sin(t * 2.2 + p.userData.phase) * 1.6 + Math.sin(t * 5.1 + p.userData.phase * 2) * 0.6; p.scale.y = k; p.position.y = k / 2; });
    this.ring2.rotation.z += dt * 0.3;
    this.sign.position.y = 7.3 + Math.sin(t * 0.8) * 0.08;
    for (const side of ['A', 'B']) this.podRings[side].material.emissiveIntensity = 2 + Math.sin(t * 3 + (side === 'A' ? 0 : 1.5)) * 0.6;

    const pa = this.dust.geometry.attributes.position;
    for (let i = 0; i < pa.count; i++) { let y = pa.getY(i) + dt * 0.15; if (y > 10) y = 0; pa.setY(i, y); }
    pa.needsUpdate = true;

    // 우승 단상
    const ps = this.pedestal.scale.y + ((this.pedestalK ? 1.6 : 0.001) - this.pedestal.scale.y) * lerpK;
    this.pedestal.scale.y = ps;
    this.pedestal.position.y = STAGE_Y + ps / 2;

    // 꽃가루
    let any = false;
    this.cData.forEach((d, i) => {
      if (d.life > 0) {
        any = true;
        d.life -= dt;
        d.v.y -= 5.5 * dt;
        d.v.multiplyScalar(1 - 1.2 * dt);
        d.p.addScaledVector(d.v, dt);
        d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
        this.dummy.position.copy(d.p);
        this.dummy.rotation.copy(d.r);
        this.dummy.scale.setScalar(d.life > 0 ? Math.min(1, d.life) : 0);
      } else this.dummy.scale.setScalar(0);
      this.dummy.updateMatrix();
      this.confetti.setMatrixAt(i, this.dummy.matrix);
    });
    if (any || this._confettiWasActive) this.confetti.instanceMatrix.needsUpdate = true;
    this._confettiWasActive = any;

    // 카메라 (세로 화면이면 뒤로 물러남)
    const aspect = this.camera.aspect;
    const k = aspect >= 1.25 ? 1 : Math.min(2.1, (1.25 / aspect) * 0.85);
    const want = this.camLook.clone().add(this.camPos.clone().sub(this.camLook).multiplyScalar(Math.max(1, k)));
    want.x += Math.sin(t * 0.25) * 0.25;
    this.camera.position.lerp(want, 1 - Math.exp(-2.2 * dt));
    this.curLook.lerp(this.camLook, 1 - Math.exp(-2.5 * dt));
    this.camera.lookAt(this.curLook);
    if (Math.abs(this.viewShift - this.viewShiftTarget) > 0.5) {
      this.viewShift += (this.viewShiftTarget - this.viewShift) * (1 - Math.exp(-6 * dt));
      this.applyViewOffset();
    }

    this.composer.render(dt);
  }
}
