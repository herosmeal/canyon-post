// Canyon Post — game state, flight model, missions and scoring.
// Fixed-timestep simulation (60 Hz) decoupled from rendering; seeded world
// generation, so ?seed=N always builds the same canyon and ring layout.
import { clamp, wrapAngle, makeRng } from './rng.js';
import { terrainH, riverX, STRIP, MISSIONS, buildRings, buildScenery, buildClouds } from './world.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { Sound } from './audio.js';

const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') ?? 7) || 7;
const SHOT = params.get('shot');
const DT = 1 / 60;

const canvas = document.getElementById('game');
const renderer = new Renderer(canvas);
const input = new Input(canvas);
const sound = new Sound();
const fxRng = makeRng(SEED * 977 + 3);

function fitCanvas() {
  const scale = Math.min(innerWidth / 1280, innerHeight / 720);
  canvas.style.width = `${Math.floor(1280 * scale)}px`;
  canvas.style.height = `${Math.floor(720 * scale)}px`;
}
addEventListener('resize', fitCanvas);
fitCanvas();

function loadBest() {
  try { return JSON.parse(localStorage.getItem('canyon-post-best') ?? '[null,null,null]'); }
  catch { return [null, null, null]; }
}
function saveBest() {
  try { localStorage.setItem('canyon-post-best', JSON.stringify(state.best)); } catch { /* private mode */ }
}

const state = {
  screen: 'title', // title | briefing | fly | pause | help | results
  helpFrom: 'title',
  selected: 0,
  missionIdx: 0,
  plane: null,
  rings: buildRings(0, SEED),
  ringIdx: 0,
  scenery: buildScenery(SEED),
  clouds: buildClouds(SEED),
  score: 0, ringScore: 0, comboScore: 0, combo: 0, bestCombo: 0, ringsHit: 0,
  time: 0, animT: 0, windNow: 0, shake: 0, stallWarn: false,
  message: '', subMessage: '', msgT: 0,
  particles: [], buttons: [], mouse: null,
  cameraMode: 'chase', results: null, best: loadBest(),
  onGround: false, finished: false, resetCam: true,
};

function freshPlane(missionIdx) {
  const z = -260;
  return {
    x: riverX(z), y: 168, z,
    heading: Math.atan2(riverX(z + 60) - riverX(z), 60),
    pitch: 0.01, roll: 0, speed: 47, vspeed: 0,
    throttle: 0.72, fuel: MISSIONS[missionIdx].fuel, hull: 100,
    gear: 0, gearTarget: 0, flaps: false, prop: 0,
  };
}
state.plane = freshPlane(0);

function setMessage(main, sub = '', dur = 2.6) {
  state.message = main; state.subMessage = sub; state.msgT = dur;
}

function startMission(idx) {
  state.missionIdx = idx;
  state.selected = idx;
  state.plane = freshPlane(idx);
  state.rings = buildRings(idx, SEED);
  state.ringIdx = 0;
  state.score = 0; state.ringScore = 0; state.comboScore = 0;
  state.combo = 0; state.bestCombo = 0; state.ringsHit = 0;
  state.time = 0; state.particles = []; state.results = null;
  state.onGround = false; state.finished = false; state.shake = 0;
  state.cameraMode = 'chase'; state.resetCam = true;
  state.screen = 'fly';
  setMessage(MISSIONS[idx].short, 'Thread the golden rings, then land on the strip', 3.2);
}

function burst(x, y, z, kind, n, spread = 7) {
  for (let i = 0; i < n; i++) {
    state.particles.push({
      x, y, z,
      vx: (fxRng() * 2 - 1) * spread, vy: (fxRng() * 2 - 1) * spread * 0.7,
      vz: (fxRng() * 2 - 1) * spread,
      life: 0.9 + fxRng() * 0.8, maxLife: 1.7,
      size: kind === 'spark' ? 0.5 + fxRng() * 0.6 : 1.4 + fxRng() * 2.2,
      kind,
    });
  }
}

