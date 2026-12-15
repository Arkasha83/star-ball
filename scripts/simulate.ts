// Headless play: runs bot games and reports how the table behaves.
//   npm run sim -- [games=40]
import { rng } from '../src/engine/geom';
import { Machine } from '../src/engine/Machine';
import { Bot } from '../src/engine/bot';

const games = Number(process.argv[2] ?? 40);
const dt = 1 / 60;
const tally = new Map<string, number>();
const bump = (k: string, n = 1) => tally.set(k, (tally.get(k) ?? 0) + n);
let escapes = 0;
let totalTime = 0;
const scores: number[] = [];
const ballTimes: number[] = [];
const drainX: number[] = [];

for (let g = 0; g < games; g++) {
  const r = rng(1000 + g);
  const m = new Machine(2000 + g);
  const bot = new Bot(r);
  let ballStart = 0;
  let t = 0;
  while (m.phase !== 'over' && t < 60 * 20) {
    const before = m.balls.map((b) => ({ ...b.p }));
    m.step(bot.input(m, dt), dt);
    t += dt;
    for (const b of m.balls) {
      // Out-of-bounds check: inside the cabinet rectangle at all times.
      if (b.p.x < 20 || b.p.x > 790 || b.p.y < 20) { escapes++; console.log('escape', g, t.toFixed(2), b.p, b.v); }
    }
    for (const e of m.events) {
      bump(e.kind === 'rollover' ? `rollover:${e.name}` : e.kind);
      if (e.kind === 'drain') { const last = before[0]; if (last) drainX.push(Math.round(last.x)); }
      if (e.kind === 'ballOver') { ballTimes.push(t - ballStart); ballStart = t; }
    }
  }
  totalTime += t;
  scores.push(m.score);
}
const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
console.log(`games ${games}, avg game ${(totalTime / games).toFixed(1)} s, avg ball ${avg(ballTimes).toFixed(1)} s, escapes ${escapes}`);
console.log(`score avg ${Math.round(avg(scores)).toLocaleString('en-US')}, max ${Math.max(...scores).toLocaleString('en-US')}`);
console.log([...tally.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${(n / games).toFixed(1)}`).join('  '));
