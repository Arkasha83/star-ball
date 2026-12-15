import { describe, expect, it } from 'vitest';
import { rng } from '../src/engine/geom';
import { Machine, POINTS, RULES, type Input } from '../src/engine/Machine';
import { Bot } from '../src/engine/bot';
import { collideBalls, flipperTip, type Ball } from '../src/engine/physics';

const dt = 1 / 60;
const idle: Input = { left: false, right: false, plunge: false };
const run = (m: Machine, seconds: number, input: Input = idle) => {
  for (let t = 0; t < seconds; t += dt) m.step(input, dt);
};
const ball = (x: number, y: number, vx: number, vy: number): Ball => ({ id: 0, p: { x, y }, v: { x: vx, y: vy }, held: null, travel: 0, immune: 0 });

describe('serving and launching', () => {
  it('serves the first ball onto the plunger, where it stays', () => {
    const m = new Machine(1);
    expect(m.balls).toHaveLength(1);
    run(m, 2);
    expect(m.ballInLane).toBe(true);
    expect(m.balls[0].p.y).toBeCloseTo(m.table.lane.rest.y, 0);
  });

  it('a full plunge sends the ball round the orbit and over the mission rollovers', () => {
    const m = new Machine(1);
    run(m, 1.0, { ...idle, plunge: true });
    let rolled = 0;
    for (let t = 0; t < 2; t += dt) {
      m.step(idle, dt);
      rolled += m.events.filter((e) => e.kind === 'rollover' && e.name === 'mission').length;
    }
    expect(rolled).toBeGreaterThanOrEqual(2);
    expect(m.ballInLane).toBe(false);
  });

  it('a weak plunge falls back onto the plunger instead of escaping', () => {
    const m = new Machine(1);
    run(m, 0.05, { ...idle, plunge: true });
    run(m, 3);
    expect(m.ballInLane).toBe(true);
  });
});

describe('flippers', () => {
  it('raise when pressed and return when released', () => {
    const m = new Machine(1);
    const [l, r] = m.world.flippers;
    run(m, 0.2, { ...idle, left: true, right: true });
    expect(l.angle).toBeCloseTo(l.def.up);
    expect(r.angle).toBeCloseTo(r.def.up);
    run(m, 0.3);
    expect(l.angle).toBeCloseTo(l.def.rest);
  });

  it('a flip sends a ball resting on the flipper up the table', () => {
    const m = new Machine(1);
    const f = m.world.flippers[0];
    const tip = flipperTip(f);
    // Place a ball two-thirds along the left flipper and let it settle.
    const b = m.debugPlace(f.def.pivot.x + (tip.x - f.def.pivot.x) * 0.6, f.def.pivot.y + (tip.y - f.def.pivot.y) * 0.6 - 20, 0, 0);
    run(m, 0.05);
    let fastest = 0;
    for (let t = 0; t < 0.1; t += dt) {
      m.step({ ...idle, left: true }, dt);
      fastest = Math.min(fastest, b.v.y);
    }
    expect(fastest).toBeLessThan(-1500);
  });
});

describe('rolling', () => {
  it('a ball rolls down a gentle slope at the speed gravity gives it', () => {
    const m = new Machine(1);
    // The left inlane guide runs from (80,440) to (242,477): about 13 degrees.
    const b = m.debugPlace(110, 434, 0, 0);
    run(m, 0.5);
    const sin = 37 / Math.hypot(162, 37);
    const ideal = 1150 * sin * 0.5;
    expect(Math.hypot(b.v.x, b.v.y)).toBeGreaterThan(ideal * 0.9);
  });

  it('a ball rolls off a lowered flipper instead of sitting on it', () => {
    const m = new Machine(1);
    const f = m.world.flippers[1];
    const b = m.debugPlace(f.def.pivot.x - 30, f.def.pivot.y - 30, 0, 0);
    run(m, 0.6);
    expect(b.p.x).toBeLessThan(f.def.pivot.x - 70);
  });
});

describe('ball-to-ball collisions (the 2005 code)', () => {
  it('equal balls exchange speed along the line of centres, keeping 90%', () => {
    const a = ball(100, 100, 500, 0);
    const b = ball(117, 100, 0, 0);
    collideBalls([a, b], []);
    expect(a.v.x).toBeCloseTo(25, 5); // 500 * (1 - 0.9) / 2
    expect(b.v.x).toBeCloseTo(475, 5); // 500 * (1 + 0.9) / 2
  });

  it('leaves separating balls alone', () => {
    const a = ball(100, 100, -100, 0);
    const b = ball(117, 100, 100, 0);
    collideBalls([a, b], []);
    expect(a.v.x).toBe(-100);
    expect(b.v.x).toBe(100);
  });
});

