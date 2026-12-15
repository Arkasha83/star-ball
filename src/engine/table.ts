// The Star Ball table, laid out after the 2005 design sketch ("Premier Jet"): an 800x600 landscape
// playfield with a shooter lane on the right, a launch orbit across the top, a crystal mine top-left,
// three faction lanes, three pop bumpers, a black hole that bends gravity, two slingshots, and a
// repair station between the flippers.

import { arcPoints, v, type Vec } from './geom';

export const TABLE_W = 800;
export const TABLE_H = 600;
export const BALL_R = 9;

export type WallKind = 'wall' | 'sling' | 'kicker' | 'post' | 'guide';

export interface Segment {
  a: Vec;
  b: Vec;
  /** Half thickness: segments are capsules. */
  r: number;
  kind: WallKind;
  /** Restitution along the normal. */
  e: number;
  /** Extra outward speed added on a hit (slingshots and kickers). */
  kick: number;
  /** Index into Table.slings for flashing, when the segment is a kicker. */
  id?: number;
}

/** Pop bumper: a horizontal capsule (the sketch's pill shapes), centre c, half-length `half`, radius r. */
export interface Bumper { c: Vec; half: number; r: number; kick: number; id: number }
export interface DropTarget { a: Vec; b: Vec; id: number }
export interface Sensor { c: Vec; r: number; name: SensorName; id: number }
export type SensorName = 'mission' | 'lane' | 'hyper';
export interface Gate { a: Vec; b: Vec; /** unit normal pointing to the blocked side */ n: Vec }

export interface FlipperDef {
  side: 'left' | 'right';
  pivot: Vec;
  length: number;
  r0: number;
  r1: number;
  /** Angle at rest and fully raised, in radians (screen space, clockwise from +x). */
  rest: number;
  up: number;
}

export interface Table {
  walls: Segment[];
  bumpers: Bumper[];
  targets: DropTarget[];
  sensors: Sensor[];
  gate: Gate;
  flippers: [FlipperDef, FlipperDef];
  /** Crystal mine saucer: captures a ball that comes within its radius. */
  saucer: { c: Vec; r: number };
  /** Black hole: pulls balls within `reach`; swallows them through `core` when lit. */
  hole: { c: Vec; core: number; reach: number; pull: number };
  /** Shooter lane: the ball rests on the plunger at `rest`. */
  lane: { x0: number; x1: number; rest: Vec; plungerY: number };
  /** Repair station (ball saver) relaunch point, below the flippers. */
  station: Vec;
  drainY: number;
  /** Outline polygons for drawing (walls as continuous strokes). */
  outlines: Vec[][];
  slings: { tri: Vec[]; kick: [Vec, Vec] }[];
}

function chain(out: Segment[], pts: Vec[], kind: WallKind = 'wall', r = 3, e = 0.45): void {
  for (let i = 0; i < pts.length - 1; i++) out.push({ a: pts[i], b: pts[i + 1], r, kind, e, kick: 0 });
}