function finish(success, headline, landingLabel, landingScore) {
  if (state.finished) return;
  state.finished = true;
  const m = MISSIONS[state.missionIdx];
  const p = state.plane;
  const hullScore = success ? Math.round(p.hull * 2) : 0;
  const fuelScore = success ? Math.round(p.fuel * 1.5) : 0;
  const timeScore = success ? Math.max(0, Math.round((m.par - state.time) * 3)) : 0;
  const total = state.ringScore + state.comboScore + landingScore + hullScore + fuelScore + timeScore;
  const maxPossible = m.rings * 100 + Math.max(0, m.rings - 1) * 25 + 500 + 200 + 150 + 200;
  const frac = total / maxPossible;
  const grade = !success ? 'F' : frac > 0.82 ? 'S' : frac > 0.68 ? 'A' : frac > 0.52 ? 'B' : frac > 0.36 ? 'C' : 'D';
  const isBest = success && (state.best[state.missionIdx] == null || total > state.best[state.missionIdx]);
  if (isBest) { state.best[state.missionIdx] = total; saveBest(); }
  state.results = {
    success, headline, grade, total, isBest,
    ringsHit: state.ringsHit, ringsTotal: m.rings,
    ringScore: state.ringScore, comboScore: state.comboScore, bestCombo: state.bestCombo,
    landingLabel, landingScore, hull: p.hull, hullScore,
    time: state.time, par: m.par, timeScore, fuel: p.fuel, fuelScore,
  };
  state.screen = 'results';
  if (success) sound.success(); else sound.fail();
}

// Autopilot: flies the route for the title backdrop and screenshot setups.
function autopilotControls() {
  const p = state.plane;
  if (state.onGround) return { pitchInput: 0, rollInput: 0, rudder: 0, throttleDelta: -1 };
  // Path-following: track the line from the previous gate to the next one
  // (or the strip threshold), correcting cross-track error smoothly.
  let a, b, targetSpeed = 46;
  if (state.ringIdx < state.rings.length) {
    b = state.rings[state.ringIdx];
    a = state.ringIdx > 0 ? state.rings[state.ringIdx - 1]
      : { x: riverX(-260), y: 168, z: -260 };
  } else if (p.z < STRIP.z - 1000) {
    a = state.rings[state.rings.length - 1] ?? { x: riverX(2980), y: 150, z: 2980 };
    b = { x: STRIP.x, y: STRIP.alt + 82, z: STRIP.z - 1000 };
    targetSpeed = 40;
  } else {
    a = { x: STRIP.x, y: STRIP.alt + 82, z: STRIP.z - 1000 };
    b = { x: STRIP.x, y: STRIP.alt + 2, z: STRIP.z - 60 };
    targetSpeed = 33;
  }
  const dx = b.x - a.x, dz = b.z - a.z;
  const segLen = Math.hypot(dx, dz) || 1;
  const ux = dx / segLen, uz = dz / segLen;
  const along = (p.x - a.x) * ux + (p.z - a.z) * uz;
  const cross = uz * (p.x - a.x) - ux * (p.z - a.z); // + = east/right of track
  const segHeading = Math.atan2(dx, dz);
  const desiredHeading = segHeading - Math.atan2(cross, 58);
  const frac = clamp(along / segLen, 0, 1);
  const targetY = a.y + (b.y - a.y) * frac;
  const rollInput = clamp(wrapAngle(desiredHeading - p.heading) * 1.9 - p.roll * 0.30, -1, 1);
  let desiredPitch = clamp((targetY - p.y) * 0.006, -0.24, 0.19);
  if (state.ringIdx >= state.rings.length && p.y - STRIP.alt < 16) {
    desiredPitch = clamp(desiredPitch, -0.045, 0.10); // flare
  }
  const pitchInput = clamp((desiredPitch - p.pitch) * 3.0, -1, 1);
  let throttleDelta = clamp((targetSpeed - p.speed) * 0.02, -1, 1);
  if (state.ringIdx >= state.rings.length && p.y - STRIP.alt < 6) throttleDelta = -1;
  return { pitchInput, rollInput, rudder: 0, throttleDelta };
}

