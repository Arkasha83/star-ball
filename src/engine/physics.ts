// Ball physics: gravity, the black hole's pull, capsule walls, bumpers, drop targets, a one-way gate,
// rotating flippers and ball-to-ball collisions. Pure functions over plain data, stepped in small
// substeps (1/600 s) so a fast ball never moves more than a third of its radius per step.

import { closestOnSegment, type Vec } from './geom';
import { BALL_R, type FlipperDef, type Table } from './table';

export const PHYS = {
  gravity: 1150,
  substeps: 10,
  maxSpeed: 2300,
  /** Coulomb friction: tangential speed lost is at most this times the normal impulse. */
  wallFriction: 0.08,
  flipperSpeed: 27, // rad/s while raising
  flipperReturn: 19, // rad/s while falling back
  flipperE: 0.28,
  /** Restitution between balls: the 2005 code's `ed = 0.9`. */
  ballE: 0.9,
  targetDropSpeed: 90,
} as const;

export interface Ball {
  id: number;
  p: Vec;
  v: Vec;
  /** When set the ball is held (saucer, black hole) and does not move. */
  held: null | { by: 'saucer' | 'hole'; t: number };
  /** Total distance travelled, for the spinning sprite and stuck detection. */
  travel: number;
  /** Seconds during which the saucer and the black hole cannot capture this ball. */
  immune: number;
}

export interface FlipperState { def: FlipperDef; angle: number; omega: number; pressed: boolean }

export type Hit =
  | { kind: 'wall'; speed: number }
  | { kind: 'sling'; id: number; speed: number }
  | { kind: 'bumper'; id: number }
  | { kind: 'target'; id: number }
  | { kind: 'flipper'; side: 'left' | 'right'; speed: number }
  | { kind: 'ball'; speed: number };

export interface World {
  table: Table;
  balls: Ball[];
  flippers: [FlipperState, FlipperState];
  targetsUp: boolean[];
  /** Plunger pull 0..1: the plunger face sits lower as it is pulled. */
  plungerPull: number;
  /** Seeded random source for the small variations real rubber and coils have. */
  random: () => number;
}

export function flipperTip(f: FlipperState): Vec {
  const { pivot, length } = f.def;
  return { x: pivot.x + Math.cos(f.angle) * length, y: pivot.y + Math.sin(f.angle) * length };
}

/** Advance flippers toward their target angle. */
export function stepFlippers(w: World, dt: number): void {
  for (const f of w.flippers) {
    const { rest, up } = f.def;
    const target = f.pressed ? up : rest;
    const dir = Math.sign(target - f.angle);
    const speed = f.pressed ? PHYS.flipperSpeed : PHYS.flipperReturn;
    let next = f.angle + dir * speed * dt;
    if ((dir > 0 && next > target) || (dir < 0 && next < target) || dir === 0) next = target;
    f.omega = dt > 0 ? (next - f.angle) / dt : 0;
    f.angle = next;
  }
}

/** One substep for every free ball. Returns what was hit, for scoring and sound. */
export function stepBalls(w: World, dt: number, hits: Hit[]): void {
  const { table } = w;
  const hole = table.hole;
  for (const b of w.balls) {
    if (b.held) continue;
    // Gravity plus the black hole's inverse-square pull.
    let ax = 0;
    let ay = PHYS.gravity;
    const hx = hole.c.x - b.p.x;
    const hy = hole.c.y - b.p.y;
    const hd2 = hx * hx + hy * hy;
    if (hd2 < hole.reach * hole.reach && hd2 > 1) {
      const hd = Math.sqrt(hd2);
      // Capped below gravity so there is no point where a ball can hover.
      const a = Math.min(PHYS.gravity * 0.82, hole.pull / Math.max(hd2, 400));
      ax += (hx / hd) * a;
      ay += (hy / hd) * a;
    }
    b.v.x += ax * dt;
    b.v.y += ay * dt;
    const sp = Math.hypot(b.v.x, b.v.y);
    if (sp > PHYS.maxSpeed) {
      b.v.x *= PHYS.maxSpeed / sp;
      b.v.y *= PHYS.maxSpeed / sp;
    }
    b.p.x += b.v.x * dt;
    b.p.y += b.v.y * dt;
    b.travel += sp * dt;

    collideStatic(w, b, hits);
    for (const f of w.flippers) collideFlipper(f, b, hits);
  }
  collideBalls(w.balls, hits);
}

