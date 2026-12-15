// The game rules on top of the physics: balls, scoring, the crystal mine, faction targets, missions,
// hyperspace jumps, the black hole multiball and the repair station. Fixed step, no DOM: the
// renderer and audio read `events`, `messages` and the public state after each step.

import { dist, rng } from './geom';
import { PHYS, stepBalls, stepFlippers, type Ball, type FlipperState, type Hit, type World } from './physics';
import { BALL_R, buildTable, type Table } from './table';

export const FACTIONS = ['HIVE', 'FLEET', 'PRISM'] as const;
export type Faction = 0 | 1 | 2;

export const RULES = {
  balls: 3,
  saveSeconds: 12, // repair station is active this long at the start of every ball
  missionSeconds: 30,
  saucerHold: 1.1,
  holeHold: 1.6,
  stuckSeconds: 2.5,
} as const;

export const POINTS = {
  bumper: 1000,
  sling: 110,
  target: 5000,
  targetsAll: 25000,
  lane: 2500,
  mission: 7500,
  missionStart: 50000,
  hyper: 15000,
  mine: 10000,
  mineCrystal: 5000,
  hole: 50000,
  jackpot: 250000,
} as const;

export interface Input { left: boolean; right: boolean; plunge: boolean }

export type GameEvent =
  | Hit
  | { kind: 'launch'; power: number }
  | { kind: 'rollover'; name: 'mission' | 'lane' | 'hyper'; id: number }
  | { kind: 'saucer'; crystals: number }
  | { kind: 'eject' }
  | { kind: 'hole' }
  | { kind: 'multiball' }
  | { kind: 'jackpot' }
  | { kind: 'mission'; faction: Faction }
  | { kind: 'missionEnd' }
  | { kind: 'save' }
  | { kind: 'repairReady' }
  | { kind: 'drain' }
  | { kind: 'ballOver'; bonus: number }
  | { kind: 'gameOver'; score: number }
  | { kind: 'nudge' }
  | { kind: 'flip'; side: 'left' | 'right' };

export interface Message { text: string; sub?: string; t: number; color: string }

export type Phase = 'play' | 'bonus' | 'over';

export class Machine {
  readonly table: Table = buildTable();
  readonly world: World;
  phase: Phase = 'play';
  ballNumber = 1;
  score = 0;
  time = 0;

  // Per-ball progress
  multiplier = 1;
  crystals = 0;
  jumps = 0;
  missionLights = [false, false, false];
  laneLights = [false, false, false];
  faction: Faction | null = null;
  mission: { faction: Faction; t: number } | null = null;
  horizonLit = false;
  multiball = false;
  /** Seconds of ball save left; `repairReady` is a one-shot save earned in the mine. */
  saveT: number = RULES.saveSeconds;
  repairReady = false;
  bonusT = 0;
  lastBonus = 0;

  events: GameEvent[] = [];
  messages: Message[] = [];
  /** Lights flash briefly after a hit: bumper, sling and target ids → seconds left. */
  flash = { bumper: [0, 0, 0], sling: [0, 0, 0], station: 0 };

  private nextId = 1;
  private random: () => number;
  private plungeHeld = false;
  private sensorInside = new Map<string, boolean>();
  private stuck = new Map<number, { t: number; travel: number }>();
  private hyperCooldown = 0;
  private missionCount = 0;
  /** Drop targets pop back up after this delay, once no ball is in the way. */
  private targetResetT = 0;

  constructor(seed = Date.now()) {
    this.random = rng(seed);
    const flip = (i: 0 | 1): FlipperState => ({ def: this.table.flippers[i], angle: this.table.flippers[i].rest, omega: 0, pressed: false });
    this.world = { table: this.table, balls: [], flippers: [flip(0), flip(1)], targetsUp: [true, true, true], plungerPull: 0, random: this.random };
    this.serveBall();
  }

  get balls(): Ball[] { return this.world.balls; }

  /** True when a ball sits on the plunger, waiting to be launched. */
  get ballInLane(): boolean {
    const { lane } = this.table;
    return this.balls.some((b) => !b.held && b.p.x > lane.x0 && b.p.y > lane.rest.y - 30);
  }