function playerControls() {
  let pitchInput = 0, rollInput = 0, rudder = 0, throttleDelta = 0;
  if (input.down('arrowup')) pitchInput += 1;
  if (input.down('arrowdown')) pitchInput -= 1;
  if (input.down('arrowleft', 'a')) rollInput -= 1;
  if (input.down('arrowright', 'd')) rollInput += 1;
  if (input.down('q')) rudder -= 1;
  if (input.down('e')) rudder += 1;
  if (input.down('w')) throttleDelta += 1;
  if (input.down('s')) throttleDelta -= 1;
  // Mouse steers when it strays from centre and no keys fight it.
  if (input.mouseSeen && pitchInput === 0 && rollInput === 0) {
    const mx = (input.mouseX - 0.5) * 2, my = (0.5 - input.mouseY) * 2;
    if (Math.abs(mx) > 0.14) rollInput = clamp((mx - Math.sign(mx) * 0.14) * 1.5, -1, 1);
    if (Math.abs(my) > 0.14) pitchInput = clamp((my - Math.sign(my) * 0.14) * 1.3, -1, 1);
  }
  return { pitchInput, rollInput, rudder, throttleDelta };
}

function step(dt, controls) {
  const p = state.plane;
  const m = MISSIONS[state.missionIdx];
  state.animT += dt;
  if (state.msgT > 0) state.msgT -= dt;
  state.shake = Math.max(0, state.shake - dt * 6);
  // Wind: steady crosswind + slow gusts, pushing east (+x).
  state.windNow = m.wind + Math.sin(state.animT * 0.35 + p.z * 0.001) * m.gust
    + Math.sin(state.animT * 1.7) * m.gust * 0.35;

  p.throttle = clamp(p.throttle + controls.throttleDelta * 0.55 * dt, 0, 1);
  const engineOn = p.fuel > 0;
  if (engineOn && state.screen === 'fly') p.fuel = Math.max(0, p.fuel - dt * (0.045 + p.throttle * 0.155));
  p.prop += dt * (engineOn ? 7 + p.throttle * 52 : 3);
  p.gear += clamp(p.gearTarget - p.gear, -dt * 0.7, dt * 0.7);

  const stallSpeed = p.flaps ? 20.5 : 24.5;
  state.stallWarn = !state.onGround && p.speed < stallSpeed + 2.5;
  const stalled = !state.onGround && p.speed < stallSpeed;

  // Attitude.
  const targetRoll = controls.rollInput * 0.98;
  p.roll += clamp(targetRoll - p.roll, -2.3 * dt, 2.3 * dt);
  if (state.onGround) {
    p.pitch += clamp(0 - p.pitch, -1.4 * dt, 1.4 * dt);
    p.roll += clamp(0 - p.roll, -2 * dt, 2 * dt);
  } else {
    p.pitch = clamp(p.pitch + controls.pitchInput * 0.52 * dt * clamp(p.speed / 42, 0.45, 1.15), -0.58, 0.52);
    if (stalled) p.pitch = clamp(p.pitch - 0.55 * dt, -0.58, 0.52);
  }
  const turnRate = Math.tan(clamp(p.roll, -1.05, 1.05)) * 9.81 / Math.max(p.speed, 20);
  p.heading = wrapAngle(p.heading + turnRate * dt + controls.rudder * 0.20 * dt * (state.onGround ? 2.2 : 1));

  // Speed: thrust toward a throttle-set target, gravity trades on pitch.
  const targetSpeed = engineOn ? 15 + p.throttle * 45 : 13;
  p.speed += (targetSpeed - p.speed) * 0.30 * dt;
  p.speed -= Math.sin(p.pitch) * 10.5 * dt;
  if (p.flaps) p.speed -= 1.6 * dt;
  if (p.gear > 0.5) p.speed -= 0.7 * dt;
  p.speed = clamp(p.speed, state.onGround ? 0 : 6, 72);

  const prevZ = p.z;
  const fx = Math.sin(p.heading) * Math.cos(p.pitch);
  const fy = Math.sin(p.pitch);
  const fz = Math.cos(p.heading) * Math.cos(p.pitch);
  p.vspeed = fy * p.speed - (stalled ? (stallSpeed - p.speed) * 0.55 : 0);
  if (!state.onGround) {
    p.x += (fx * p.speed + state.windNow) * dt;
    p.y += p.vspeed * dt;
    p.z += fz * p.speed * dt;
    if (p.y > 620) { p.y = 620; p.pitch = Math.min(p.pitch, 0); }
  } else {
    // Ground roll: friction + brakes, dust from the wheels.
    const braking = input.down(' ') ? 9 : 0;
    p.speed = Math.max(0, p.speed - (2.2 + braking + p.speed * 0.05) * dt);
    p.x += Math.sin(p.heading) * p.speed * dt;
    p.z += Math.cos(p.heading) * p.speed * dt;
    p.y = terrainH(p.x, p.z) + 1.7;
    p.vspeed = 0;
    if (p.speed > 9 && fxRng() < 0.5) burst(p.x, p.y - 1.2, p.z, 'dust', 1, 2.5);
    if (p.speed > 33 && controls.pitchInput > 0.4) {
      state.onGround = false;
      setMessage('Airborne again', 'The mail run continues', 1.8);
    } else if (p.speed < 2.5 && state.screen === 'fly') {
      const onStrip = Math.abs(p.x - STRIP.x) < STRIP.wid / 2 + 6 && Math.abs(p.z - STRIP.z) < STRIP.len / 2 + 10;
      if (onStrip && state.ringIdx >= state.rings.length) {
        finish(true, 'Down safe on the dirt strip as the lamps come on.', 'on the strip', state.landingBonus ?? 350);
      } else if (onStrip) {
        finish(true, 'Landed early — some of the mail is still aboard.', 'early landing', 150);
      } else {
        finish(p.hull > 25, 'Put down in the canyon dust, off the strip.', 'off-strip landing', 60);
      }
    }
  }

  if (state.screen === 'fly') state.time += dt;

  // Exhaust puffs.
  if (engineOn && fxRng() < 0.34) {
    state.particles.push({
      x: p.x - fx * 3, y: p.y - 0.5, z: p.z - fz * 3,
      vx: -fx * 4, vy: 0.6, vz: -fz * 4,
      life: 0.7, maxLife: 0.7, size: 0.34 + fxRng() * 0.34, kind: 'puff',
    });
  }
  for (const pt of state.particles) {
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    pt.vy += (pt.kind === 'spark' ? -3.5 : 0.8) * dt;
    pt.life -= dt;
  }
  state.particles = state.particles.filter((pt) => pt.life > 0);

  if (state.screen !== 'fly') return;

  // Ring gates: crossing the gate plane decides hit or miss.
  if (state.ringIdx < state.rings.length) {
    const r = state.rings[state.ringIdx];
    if (prevZ < r.z && p.z >= r.z) {
      const radial = Math.hypot(p.x - r.x, p.y - r.y);
      if (radial < r.r) {
        r.state = 'hit';
        state.ringsHit++;
        state.combo++;
        state.bestCombo = Math.max(state.bestCombo, state.combo);
        const base = 100, bonus = (state.combo - 1) * 25;
        state.ringScore += base; state.comboScore += bonus;
        state.score = state.ringScore + state.comboScore;
        burst(r.x, r.y, r.z, 'spark', 42, 10);
        sound.ring(state.combo - 1);
        setMessage(state.combo > 1 ? `Ring threaded · combo ×${state.combo}` : 'Ring threaded!',
          `${state.ringsHit} of ${state.rings.length} mail rings`, 1.9);
        state.ringIdx++;
        if (state.ringIdx >= state.rings.length) {
          setMessage('All rings threaded!', 'Now land on the dirt strip — gear down (G)', 3.4);
        }
      } else if (radial < r.r * 2.6) {
        r.state = 'missed';
        state.combo = 0;
        sound.miss();
        setMessage('Ring missed', 'The mail sack stays aboard — keep flying', 2.0);
        state.ringIdx++;
      }
    } else if (p.z > r.z + 160) {
      r.state = 'missed'; state.combo = 0; state.ringIdx++;
      setMessage('Ring missed', 'Too far past the gate', 1.8);
    }
  }

  // Ground contact.
  const ground = terrainH(p.x, p.z);
  const belly = p.gear > 0.5 ? 1.7 : 0.95;
  if (!state.onGround && p.y <= ground + belly) {
    const sink = -p.vspeed;
    const onStrip = Math.abs(p.x - STRIP.x) < STRIP.wid / 2 + 4 && Math.abs(p.z - STRIP.z) < STRIP.len / 2;
    const aligned = Math.abs(wrapAngle(p.heading)) < 0.38 || Math.abs(Math.abs(wrapAngle(p.heading)) - Math.PI) < 0.38;
    p.y = ground + belly;
    if (sink > 11 || (p.speed > 57 && sink > 5)) {
      p.hull = 0; state.shake = 3;
      burst(p.x, p.y + 2, p.z, 'dust', 60, 13);
      sound.thud(true);
      finish(false, 'She came down too hard in the canyon.', 'crashed', 0);
      return;
    }
    if (p.gear <= 0.5) {
      p.hull -= 42; state.shake = 2;
      burst(p.x, p.y + 1, p.z, 'spark', 30, 9);
      sound.thud(true);
      setMessage('Belly landing!', 'Gear was up — the airframe is bent', 2.6);
    } else if (sink > 6 || Math.abs(p.roll) > 0.42) {
      p.hull -= 16 + sink * 2; state.shake = 1.6;
      burst(p.x, p.y + 1, p.z, 'dust', 34, 9);
      sound.thud(true);
      setMessage('Heavy arrival!', 'The undercarriage groans', 2.2);
    } else {
      sound.thud(false);
      burst(p.x, p.y + 0.6, p.z, 'dust', 18, 6);
      if (onStrip && aligned) {
        const quality = sink < 2.2 && p.speed < 38 ? 500 : sink < 3.8 ? 420 : 340;
        state.landingBonus = quality;
        setMessage(quality >= 500 ? 'A greaser! Butter-smooth.' : 'Touchdown on the strip',
          'Brake with Space, roll to a stop', 2.8);
      } else if (onStrip) {
        state.landingBonus = 240;
        setMessage('Touchdown — crooked!', 'Straighten her up with rudder', 2.4);
      } else {
        setMessage('Touchdown off-strip', 'Rough ground — mind the rocks', 2.4);
      }
    }
    if (p.hull <= 0) {
      finish(false, 'The airframe gave up in the dust.', 'wrecked', 0);
      return;
    }
    state.onGround = true;
    p.pitch = 0;
  }

  // River ditching.
  if (!state.onGround && p.y < 7.5 && Math.abs(p.x - riverX(p.z)) < 30) {
    burst(p.x, 8, p.z, 'dust', 40, 8);
    sound.thud(true);
    finish(false, 'Ditched in the river. The mail is soggy.', 'ditched', 0);
    return;
  }
  if (p.z > 5400 || p.z < -1500 || Math.abs(p.x) > 3200) {
    finish(false, 'Flew off into the dusk and never came back.', 'lost', 0);
  }
}