function collideStatic(w: World, b: Ball, hits: Hit[]): void {
  const { table } = w;
  for (const s of table.walls) {
    const { q } = closestOnSegment(b.p, s.a, s.b);
    const min = BALL_R + s.r;
    const dx = b.p.x - q.x;
    const dy = b.p.y - q.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min || d2 === 0) continue;
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    b.p.x = q.x + nx * min;
    b.p.y = q.y + ny * min;
    const vn = b.v.x * nx + b.v.y * ny;
    if (vn < 0) {
      bounce(b, nx, ny, vn, s.e, PHYS.wallFriction);
      if (s.kind === 'sling' && -vn > 70) {
        // Kick off the rubber, skewed a little each time so two slings cannot trade a ball forever.
        const jitter = (w.random() - 0.5) * 0.5;
        const kx = nx * Math.cos(jitter) - ny * Math.sin(jitter);
        const ky = nx * Math.sin(jitter) + ny * Math.cos(jitter);
        const k = s.kick * (0.8 + w.random() * 0.4);
        b.v.x += kx * k;
        b.v.y += ky * k;
        hits.push({ kind: 'sling', id: s.id ?? 0, speed: -vn });
      } else if (-vn > 60) {
        hits.push({ kind: 'wall', speed: -vn });
      }
    }
  }

  // Plunger face in the shooter lane.
  const { lane } = table;
  const py = lane.plungerY + w.plungerPull * 22;
  if (b.p.x > lane.x0 && b.p.x < lane.x1 && b.p.y > py - BALL_R) {
    b.p.y = py - BALL_R;
    if (b.v.y > 0) b.v.y = -b.v.y * 0.2;
    b.v.x *= 0.9;
  }

  // Bumpers push the ball away at a fixed minimum speed.
  for (const bu of table.bumpers) {
    const qx = Math.max(bu.c.x - bu.half, Math.min(bu.c.x + bu.half, b.p.x));
    const qy = bu.c.y;
    const dx = b.p.x - qx;
    const dy = b.p.y - qy;
    const min = BALL_R + bu.r;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min || d2 === 0) continue;
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    b.p.x = qx + nx * min;
    b.p.y = qy + ny * min;
    const vn = b.v.x * nx + b.v.y * ny;
    if (vn < bu.kick) {
      b.v.x += nx * (bu.kick - vn);
      b.v.y += ny * (bu.kick - vn);
      hits.push({ kind: 'bumper', id: bu.id });
    }
  }

  // Drop targets that are still up.
  for (const t of table.targets) {
    if (!w.targetsUp[t.id]) continue;
    const { q } = closestOnSegment(b.p, t.a, t.b);
    const min = BALL_R + 4;
    const dx = b.p.x - q.x;
    const dy = b.p.y - q.y;
    const d2 = dx * dx + dy * dy;
    if (d2 >= min * min || d2 === 0) continue;
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    b.p.x = q.x + nx * min;
    b.p.y = q.y + ny * min;
    const vn = b.v.x * nx + b.v.y * ny;
    if (vn < 0) {
      bounce(b, nx, ny, vn, 0.4, PHYS.wallFriction);
      if (-vn > PHYS.targetDropSpeed) {
        w.targetsUp[t.id] = false;
        hits.push({ kind: 'target', id: t.id });
      }
    }
  }

  // One-way trap door: only solid from its front side.
  const g = table.gate;
  const side = (b.p.x - g.a.x) * g.n.x + (b.p.y - g.a.y) * g.n.y;
  if (side > 0) {
    const { q } = closestOnSegment(b.p, g.a, g.b);
    const min = BALL_R + 2;
    const dx = b.p.x - q.x;
    const dy = b.p.y - q.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < min * min && d2 > 0) {
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      // Only resist a ball moving into the lane from above.
      const vn = b.v.x * nx + b.v.y * ny;
      if (vn < 0) {
        b.p.x = q.x + nx * min;
        b.p.y = q.y + ny * min;
        bounce(b, nx, ny, vn, 0.35, PHYS.wallFriction);
      }
    }
  }
}