  step(input: Input, dt: number): void {
    this.events = [];
    this.time += dt;
    for (const m of this.messages) m.t -= dt;
    this.messages = this.messages.filter((m) => m.t > 0);
    for (const k of ['bumper', 'sling'] as const) this.flash[k] = this.flash[k].map((t) => Math.max(0, t - dt));
    this.flash.station = Math.max(0, this.flash.station - dt);

    if (this.phase === 'over') {
      input = { left: false, right: false, plunge: false };
    }
    if (this.phase === 'bonus') {
      this.bonusT -= dt;
      if (this.bonusT <= 0) this.nextBall();
    }

    // Flippers
    const fl = this.world.flippers;
    for (const [i, pressed] of [input.left, input.right].entries()) {
      if (pressed && !fl[i].pressed) this.events.push({ kind: 'flip', side: i === 0 ? 'left' : 'right' });
      fl[i].pressed = pressed && this.phase === 'play';
    }

    // Plunger: pull while held, launch on release.
    if (input.plunge && this.phase === 'play') {
      this.world.plungerPull = Math.min(1, this.world.plungerPull + dt * 1.3);
      this.plungeHeld = true;
    } else {
      if (this.plungeHeld) this.launch(this.world.plungerPull);
      this.plungeHeld = false;
      this.world.plungerPull = Math.max(0, this.world.plungerPull - dt * 12);
    }

    if (this.phase === 'play' && this.saveT > 0 && !this.ballInLane) this.saveT -= dt;
    if (this.mission) {
      this.mission.t -= dt;
      if (this.mission.t <= 0) {
        this.mission = null;
        this.events.push({ kind: 'missionEnd' });
      }
    }
    this.hyperCooldown = Math.max(0, this.hyperCooldown - dt);
    if (this.targetResetT > 0) {
      this.targetResetT -= dt;
      const clear = this.balls.every((b) => !this.table.targets.some((t) => b.p.x > t.a.x - 14 && b.p.x < t.b.x + 14 && Math.abs(b.p.y - t.a.y) < 16));
      if (this.targetResetT <= 0 && clear) {
        this.world.targetsUp = [true, true, true];
        this.targetResetT = 0;
      } else if (this.targetResetT <= 0) this.targetResetT = 0.1;
    }

    // Physics substeps
    const n = PHYS.substeps;
    const h = dt / n;
    const hits: Hit[] = [];
    for (let i = 0; i < n; i++) {
      stepFlippers(this.world, h);
      stepBalls(this.world, h, hits);
      this.checkSensors();
    }
    for (const hit of hits) this.score_hit(hit);
    this.events.push(...hits);

    this.updateHeld(dt);
    this.checkStuck(dt);
    this.checkDrains();
  }

  private add(points: number): void {
    if (this.phase !== 'over') this.score += points;
  }

  private say(text: string, sub = '', color = '#ffd75e', t = 2.2): void {
    this.messages = this.messages.filter((m) => m.text !== text);
    this.messages.push({ text, sub, t, color });
  }

  // ---------------------------------------------------------------- scoring

  private score_hit(hit: Hit): void {
    switch (hit.kind) {
      case 'bumper': {
        const swarm = this.mission?.faction === 0;
        this.add(POINTS.bumper * (swarm ? 5 : 1));
        this.flash.bumper[hit.id] = 0.15;
        break;
      }
      case 'sling':
        this.add(POINTS.sling);
        this.flash.sling[hit.id] = 0.12;
        break;
      case 'target': {
        this.add(POINTS.target);
        this.faction = hit.id as Faction;
        this.say(`${FACTIONS[hit.id]} SELECTED`, 'light the missions to deploy', FACTION_COLORS[hit.id]);
        if (this.world.targetsUp.every((u) => !u)) {
          this.add(POINTS.targetsAll);
          this.horizonLit = true;
          this.say('EVENT HORIZON LIT', 'shoot the black hole', '#c18cff', 3);
          this.targetResetT = 1.2;
        }
        break;
      }
      default:
        break;
    }
  }

  private checkSensors(): void {
    for (const s of this.table.sensors) {
      for (const b of this.balls) {
        if (b.held) continue;
        const key = `${s.name}${s.id}:${b.id}`;
        const inside = dist(b.p, s.c) < s.r;
        const was = this.sensorInside.get(key) ?? false;
        if (inside && !was) this.rollover(s.name, s.id, b);
        this.sensorInside.set(key, inside);
      }
    }
    // Saucer and black hole capture
    for (const b of this.balls) {
      if (b.held || b.immune > 0) continue;
      if (dist(b.p, this.table.saucer.c) < this.table.saucer.r) this.captureSaucer(b);
      else if (dist(b.p, this.table.hole.c) < this.table.hole.core && (this.horizonLit || this.multiball)) this.captureHole(b);
    }
  }