// ---- screens, buttons, keys ------------------------------------------------
function handleButton(id) {
  sound.ensure(); sound.click();
  if (id.startsWith('mission')) {
    const i = Number(id.slice(7));
    if (state.selected === i) state.screen = 'briefing';
    else state.selected = i;
  } else if (id === 'fly') state.screen = 'briefing';
  else if (id === 'start') startMission(state.selected);
  else if (id === 'back') state.screen = 'title';
  else if (id === 'help') { state.helpFrom = state.screen; state.screen = 'help'; }
  else if (id === 'closeHelp') state.screen = state.helpFrom === 'help' ? 'title' : state.helpFrom;
  else if (id === 'resume') state.screen = 'fly';
  else if (id === 'restart' || id === 'retry') startMission(state.missionIdx);
  else if (id === 'next') { state.selected = state.missionIdx + 1; state.screen = 'briefing'; }
  else if (id === 'quit') { state.screen = 'title'; state.plane = freshPlane(state.selected); state.rings = buildRings(state.selected, SEED); state.ringIdx = 0; state.resetCam = true; }
}

function handleKeys() {
  const anyKey = input.pressed.size > 0 || input.clicks.length > 0;
  if (anyKey) sound.ensure();
  for (const click of input.clicks) {
    const hit = state.buttons.find((b) =>
      click.x >= b.x && click.x <= b.x + b.w && click.y >= b.y && click.y <= b.y + b.h);
    if (hit) handleButton(hit.id);
  }
  if (input.hit('m')) setMessage(sound.toggleMute() ? 'Sound off' : 'Sound on', '', 1.2);

  if (state.screen === 'title') {
    if (input.hit('1')) state.selected = 0;
    if (input.hit('2')) state.selected = 1;
    if (input.hit('3')) state.selected = 2;
    if (input.hit('arrowup', 'arrowdown')) {
      state.selected = (state.selected + (input.hit('arrowdown') ? 1 : 2)) % 3;
    }
    if (input.hit('enter', ' ')) state.screen = 'briefing';
    if (input.hit('h')) { state.helpFrom = 'title'; state.screen = 'help'; }
  } else if (state.screen === 'briefing') {
    if (input.hit('enter', ' ')) startMission(state.selected);
    if (input.hit('escape')) state.screen = 'title';
  } else if (state.screen === 'help') {
    if (input.hit('h', 'escape', 'enter')) state.screen = state.helpFrom;
  } else if (state.screen === 'pause') {
    if (input.hit('p', 'escape')) state.screen = 'fly';
    if (input.hit('r')) startMission(state.missionIdx);
    if (input.hit('h')) { state.helpFrom = 'pause'; state.screen = 'help'; }
  } else if (state.screen === 'results') {
    if (input.hit('r', 'enter')) startMission(state.missionIdx);
    if (input.hit('escape')) handleButton('quit');
  } else if (state.screen === 'fly') {
    if (input.hit('p', 'escape')) state.screen = 'pause';
    if (input.hit('h')) { state.helpFrom = 'fly'; state.screen = 'help'; }
    if (input.hit('r')) startMission(state.missionIdx);
    if (input.hit('c')) {
      state.cameraMode = state.cameraMode === 'chase' ? 'cockpit' : 'chase';
      setMessage(state.cameraMode === 'cockpit' ? 'Cockpit view' : 'Chase view', '', 1.1);
    }
    if (input.hit('g')) {
      state.plane.gearTarget = state.plane.gearTarget > 0.5 ? 0 : 1;
      setMessage(state.plane.gearTarget ? 'Gear coming down' : 'Gear coming up', '', 1.1);
    }
    if (input.hit('f')) {
      state.plane.flaps = !state.plane.flaps;
      setMessage(state.plane.flaps ? 'Flaps down' : 'Flaps up', '', 1.1);
    }
  }
}