export function buildTable(): Table {
  const walls: Segment[] = [];
  const outlines: Vec[][] = [];

  // Outer cabinet: left wall, top-left arc, top wall, top-right arc, right wall.
  const outer: Vec[] = [
    v(20, 470),
    v(20, 110),
    ...arcPoints(110, 110, 90, Math.PI, Math.PI * 1.5, 12).slice(1),
    ...arcPoints(700, 110, 90, Math.PI * 1.5, Math.PI * 2, 12),
    v(790, 600),
  ];
  chain(walls, outer);
  outlines.push(outer);

  // Shooter lane inner wall.
  const laneWall = [v(756, 610), v(756, 232)];
  chain(walls, laneWall);
  outlines.push(laneWall);

  // Bottom aprons funnelling into the drain.
  const leftApron = [v(20, 470), v(300, 600), v(300, 612)];
  const rightApron = [v(756, 470), v(456, 600), v(456, 612)];
  chain(walls, leftApron);
  chain(walls, rightApron);
  outlines.push(leftApron, rightApron);

  // Hyperspace lane (left): a guide and a sloped floor that returns the ball to the left inlane.
  const hyperGuide = [v(58, 150), v(58, 236)];
  const hyperFloor = [v(20, 268), v(80, 316)];
  chain(walls, hyperGuide, 'guide', 4);
  chain(walls, hyperFloor, 'guide', 3);
  outlines.push(hyperGuide, hyperFloor);

  // Crystal mine: right wall and a floor sloping back out to the left.
  const mineWall = [v(240, 20), v(240, 118)];
  const mineFloor = [v(240, 104), v(112, 126)];
  chain(walls, mineWall, 'wall', 4);
  chain(walls, mineFloor, 'guide', 3);
  outlines.push(mineWall, mineFloor);

  // Faction lane posts and the mission channel guide.
  for (const x of [297, 359, 421]) {
    const post = [v(x, 60), v(x, 118)];
    chain(walls, post, 'post', 7);
  }
  // Sloped so a slow ball rolls out to the left and drops back into play beside the last post.
  const channel = [v(650, 50), v(458, 66)];
  chain(walls, channel, 'guide', 4);
  outlines.push(channel);

  // Inlane guides into the flipper pivots. The left side has no outlane: the hyperspace floor covers it.
  const leftGuide = [v(80, 316), v(80, 440), v(242, 477)];
  const rightGuide = [v(690, 316), v(690, 440), v(508, 477)];
  chain(walls, leftGuide, 'guide', 3);
  chain(walls, rightGuide, 'guide', 3);
  outlines.push(leftGuide, rightGuide);

  // Slingshots: the long inner edge kicks.
  const slings: Table['slings'] = [];
  const addSling = (tri: Vec[], kickEdge: [Vec, Vec]) => {
    const id = slings.length;
    slings.push({ tri, kick: kickEdge });
    walls.push({ a: kickEdge[0], b: kickEdge[1], r: 4, kind: 'sling', e: 0.5, kick: 330, id });
    // the other two edges are plain
    const [p0, p1, p2] = tri;
    const edges: [Vec, Vec][] = [[p0, p1], [p1, p2], [p2, p0]];
    for (const [a, b] of edges) {
      const same = (a === kickEdge[0] && b === kickEdge[1]) || (a === kickEdge[1] && b === kickEdge[0]);
      if (!same) walls.push({ a, b, r: 4, kind: 'wall', e: 0.4, kick: 0 });
    }
  };
  const lTop = v(114, 318), lMid = v(114, 408), lBot = v(196, 432);
  addSling([lTop, lMid, lBot], [lTop, lBot]);
  const rTop = v(636, 312), rMid = v(636, 408), rBot = v(554, 432);
  addSling([rTop, rMid, rBot], [rTop, rBot]);
  // The deflector near the top-right orbit (the sketch's triangle), kicking toward the playfield.
  const dTop = v(706, 128), dLeft = v(652, 168), dBot = v(708, 200);
  addSling([dTop, dLeft, dBot], [dLeft, dBot]);

  // Pop bumpers (the sketch's "?" sprites).
  const bumpers: Bumper[] = [
    { c: v(390, 186), half: 10, r: 15, kick: 470, id: 0 },
    { c: v(294, 262), half: 10, r: 15, kick: 470, id: 1 },
    { c: v(468, 300), half: 10, r: 15, kick: 470, id: 2 },
  ];

  // Faction drop targets across the three lane mouths.
  const targets: DropTarget[] = [
    { a: v(244, 120), b: v(290, 120), id: 0 },
    { a: v(304, 120), b: v(352, 120), id: 1 },
    { a: v(366, 120), b: v(414, 120), id: 2 },
  ];

  const sensors: Sensor[] = [
    // Mission rollovers in the launch channel, right to left.
    { c: v(610, 38), r: 15, name: 'mission', id: 0 },
    { c: v(545, 38), r: 15, name: 'mission', id: 1 },
    { c: v(480, 38), r: 15, name: 'mission', id: 2 },
    // Faction lane rollovers.
    { c: v(267, 82), r: 13, name: 'lane', id: 0 },
    { c: v(328, 82), r: 13, name: 'lane', id: 1 },
    { c: v(390, 82), r: 13, name: 'lane', id: 2 },
    // Hyperspace lane.
    { c: v(39, 190), r: 16, name: 'hyper', id: 0 },
  ];

  // One-way trap door at the top of the shooter lane: the ball leaves the lane, but cannot fall back in.
  const ga = v(756, 232), gb = v(790, 198);
  const gl = Math.hypot(gb.x - ga.x, gb.y - ga.y);
  const gate: Gate = { a: ga, b: gb, n: { x: -(gb.y - ga.y) / gl, y: (gb.x - ga.x) / gl } };
  // n currently points down-right (into the lane); the blocked side is the lane, so a ball coming from
  // above (up-left) is pushed back up-left. Store the normal of the side the ball must stay on.
  gate.n = { x: -gate.n.x, y: -gate.n.y };

  const flippers: [FlipperDef, FlipperDef] = [
    { side: 'left', pivot: v(250, 488), length: 104, r0: 11, r1: 5.5, rest: rad(30), up: rad(-26) },
    { side: 'right', pivot: v(500, 488), length: 104, r0: 11, r1: 5.5, rest: rad(150), up: rad(206) },
  ];

  return {
    walls,
    bumpers,
    targets,
    sensors,
    gate,
    flippers,
    saucer: { c: v(166, 42), r: 15 },
    hole: { c: v(562, 186), core: 15, reach: 125, pull: 950000 },
    lane: { x0: 756, x1: 790, rest: v(773, 572), plungerY: 581 },
    station: v(375, 578),
    drainY: 632,
    outlines,
    slings,
  };
}

function rad(deg: number): number {
  return (deg * Math.PI) / 180;
}