  private rollover(name: 'mission' | 'lane' | 'hyper', id: number, b: Ball): void {
    this.events.push({ kind: 'rollover', name, id });
    if (name === 'mission') {
      // Every rollover scores; each orbit (entering at the first rollover, moving left) lights one lamp.
      if (b.v.x > 0) return;
      this.add(POINTS.mission);
      if (id !== 0) return;
      const next = this.missionLights.indexOf(false);
      if (next >= 0) this.missionLights[next] = true;
      if (this.missionLights.every(Boolean)) {
        this.missionLights = [false, false, false];
        this.startMission();
      }
    } else if (name === 'lane') {
      this.add(POINTS.lane);
      this.laneLights[id] = true;
      if (this.laneLights.every(Boolean)) {
        this.laneLights = [false, false, false];
        this.multiplier = Math.min(5, this.multiplier + 1);
        this.say(`BONUS ×${this.multiplier}`, 'all lanes lit', '#7fe3ff');
      }
    } else if (name === 'hyper') {
      if (b.v.y > 0 || this.hyperCooldown > 0) return;
      this.hyperCooldown = 1;
      this.jumps++;
      const fleet = this.mission?.faction === 1;
      this.add(fleet ? 100000 : POINTS.hyper * this.jumps);
      this.say(fleet ? 'STRIKE RUN' : `HYPERSPACE JUMP ${this.jumps}`, fleet ? '100,000' : `${(POINTS.hyper * this.jumps).toLocaleString('en-US')}`, '#7fe3ff');
      if (this.jumps % 3 === 0) {
        this.multiplier = Math.min(5, this.multiplier + 1);
        this.say('WARP DRIVE', `bonus ×${this.multiplier}`, '#7fe3ff');
      }
    }
  }

  private startMission(): void {
    const faction = this.faction ?? (Math.floor(this.random() * 3) as Faction);
    this.mission = { faction, t: RULES.missionSeconds };
    this.missionCount++;
    this.add(POINTS.missionStart);
    this.events.push({ kind: 'mission', faction });
    const brief = ['pop bumpers ×5', 'hyperspace = 100,000', 'black hole lit'][faction];
    this.say(`${FACTIONS[faction]} MISSION`, brief, FACTION_COLORS[faction], 3);
    if (faction === 2) this.horizonLit = true;
  }

  private captureSaucer(b: Ball): void {
    b.held = { by: 'saucer', t: RULES.saucerHold };
    b.p = { ...this.table.saucer.c };
    b.v = { x: 0, y: 0 };
    this.crystals++;
    this.add(POINTS.mine + POINTS.mineCrystal * this.crystals);
    this.events.push({ kind: 'saucer', crystals: this.crystals });
    this.say('CRYSTAL MINED', `${this.crystals} crystal${this.crystals > 1 ? 's' : ''}`, '#9cf6c8');
    if (this.crystals % 3 === 0 && !this.repairReady) {
      this.repairReady = true;
      this.events.push({ kind: 'repairReady' });
      this.say('REPAIR STATION ONLINE', 'one ball save ready', '#9cf6c8', 2.6);
    }
  }

  private captureHole(b: Ball): void {
    b.held = { by: 'hole', t: RULES.holeHold };
    b.p = { ...this.table.hole.c };
    b.v = { x: 0, y: 0 };
    this.events.push({ kind: 'hole' });
    if (this.multiball) {
      this.add(POINTS.jackpot);
      this.events.push({ kind: 'jackpot' });
      this.say('JACKPOT', '250,000', '#ffd75e', 2.6);
    } else {
      this.add(POINTS.hole);
      this.horizonLit = false;
      this.say('SINGULARITY', 'multiball!', '#c18cff', 2.6);
    }
  }

  private updateHeld(dt: number): void {
    for (const b of this.balls) {
      b.immune = Math.max(0, b.immune - dt);
      if (!b.held) continue;
      b.held.t -= dt;
      if (b.held.t > 0) continue;
      if (b.held.by === 'saucer') {
        b.held = null;
        b.v = { x: -160 + this.random() * 60, y: 160 };
        b.immune = 0.8;
        this.events.push({ kind: 'eject' });
      } else {
        // Black hole: spit the ball out, and start multiball the first time.
        b.held = null;
        const startMulti = !this.multiball;
        this.ejectFromHole(b);
        if (startMulti) {
          this.multiball = true;
          this.events.push({ kind: 'multiball' });
          for (let i = 0; i < 2; i++) {
            const nb = this.newBall(this.table.hole.c.x, this.table.hole.c.y);
            this.ejectFromHole(nb, i === 0 ? -1 : 1);
          }
          this.saveT = Math.max(this.saveT, 8);
        }
      }
    }
  }

  private ejectFromHole(b: Ball, side = 0): void {
    const ang = Math.PI / 2 + (side === 0 ? (this.random() - 0.5) * 0.9 : side * 0.6);
    const sp = 520;
    // Start just outside the core so the ball is not recaptured at once.
    b.p = { x: this.table.hole.c.x + Math.cos(ang) * 30, y: this.table.hole.c.y + Math.sin(ang) * 30 };
    b.v = { x: Math.cos(ang) * sp, y: Math.sin(ang) * sp };
    b.held = null;
    b.immune = 0.8;
  }