// Title backdrop: the biplane flies the route on autopilot, looping.
function stepTitle() {
  if (state.plane.z > 2700) {
    state.plane = freshPlane(state.selected);
    state.rings = buildRings(state.selected, SEED);
    state.ringIdx = 0;
    state.resetCam = true;
  }
  while (state.ringIdx < state.rings.length && state.plane.z > state.rings[state.ringIdx].z + 30) {
    state.rings[state.ringIdx].state = 'hit';
    state.ringIdx++;
  }
  step(DT, autopilotControls());
}

// ---- screenshot setups (?shot=flight|title|cockpit|landing) -----------------
function setupShot(name) {
  if (name === 'title') {
    state.screen = 'title';
    state.plane.z = 150; state.plane.y = 158; state.plane.x = riverX(150) - 14;
    for (let i = 0; i < 170; i++) stepTitle();
  } else if (name === 'landing') {
    startMission(0);
    state.rings.forEach((r) => { r.state = 'hit'; });
    state.ringIdx = state.rings.length;
    state.ringsHit = state.rings.length;
    state.ringScore = 600; state.comboScore = 375; state.score = 975; state.time = 138;
    const p = state.plane;
    p.x = STRIP.x - 7; p.z = STRIP.z - STRIP.len / 2 - 400; p.y = STRIP.alt + 42;
    p.heading = 0.015; p.pitch = -0.055; p.speed = 36; p.throttle = 0.34;
    p.gear = 1; p.gearTarget = 1; p.flaps = true; p.fuel = 71;
    setMessage('Final approach', 'Gear down · flaps set · mind the crosswind', 99);
    for (let i = 0; i < 45; i++) step(DT, autopilotControls());
  } else { // flight | cockpit
    startMission(0);
    state.rings[0].state = 'hit';
    state.ringIdx = 1; state.ringsHit = 1; state.combo = 1;
    state.ringScore = 100; state.score = 100; state.time = 41;
    const p = state.plane;
    p.z = 545; p.x = riverX(545) - 16; p.y = 156;
    p.heading = Math.atan2(riverX(605) - riverX(545), 60);
    p.speed = 48; p.throttle = 0.74; p.fuel = 88;
    if (name === 'cockpit') state.cameraMode = 'cockpit';
    setMessage('Ring threaded!', '1 of 6 mail rings', 99);
    for (let i = 0; i < 100; i++) step(DT, autopilotControls());
    // A fresh burst of gate sparkles for the cover shot.
    const r = state.rings[state.ringIdx];
    if (r) burst(state.plane.x, state.plane.y + 2, state.plane.z - 14, 'spark', 26, 6);
    for (let i = 0; i < 12; i++) step(DT, autopilotControls());
  }
  state.msgT = 99;
  renderer.draw(state);
}