describe('table features', () => {
  it('drop targets fall when hit hard and pick a faction', () => {
    const m = new Machine(1);
    const t = m.table.targets[1];
    m.debugPlace((t.a.x + t.b.x) / 2, t.a.y + 40, 0, -900);
    run(m, 0.2);
    expect(m.world.targetsUp[1]).toBe(false);
    expect(m.faction).toBe(1);
    expect(m.score).toBeGreaterThanOrEqual(POINTS.target);
  });

  it('dropping all three targets lights the event horizon and resets them', () => {
    const m = new Machine(1);
    for (const t of m.table.targets) {
      m.debugPlace((t.a.x + t.b.x) / 2, t.a.y + 40, 0, -900);
      run(m, 0.2);
    }
    expect(m.horizonLit).toBe(true);
    expect(m.world.targetsUp).toEqual([false, false, false]);
    m.debugPlace(560, 400, 0, 0);
    run(m, 1.5);
    expect(m.world.targetsUp).toEqual([true, true, true]);
  });

  it('the crystal mine holds the ball, then lets it go without catching it again', () => {
    const m = new Machine(1);
    const c = m.table.saucer.c;
    m.debugPlace(c.x - 30, c.y, 300, 0);
    run(m, 0.3);
    expect(m.balls[0].held?.by).toBe('saucer');
    expect(m.crystals).toBe(1);
    run(m, RULES.saucerHold + 1.5);
    expect(m.crystals).toBe(1);
    expect(m.balls[0].held).toBeNull();
  });

  it('three crystals bring the repair station online, which saves one drained ball', () => {
    const m = new Machine(1);
    const c = m.table.saucer.c;
    for (let i = 0; i < 3; i++) {
      m.debugPlace(c.x - 30, c.y, 300, 0);
      run(m, RULES.saucerHold + 0.5);
    }
    expect(m.repairReady).toBe(true);
    m.saveT = 0;
    m.debugDrain();
    run(m, 0.05);
    expect(m.balls).toHaveLength(1);
    expect(m.repairReady).toBe(false);
    expect(m.ballNumber).toBe(1);
  });

  it('the black hole bends a passing ball but only swallows it when lit', () => {
    const m = new Machine(1);
    const h = m.table.hole.c;
    const b = m.debugPlace(h.x - 100, h.y - 2, 600, 0);
    run(m, 0.3);
    expect(b.held).toBeNull();
    m.horizonLit = true;
    m.debugPlace(h.x - 40, h.y, 400, 0);
    run(m, 0.2);
    expect(m.balls[0].held?.by).toBe('hole');
  });

  it('a lit black hole starts three-ball multiball, and a second capture scores the jackpot', () => {
    const m = new Machine(1);
    m.horizonLit = true;
    const h = m.table.hole.c;
    m.debugPlace(h.x - 40, h.y, 400, 0);
    run(m, RULES.holeHold + 0.3);
    expect(m.multiball).toBe(true);
    expect(m.balls).toHaveLength(3);
    const before = m.score;
    const b = m.balls[0];
    b.immune = 0;
    b.p = { x: h.x - 40, y: h.y };
    b.v = { x: 400, y: 0 };
    run(m, 0.2);
    expect(m.score - before).toBeGreaterThanOrEqual(POINTS.jackpot);
  });

  it('each orbit lights one mission lamp; the third starts a mission for the chosen faction', () => {
    const m = new Machine(1);
    m.faction = 0;
    const first = m.table.sensors.find((s) => s.name === 'mission' && s.id === 0)!;
    for (let i = 0; i < 3; i++) {
      expect(m.mission).toBeNull();
      m.debugPlace(first.c.x + 30, first.c.y, -700, 0);
      run(m, 0.4);
      if (i < 2) expect(m.missionLights.filter(Boolean)).toHaveLength(i + 1);
    }
    expect(m.mission?.faction).toBe(0);
  });
});

describe('balls and game over', () => {
  it('the repair station saves balls drained early in a ball', () => {
    const m = new Machine(1);
    m.debugPlace(375, 500, 0, 300);
    run(m, 1);
    expect(m.balls.length).toBe(1);
    expect(m.ballNumber).toBe(1);
  });

  it('three drained balls end the game', () => {
    const m = new Machine(1);
    for (let i = 0; i < RULES.balls; i++) {
      m.saveT = 0;
      m.debugDrain();
      run(m, 3);
    }
    expect(m.phase).toBe('over');
  });

  it('bot games always finish, keep every ball on the table and score', () => {
    for (let g = 0; g < 4; g++) {
      const m = new Machine(500 + g);
      const bot = new Bot(rng(g));
      let t = 0;
      while (m.phase !== 'over' && t < 900) {
        m.step(bot.input(m, dt), dt);
        t += dt;
        for (const b of m.balls) {
          expect(Number.isFinite(b.p.x) && Number.isFinite(b.p.y)).toBe(true);
          expect(b.p.x).toBeGreaterThan(20);
          expect(b.p.x).toBeLessThan(790);
          expect(b.p.y).toBeGreaterThan(20);
        }
      }
      expect(m.phase).toBe('over');
      expect(m.score).toBeGreaterThan(0);
    }
  }, 60000);
});
