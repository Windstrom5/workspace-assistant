// A small room with an original character made of simple shapes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const FPS = 30, SPEED = 0.9;
// Where the character can go: [x, z, direction to face, side of the desk].
const SPOTS = {
  seat: [-1.1, -1.22, 0, 'back'], shelf: [1.55, -1.2, Math.PI, 'back'], window: [0.35, -1.45, Math.PI, 'back'],
  rug: [0.7, 0.75, 0.2, 'front'], plant: [-1.55, 0.75, -0.9, 'front'], hello: [0.1, 1.05, 0, 'front'],
};
const SIDE = [0.15, -1.22], HUB = [0.55, 0.5]; // the way around the desk

const paint = (c, more) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...more });
function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
const box = (w, h, d, r = 0.02) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2));

export class Room {
  constructor(canvas, complain) {
    this.canvas = canvas; this.complain = complain;
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.gl.shadowMap.enabled = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 40);
    this.accent = paint('#7c5cff');
    this.build(); this.character();
    this.phase = 'idle'; this.path = []; this.spot = 'rug'; this.t = 0; this.since = 0; this.rest = 3; this.sit = 0; this.file = '';
    this.on = true; this.last = 0;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = (ms) => {
      requestAnimationFrame(loop);
      if (!this.on || document.hidden || ms - this.last < 1000 / FPS - 2) return;
      const dt = Math.min((ms - this.last) / 1000, 0.1);
      this.last = ms; this.step(dt); this.gl.render(this.scene, this.camera);
    };
    requestAnimationFrame(loop);
  }

  build() {
    const s = this.scene, wood = paint('#a9744f'), dark = paint('#3b3650'), wall = paint('#6f6694'), white = paint('#efeaf7');
    this.sky = new THREE.MeshBasicMaterial({ color: '#8fc7ff' });
    this.sun = new THREE.DirectionalLight('#fff1dd', 2.2); this.sun.position.set(2.5, 5, 4); this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024); this.sun.shadow.normalBias = 0.03;
    Object.assign(this.sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
    this.fill = new THREE.HemisphereLight('#dcd6ff', '#5b4a44', 1.4);
    this.lamp = new THREE.PointLight('#ffc98a', 0, 5); this.lamp.position.set(-1.75, 1.35, -0.6);
    s.add(this.sun, this.fill, this.lamp);

    part(s, box(5, 0.1, 4.2), wood, 0, -0.05, 0.1);
    part(s, box(5, 3, 0.1), wall, 0, 1.5, -2);
    part(s, box(0.1, 3, 4.2), wall, -2.5, 1.5, 0.1);
    const rug = part(s, new THREE.CylinderGeometry(0.85, 0.85, 0.02, 48), this.accent, 0.7, 0.01, 0.75); rug.castShadow = false;
    // window
    part(s, box(1.3, 1.1, 0.06), white, 0.35, 1.7, -1.94);
    const glass = part(s, new THREE.PlaneGeometry(1.16, 0.96), this.sky, 0.35, 1.7, -1.9); glass.castShadow = glass.receiveShadow = false;
    part(s, box(0.04, 0.96, 0.03), white, 0.35, 1.7, -1.88); part(s, box(1.16, 0.04, 0.03), white, 0.35, 1.7, -1.88);
    // desk, laptop, lamp, stool
    part(s, box(1.5, 0.06, 0.6), wood, -1.1, 0.62, -0.62);
    for (const x of [-1.78, -0.42]) for (const z of [-0.85, -0.39]) part(s, box(0.06, 0.6, 0.06), dark, x, 0.3, z);
    part(s, box(0.46, 0.02, 0.3), dark, -1.1, 0.66, -0.66);
    const lid = part(s, box(0.46, 0.3, 0.02), dark, -1.1, 0.8, -0.48); lid.rotation.x = 0.25;
    this.screen = new THREE.MeshBasicMaterial({ color: '#20304a' });
    const face = part(s, new THREE.PlaneGeometry(0.42, 0.26), this.screen, -1.1, 0.8, -0.495); face.rotation.set(-0.25, Math.PI, 0); face.castShadow = false;
    part(s, new THREE.CylinderGeometry(0.08, 0.09, 0.03, 24), dark, -1.7, 0.665, -0.6);
    part(s, new THREE.CylinderGeometry(0.012, 0.012, 0.36, 12), dark, -1.7, 0.84, -0.6);
    this.shade = part(s, new THREE.ConeGeometry(0.13, 0.15, 24, 1, true), paint('#ffd9a0', { side: THREE.DoubleSide, emissive: '#ffb45e', emissiveIntensity: 0 }), -1.7, 1.05, -0.6);
    part(s, new THREE.CylinderGeometry(0.22, 0.2, 0.3, 32), this.accent, -1.1, 0.15, -1.25);
    // bookshelf
    part(s, box(1.1, 1.7, 0.04), wood, 1.7, 0.85, -1.9);
    for (const x of [1.17, 2.23]) part(s, box(0.05, 1.7, 0.3), wood, x, 0.85, -1.78);
    const spines = ['#e2725b', '#e9b44c', '#5fa8a0', '#efeaf7', '#7a8fd6'].map((c) => paint(c));
    for (let y = 0; y < 4; y++) {
      part(s, box(1.06, 0.04, 0.3), wood, 1.7, 0.05 + y * 0.53, -1.78);
      if (y === 3) continue;
      for (let n = 0; n < 11; n++) {
        const h = 0.26 + ((n * 7 + y * 5) % 5) * 0.03;
        part(s, box(0.06, h, 0.2, 0.008), spines[(n * 3 + y) % 5], 1.27 + n * 0.085, 0.07 + y * 0.53 + h / 2, -1.77);
      }
    }
    // plant
    part(s, new THREE.CylinderGeometry(0.17, 0.13, 0.28, 24), white, -2.05, 0.14, 1.2);
    const leaf = paint('#4f9d69');
    for (let n = 0; n < 7; n++) {
      const l = part(s, new THREE.SphereGeometry(0.1, 16, 12), leaf, -2.05 + Math.cos(n * 0.9) * 0.12, 0.5 + (n % 3) * 0.08, 1.2 + Math.sin(n * 0.9) * 0.12);
      l.scale.set(0.5, 1.9, 0.5); l.rotation.set(Math.sin(n * 0.9) * 0.6, 0, -Math.cos(n * 0.9) * 0.6);
    }
    this.daylight();
  }

  /** The light follows the computer's clock. */
  daylight() {
    const d = new Date(), h = d.getHours() + d.getMinutes() / 60;
    const day = THREE.MathUtils.clamp(Math.min(h - 5.5, 19 - h) / 1.5, 0, 1), dusk = day > 0 && day < 1;
    this.sun.intensity = 0.25 + 2 * day; this.fill.intensity = 0.55 + 0.9 * day;
    this.lamp.intensity = 5 * (1 - day); this.shade.material.emissiveIntensity = 1 - day;
    this.sky.color.set(dusk ? '#f0a878' : day ? '#8fc7ff' : '#1a2244');
    this.scene.background = new THREE.Color(day > 0.5 ? '#cfc6ea' : '#211d30');
    this.lit = Date.now();
  }

  character() {
    const g = this.body = new THREE.Group(), skin = paint('#f4eefc'), ink = paint('#2b2540', { roughness: 0.3 }), blush = paint('#ffb3c1');
    this.own = new THREE.Group(); // the built-in character, hidden while the user's model is shown
    g.add(this.own); g.position.set(0.7, 0, 0.75); this.scene.add(g);
    this.torso = new THREE.Group(); this.torso.position.y = 0.16; this.own.add(this.torso);
    const b = part(this.torso, new THREE.SphereGeometry(0.3, 40, 28), skin, 0, 0.32, 0); b.scale.set(1, 1.12, 0.92);
    const scarf = part(this.torso, new THREE.TorusGeometry(0.26, 0.045, 14, 40), this.accent, 0, 0.18, 0); scarf.rotation.x = Math.PI / 2;
    part(this.torso, box(0.09, 0.2, 0.04), this.accent, 0.12, 0.08, 0.25).rotation.x = -0.15;
    this.eyes = [-0.1, 0.1].map((x) => { const e = part(this.torso, new THREE.SphereGeometry(0.036, 20, 16), ink, x, 0.39, 0.262); e.scale.z = 0.5; return e; });
    for (const x of [-0.17, 0.17]) part(this.torso, new THREE.SphereGeometry(0.035, 16, 12), blush, x, 0.32, 0.235).scale.z = 0.3;
    this.mouth = part(this.torso, new THREE.TorusGeometry(0.03, 0.008, 8, 20, Math.PI), ink, 0, 0.33, 0.274); this.mouth.rotation.z = Math.PI;
    this.stem = new THREE.Group(); this.stem.position.y = 0.64; this.torso.add(this.stem);
    part(this.stem, new THREE.CylinderGeometry(0.012, 0.016, 0.16, 10), ink, 0, 0.08, 0);
    this.bulb = part(this.stem, new THREE.SphereGeometry(0.05, 20, 16), paint('#ffffff', { emissive: '#7c5cff', emissiveIntensity: 0.8 }), 0, 0.19, 0);
    const limb = (x, y, length, parent, colour) => {
      const j = new THREE.Group(); j.position.set(x, y, 0); parent.add(j);
      part(j, new THREE.CapsuleGeometry(0.05, length, 6, 14), colour, 0, -length / 2 - 0.02, 0);
      return j;
    };
    this.arms = [limb(-0.28, 0.34, 0.16, this.torso, skin), limb(0.28, 0.34, 0.16, this.torso, skin)];
    this.legs = [limb(-0.12, 0.2, 0.08, this.own, ink), limb(0.12, 0.2, 0.08, this.own, ink)];
  }

  // ---- from the app
  mood(phase) {
    if (phase === this.phase) return;
    this.phase = phase; this.since = 0;
    const to = { working: 'seat', waiting: 'hello', done: 'hello', error: 'rug' }[phase];
    if (to) this.go(to);
    this.rest = 4;
  }
  show(on) { this.on = on; if (on) this.resize(); }
  colour(c) { this.accent.color.set(c); this.bulb.material.emissive.set(c); }

  async model(file) {
    if (file === this.file) return;
    this.file = file;
    this.drop();
    if (!file) return;
    try {
      const g = await new GLTFLoader().loadAsync(`/model?${Date.now()}`);
      if (file !== this.file) return; // another one was picked meanwhile
      const m = g.scene, size = new THREE.Box3().setFromObject(m), k = 1.05 / (size.max.y - size.min.y);
      if (!Number.isFinite(k)) throw new Error('it holds no visible shape');
      m.scale.multiplyScalar(k);
      const fit = new THREE.Box3().setFromObject(m), mid = fit.getCenter(new THREE.Vector3());
      m.position.x -= mid.x; m.position.z -= mid.z; m.position.y -= fit.min.y;
      m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      this.guest = new THREE.Group(); this.guest.add(m); this.body.add(this.guest); this.own.visible = false;
      const clip = g.animations.find((a) => /idle/i.test(a.name)) || g.animations[0];
      if (clip) { this.mixer = new THREE.AnimationMixer(m); this.mixer.clipAction(clip).play(); }
    } catch (e) {
      if (file === this.file) { this.drop(); this.complain(`The 3D model could not be opened: ${e.message}`); }
    }
  }
  drop() {
    this.mixer?.stopAllAction(); this.mixer = null; this.own.visible = true;
    if (!this.guest) return;
    this.body.remove(this.guest);
    this.guest.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [o.material].flat()) if (m) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); }
    });
    this.guest = null;
  }

  // ---- movement
  go(name) {
    if (name === this.spot && !this.path.length) return;
    const p = this.body.position, to = SPOTS[name], from = p.z < -0.35 ? 'back' : 'front';
    this.path = [];
    if (from !== to[3]) this.path.push(...(from === 'back' ? [SIDE, HUB] : [HUB, SIDE]));
    this.path.push([to[0], to[1]]);
    this.spot = name;
  }

  step(dt) {
    this.t += dt; this.since += dt;
    if (Date.now() - this.lit > 60000) this.daylight();
    const g = this.body, still = this.calm.matches, t = still ? 0 : this.t;
    let walking = false, face = SPOTS[this.spot][2];
    if (this.path.length && this.sit < 0.05) {
      const [x, z] = this.path[0], dx = x - g.position.x, dz = z - g.position.z, far = Math.hypot(dx, dz), move = still ? far : SPEED * dt;
      if (far <= move || far < 0.01) { g.position.x = x; g.position.z = z; this.path.shift(); }
      else { g.position.x += dx / far * move; g.position.z += dz / far * move; walking = true; face = Math.atan2(dx, dz); }
    } else if (!this.path.length && this.phase === 'idle' && !still && (this.rest -= dt) < 0) {
      const free = ['rug', 'plant', 'shelf', 'window', 'hello'].filter((n) => n !== this.spot);
      this.go(free[Math.floor(Math.random() * free.length)]); this.rest = 8 + Math.random() * 14;
    }
    const ease = 1 - Math.exp(-dt * 9), turn = Math.atan2(Math.sin(face - g.rotation.y), Math.cos(face - g.rotation.y));
    g.rotation.y += turn * ease;
    const seated = this.spot === 'seat' && !this.path.length;
    this.sit += ((seated ? 1 : 0) - this.sit) * ease;
    const here = !this.path.length, p = here ? this.phase : 'walk', step = Math.sin(t * 9);
    const hop = p === 'done' && this.since < 4 && !still ? Math.abs(Math.sin(t * 6)) * 0.12 : 0;
    g.position.y = 0.27 * this.sit + hop + (walking ? Math.abs(step) * 0.025 : 0);

    const to = (o, axis, v) => { o.rotation[axis] += (v - o.rotation[axis]) * ease; };
    const [left, right] = this.arms, wave = p === 'waiting' ? -2.7 + Math.sin(t * 7) * 0.25 : 0, up = p === 'done' && this.since < 4;
    const typing = p === 'working' && seated;
    to(left, 'x', typing ? -1.25 + Math.sin(t * 17) * 0.12 : walking ? step * 0.6 : up ? -2.7 : 0);
    to(right, 'x', typing ? -1.25 + Math.sin(t * 17 + 2) * 0.12 : walking ? -step * 0.6 : up ? -2.7 : wave);
    to(left, 'z', typing ? 0.25 : -0.25); to(right, 'z', typing ? -0.25 : 0.25);
    this.legs.forEach((l, n) => to(l, 'x', this.sit > 0.5 ? -1.4 : walking ? (n ? step : -step) * 0.7 : 0));
    to(this.torso, 'x', p === 'error' ? 0.22 : typing ? 0.08 : 0);
    to(this.torso, 'z', p === 'idle' ? Math.sin(t * 0.8) * 0.04 : 0);
    this.torso.scale.y = 1 + Math.sin(t * 2.2) * 0.012;
    this.stem.rotation.z = Math.sin(t * 2.5) * 0.12 + (p === 'error' ? 0.6 : 0);
    const blink = !still && t % 4.1 < 0.12 ? 0.1 : 1;
    for (const e of this.eyes) e.scale.y = blink * (p === 'error' ? 0.6 : 1);
    this.mouth.rotation.z = p === 'error' ? 0 : Math.PI;
    this.bulb.material.emissiveIntensity = p === 'waiting' ? 1.2 + Math.sin(t * 6) : typing ? 0.9 + Math.sin(t * 3) * 0.4 : 0.6;
    this.screen.color.set(typing ? '#7fd1ff' : '#20304a');
    this.mixer?.update(still ? 0 : dt);
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement;
    if (!w || !h) return;
    this.gl.setSize(w, h, false);
    // Far enough back that the whole room fits, also in a tall narrow panel.
    const c = this.camera, half = Math.tan(THREE.MathUtils.degToRad(c.fov / 2)), far = Math.max(2.1 / half, 2.55 / (half * (w / h)));
    c.aspect = w / h;
    c.position.set(1.6, 1.9, 5.2).setLength(far + 1); c.lookAt(-0.1, 0.95, -0.2);
    c.updateProjectionMatrix();
  }
}