// ---- main loop ---------------------------------------------------------------
let last = performance.now();
let acc = 0;
let stallBeepAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const frameDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  state.mouse = input.mouseSeen ? { x: input.mouseX, y: input.mouseY } : null;
  handleKeys();
  acc += frameDt;
  let guard = 0;
  while (acc >= DT && guard++ < 8) {
    acc -= DT;
    if (state.screen === 'fly') step(DT, playerControls());
    else if (state.screen === 'title' || state.screen === 'briefing') stepTitle();
    else if (state.screen === 'results') {
      state.animT += DT;
      state.plane.prop += DT * 2;
      for (const pt of state.particles) { pt.x += pt.vx * DT; pt.y += pt.vy * DT; pt.z += pt.vz * DT; pt.life -= DT; }
      state.particles = state.particles.filter((pt) => pt.life > 0);
    }
  }
  if (state.resetCam) { renderer.camInit = false; state.resetCam = false; }
  renderer.draw(state);
  const p = state.plane;
  sound.setEngine(p.throttle, clamp(p.speed / 62, 0, 1),
    (state.screen === 'fly' || state.screen === 'title') && p.fuel > 0);
  if (state.screen === 'fly' && state.stallWarn && now - stallBeepAt > 620) {
    stallBeepAt = now; sound.stall();
  }
  input.endFrame();
}

if (SHOT) {
  setupShot(SHOT);
} else {
  requestAnimationFrame(frame);
}

// Exposed for automated smoke tests / curious pilots in the console.
window.CANYON_POST = { state, startMission, step, autopilotControls, DT };
