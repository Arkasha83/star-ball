// A simple autopilot: flips when a falling ball reaches a flipper, and plunges with a random pull.
// Drives the attract-mode demo behind the title screen, and the headless simulation.

import { closestOnSegment, dist } from './geom';
import { flipperTip } from './physics';
import type { Input, Machine } from './Machine';

export class Bot {
  private hold = [0, 0];
  private plungeT = 0;
  private pull = 0.8;

  constructor(private random: () => number = Math.random) {}

  input(m: Machine, dt: number): Input {
    const out: Input = { left: false, right: false, plunge: false };
    m.world.flippers.forEach((f, i) => {
      this.hold[i] = Math.max(0, this.hold[i] - dt);
      // Look at the flipper in its raised position, so the bot flips just before contact.
      const tip = flipperTip({ ...f, angle: f.def.rest });
      for (const b of m.balls) {
        if (b.held) continue;
        const { q, t } = closestOnSegment(b.p, f.def.pivot, tip);
        const d = dist(b.p, q);
        const ahead = d < 30 + Math.max(0, b.v.y) * 0.035;
        if (ahead && b.v.y > -150 && t > 0.25 && this.hold[i] === 0) this.hold[i] = 0.18 + this.random() * 0.12;
      }
      if (i === 0) out.left = this.hold[i] > 0;
      else out.right = this.hold[i] > 0;
    });
    if (m.ballInLane && m.phase === 'play') {
      if (this.plungeT === 0) this.pull = 0.55 + this.random() * 0.45;
      this.plungeT += dt;
      out.plunge = this.plungeT < this.pull / 1.3 + 0.35;
      if (!out.plunge) this.plungeT = 0;
      if (this.plungeT < 0.35) out.plunge = false;
    } else this.plungeT = 0;
    return out;
  }
}
