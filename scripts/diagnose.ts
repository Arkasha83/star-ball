import { rng } from '../src/engine/geom';
import { Machine } from '../src/engine/Machine';
import { Bot } from '../src/engine/bot';
const dt = 1 / 60;
const spots = new Map<string, number>();
for (let g = 0; g < 30; g++) {
  const m = new Machine(2000 + g);
  const bot = new Bot(rng(1000 + g));
  let t = 0;
  while (m.phase !== 'over' && t < 1200) {
    m.step(bot.input(m, dt), dt);
    t += dt;
    if (m.events.some((e) => e.kind === 'nudge')) for (const b of m.balls) { const k = `${Math.round(b.p.x / 10) * 10},${Math.round(b.p.y / 10) * 10}`; spots.set(k, (spots.get(k) ?? 0) + 1); }
  }
}
console.log([...spots.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => `${k}:${n}`).join('  '));