function bounce(b: Ball, nx: number, ny: number, vn: number, e: number, friction: number): void {
  // Reflect the normal component. Friction takes tangential speed in proportion to the impact
  // (Coulomb), so a hard hit scrubs some spin but a ball rolling along a wall keeps its speed.
  let tx = b.v.x - vn * nx;
  let ty = b.v.y - vn * ny;
  const vt = Math.hypot(tx, ty);
  const impact = -vn >= 25;
  // A pinball rolls: only real impacts scrub speed, never a ball resting on a slope.
  if (vt > 0 && impact) {
    const loss = Math.min(vt, friction * -vn * (1 + e));
    tx -= (tx / vt) * loss;
    ty -= (ty / vt) * loss;
  }
  // Resting contacts: no micro-bounce off a wall the ball is merely lying on.
  const out = impact ? -vn * e : 0;
  b.v.x = tx + out * nx;
  b.v.y = ty + out * ny;
}

/** Flippers are tapered capsules that rotate about their pivot; the contact point's speed is added. */
function collideFlipper(f: FlipperState, b: Ball, hits: Hit[]): void {
  const { pivot, r0, r1 } = f.def;
  const tip = flipperTip(f);
  const { q, t } = closestOnSegment(b.p, pivot, tip);
  const rr = r0 + (r1 - r0) * t;
  const min = BALL_R + rr;
  const dx = b.p.x - q.x;
  const dy = b.p.y - q.y;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min || d2 === 0) return;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  b.p.x = q.x + nx * min;
  b.p.y = q.y + ny * min;
  // Velocity of the flipper surface at the contact point: omega x r.
  const sx = -f.omega * (q.y - pivot.y);
  const sy = f.omega * (q.x - pivot.x);
  const rvx = b.v.x - sx;
  const rvy = b.v.y - sy;
  const vn = rvx * nx + rvy * ny;
  if (vn >= 0) return;
  // Resting on the flipper: just cancel the approach, so the ball rolls instead of chattering.
  const e = -vn < 25 ? 0 : PHYS.flipperE;
  b.v.x -= (1 + e) * vn * nx;
  b.v.y -= (1 + e) * vn * ny;
  if (-vn > 80) hits.push({ kind: 'flipper', side: f.def.side, speed: -vn });
}

/**
 * Ball-to-ball collisions, kept from the 2005 Pinball.CollisionResult: project both velocities onto
 * the line of centres, exchange along it with restitution 0.9 and equal masses, keep the
 * perpendicular parts. The 2005 version rewound the ball to its previous position; this one
 * separates the pair by half the overlap each.
 */
export function collideBalls(balls: Ball[], hits: Hit[]): void {
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) {
      const a = balls[i];
      const b = balls[j];
      if (a.held || b.held) continue;
      const dx = b.p.x - a.p.x;
      const dy = b.p.y - a.p.y;
      const min = BALL_R * 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const ax = dx / d;
      const ay = dy / d;
      const push = (min - d) / 2;
      a.p.x -= ax * push;
      a.p.y -= ay * push;
      b.p.x += ax * push;
      b.p.y += ay * push;
      const va1 = a.v.x * ax + a.v.y * ay;
      const vb1 = -a.v.x * ay + a.v.y * ax;
      const va2 = b.v.x * ax + b.v.y * ay;
      const vb2 = -b.v.x * ay + b.v.y * ax;
      if (va1 - va2 <= 0) continue; // already separating
      const ed = PHYS.ballE;
      const mass = 1;
      const vaP1 = va1 + ((1 + ed) * (va2 - va1)) / (1 + mass);
      const vaP2 = va2 + ((1 + ed) * (va1 - va2)) / (1 + mass);
      a.v.x = vaP1 * ax - vb1 * ay;
      a.v.y = vaP1 * ay + vb1 * ax;
      b.v.x = vaP2 * ax - vb2 * ay;
      b.v.y = vaP2 * ay + vb2 * ax;
      if (va1 - va2 > 40) hits.push({ kind: 'ball', speed: va1 - va2 });
    }
  }
}