  private checkStuck(dt: number): void {
    for (const b of this.balls) {
      if (b.held || (b.p.x > this.table.lane.x0 && b.p.y > 420)) {
        this.stuck.delete(b.id);
        continue;
      }
      const s = this.stuck.get(b.id) ?? { t: 0, travel: b.travel };
      s.t += dt;
      if (s.t > RULES.stuckSeconds) {
        if (b.travel - s.travel < 6) {
          // Nudge the table, as a player would.
          b.v = { x: (this.random() - 0.5) * 300, y: -380 };
          this.events.push({ kind: 'nudge' });
        }
        s.t = 0;
        s.travel = b.travel;
      }
      this.stuck.set(b.id, s);
    }
  }

  private checkDrains(): void {
    const drained = this.balls.filter((b) => b.p.y > this.table.drainY || b.p.x < -40 || b.p.x > 840 || b.p.y < -60);
    if (!drained.length) return;
    this.world.balls = this.balls.filter((b) => !drained.includes(b));
    for (const b of drained) {
      this.stuck.delete(b.id);
      const saving = this.phase === 'play' && (this.saveT > 0 || (this.repairReady && this.balls.length === 0));
      if (saving) {
        if (this.saveT <= 0) this.repairReady = false;
        this.flash.station = 0.6;
        this.events.push({ kind: 'save' });
        this.say('REPAIR STATION', 'ball saved', '#9cf6c8');
        const nb = this.newBall(this.table.station.x, this.table.station.y);
        nb.v = { x: (this.random() - 0.5) * 120, y: -1250 };
        continue;
      }
      this.events.push({ kind: 'drain' });
    }
    if (this.multiball && this.balls.length <= 1) {
      this.multiball = false;
      if (this.balls.length === 1) this.say('MULTIBALL OVER', '', '#a9b3c2', 1.6);
    }
    if (this.balls.length === 0 && this.phase === 'play') this.endBall();
  }

  private endBall(): void {
    const bonus = (this.crystals * 5000 + this.jumps * 10000 + 2500 * this.missionCount) * this.multiplier;
    this.lastBonus = bonus;
    this.add(bonus);
    this.events.push({ kind: 'ballOver', bonus });
    this.phase = 'bonus';
    this.bonusT = 2.4;
    this.mission = null;
    this.horizonLit = false;
    this.multiball = false;
  }

  private nextBall(): void {
    if (this.ballNumber >= RULES.balls) {
      this.phase = 'over';
      this.events.push({ kind: 'gameOver', score: this.score });
      return;
    }
    this.ballNumber++;
    this.phase = 'play';
    this.serveBall();
  }

  private serveBall(): void {
    this.multiplier = 1;
    this.missionCount = 0;
    this.crystals = 0;
    this.jumps = 0;
    this.missionLights = [false, false, false];
    this.laneLights = [false, false, false];
    this.faction = null;
    this.mission = null;
    this.horizonLit = false;
    this.multiball = false;
    this.repairReady = false;
    this.saveT = RULES.saveSeconds;
    this.world.targetsUp = [true, true, true];
    this.targetResetT = 0;
    const { rest } = this.table.lane;
    this.newBall(rest.x, rest.y);
  }

  private newBall(x: number, y: number): Ball {
    const b: Ball = { id: this.nextId++, p: { x, y }, v: { x: 0, y: 0 }, held: null, travel: 0, immune: 0 };
    this.world.balls.push(b);
    return b;
  }

  private launch(pull: number): void {
    const { lane } = this.table;
    let launched = false;
    for (const b of this.balls) {
      if (b.held || b.p.x < lane.x0 || b.p.y < lane.rest.y - 30) continue;
      b.v = { x: 0, y: -(650 + 1450 * pull) };
      launched = true;
    }
    if (launched) this.events.push({ kind: 'launch', power: pull });
  }

  /** Test helper: place a ball. */
  debugPlace(x: number, y: number, vx = 0, vy = 0): Ball {
    this.world.balls = [];
    const b = this.newBall(x, y);
    b.v = { x: vx, y: vy };
    return b;
  }

  /** Drop all balls into the drain (used by tests). */
  debugDrain(): void {
    for (const b of this.balls) b.p = { x: 375, y: this.table.drainY + 10 };
  }
}

export const FACTION_COLORS = ['#7dff6b', '#5fb4ff', '#ffcf4a'] as const;

export { BALL_R };
