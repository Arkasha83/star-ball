// Canvas renderer. The scene is 1060x600 logical pixels: an 800x600 table between two score panels.
// The static layer (nebula, playfield art, walls) is drawn once into an offscreen canvas.

import { rng, v, type Vec } from '../engine/geom';
import { FACTIONS, FACTION_COLORS, type Machine } from '../engine/Machine';
import { flipperTip, type FlipperState } from '../engine/physics';
import { BALL_R, TABLE_H, TABLE_W, type Table } from '../engine/table';

export const VIEW_W = 1060;
export const VIEW_H = 600;
export const TABLE_X = 130;

const NEON = '#6fd8ff';
const RED = '#ff3b52';
const GOLD = '#ffd75e';
const FONT = "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif";

/** 'nebula': the 2005 sketch drawn in white over the nebula, as the 2005 game showed it.
 *  'sketch': the design drawing as it is, on white. 'neon': a glowing version. */
export type Skin = 'nebula' | 'sketch' | 'neon';

// Colours of the 2005 sketch (drawn in MS Paint): pure black, red, blue and green on white.
const INK = '#141414';
const S_RED = '#e8101c';
const S_BLUE = '#1a1ae6';
const S_GREEN = '#0a8a1e';
const PAPER = '#ffffff';
const S_FONT = "Arial, Helvetica, sans-serif";

interface Particle { x: number; y: number; vx: number; vy: number; t: number; c: string }

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private staticLayer: HTMLCanvasElement | null = null;
  private dpr = 1;
  private sprites: Record<string, HTMLImageElement> = {};
  private particles: Particle[] = [];
  private trails = new Map<number, Vec[]>();
  private time = 0;
  private _skin: Skin = 'nebula';
  /** Line and fill colours of the sketch table: dark on paper, or light on the nebula. */
  private ink = INK;
  private paper = PAPER;
  best = 0;

  get skin(): Skin { return this._skin; }
  set skin(s: Skin) {
    this._skin = s;
    this.ink = s === 'nebula' ? '#f2f2f2' : INK;
    this.paper = s === 'nebula' ? 'rgba(10,6,20,0.85)' : PAPER;
    this.staticLayer = null;
  }

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    // The 2005 ball sprites: one per direction of travel.
    for (const d of ['Up', 'UpRight', 'Right', 'DownRight', 'Down', 'DownLeft', 'Left', 'UpLeft']) {
      const img = new Image();
      img.src = `./original/ball/ball${d}.png`;
      this.sprites[d] = img;
    }
  }

  /** Size the backing store to the element's CSS size times the device pixel ratio. */
  resize(cssW: number, cssH: number): void {
    const dpr = Math.min(3, window.devicePixelRatio || 1) * (cssW / VIEW_W);
    this.canvas.width = Math.round(VIEW_W * dpr);
    this.canvas.height = Math.round(VIEW_H * dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    if (Math.abs(dpr - this.dpr) > 0.01 || !this.staticLayer) {
      this.dpr = dpr;
      this.staticLayer = null;
    }
  }

  burst(x: number, y: number, color: string, n = 10): void {
    const r = Math.random;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const s = 80 + r() * 220;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0.35 + r() * 0.3, c: color });
    }
  }

  draw(m: Machine, dt: number, opts: { showHud: boolean }): void {
    this.time += dt;
    const ctx = this.ctx;
    const sketch = this._skin !== 'neon';
    if (!this.staticLayer) this.staticLayer = sketch ? this.buildSketch(m.table) : this.buildStatic(m.table);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.staticLayer, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    ctx.save();
    ctx.translate(TABLE_X, 0);
    if (sketch) {
      this.sketchDynamic(m);
      this.drawBalls(m);
      this.drawParticles(dt);
      this.drawMessages(m);
      ctx.restore();
      if (opts.showHud) this.drawPanels(m);
      else this.drawPanelsIdle();
      return;
    }
    this.drawLights(m);
    this.drawTargets(m);
    this.drawHole(m);
    this.drawSaucer(m);
    this.drawBumpers(m);
    this.drawSlings(m);
    this.drawStation(m);
    this.drawPlunger(m);
    for (const f of m.world.flippers) this.drawFlipper(f);
    this.drawBalls(m);
    this.drawParticles(dt);
    this.drawMessages(m);
    ctx.restore();

    if (opts.showHud) this.drawPanels(m);
    else this.drawPanelsIdle();
  }

  // ------------------------------------------------------------------ static art

  private buildStatic(t: Table): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(VIEW_W * this.dpr);
    c.height = Math.round(VIEW_H * this.dpr);
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.scale(this.dpr, this.dpr);

    // Deep space and a Trifid-style nebula, centred on the table.
    drawTrifid(ctx, TABLE_X + 400, 270);

    ctx.save();
    ctx.translate(TABLE_X, 0);
    // Darken outside the cabinet so the table reads as an object.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(-TABLE_X, 0, TABLE_X, VIEW_H);
    ctx.fillRect(TABLE_W, 0, TABLE_X, VIEW_H);

    this.drawInserts(ctx, t);

    // Walls: a dark core with a neon edge.
    const stroke = (pts: Vec[], width: number, color: string) => {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.strokeStyle = color;
      ctx.lineWidth = width + 3;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#0b0d18';
      ctx.lineWidth = Math.max(1, width - 1);
      ctx.stroke();
    };
    for (const o of t.outlines) stroke(o, 6, NEON);
    for (const s of t.walls.filter((w) => w.kind === 'post')) stroke([s.a, s.b], 14, '#8b7bff');
    // Sling bodies
    for (const s of t.slings) {
      ctx.beginPath();
      s.tri.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(20,22,44,0.9)';
      ctx.fill();
      ctx.strokeStyle = NEON;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // Gate flap
    ctx.strokeStyle = RED;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(t.gate.a.x, t.gate.a.y);
    ctx.lineTo(t.gate.b.x, t.gate.b.y);
    ctx.stroke();
    ctx.restore();
    return c;
  }

  private drawInserts(ctx: CanvasRenderingContext2D, t: Table): void {
    // Faint playfield fill inside the cabinet.
    ctx.fillStyle = 'rgba(10,14,40,0.28)';
    ctx.fillRect(20, 20, 770, 590);

    const label = (text: string, x: number, y: number, size: number, color: string, rot = 0, align: CanvasTextAlign = 'center') => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.font = `700 ${size}px ${FONT}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    const arrow = (x: number, y: number, rot: number, color: string, s = 1) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(s, s);
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.lineTo(9, 6);
      ctx.lineTo(0, 1);
      ctx.lineTo(-9, 6);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    };

    label('CRYSTAL MINE', 168, 95, 11, 'rgba(156,246,200,0.75)');
    label('HYPERSPACE', 39, 210, 10, 'rgba(127,227,255,0.7)', -Math.PI / 2);
    arrow(39, 250, 0, 'rgba(127,227,255,0.35)');
    label('LAUNCH MISSIONS', 545, 74, 9, 'rgba(255,215,94,0.65)', -0.08);
    label('LAUNCH', 773, 300, 10, 'rgba(255,215,94,0.6)', -Math.PI / 2);
    arrow(773, 380, 0, 'rgba(255,215,94,0.3)');
    label('REPAIR STATION', 375, 548, 10, 'rgba(156,246,200,0.6)');
    for (let i = 0; i < 3; i++) {
      const tg = t.targets[i];
      label(FACTIONS[i], (tg.a.x + tg.b.x) / 2, 136, 10, FACTION_COLORS[i]);
    }
    // Inlane arrows toward the flippers
    arrow(97, 360, Math.PI, 'rgba(111,216,255,0.25)', 0.8);
    arrow(663, 360, Math.PI, 'rgba(111,216,255,0.25)', 0.8);
    // Centre decoration: the 2005 project's name.
    label('STAR BALL', 375, 410, 30, 'rgba(255,255,255,0.07)');
  }

  // ------------------------------------------------------------------ dynamic parts

  private glowCircle(x: number, y: number, r: number, color: string, on: boolean): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (on) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      ctx.fillStyle = color;
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = on ? '#fff' : color;
    ctx.globalAlpha = on ? 1 : 0.5;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawLights(m: Machine): void {
    const blink = Math.floor(this.time * 4) % 2 === 0;
    for (const s of m.table.sensors) {
      if (s.name === 'mission') this.glowCircle(s.c.x, s.c.y + 2, 6, GOLD, m.missionLights[s.id] || (!!m.mission && blink));
      else if (s.name === 'lane') this.glowCircle(s.c.x, s.c.y, 6, FACTION_COLORS[s.id], m.laneLights[s.id]);
      else this.glowCircle(s.c.x, s.c.y + 20, 6, '#7fe3ff', m.mission?.faction === 1 ? blink : m.jumps % 3 > 0);
    }
  }

  private drawTargets(m: Machine): void {
    const ctx = this.ctx;
    m.table.targets.forEach((t, i) => {
      const up = m.world.targetsUp[i];
      const sel = m.faction === i;
      ctx.lineCap = 'butt';
      ctx.lineWidth = up ? 8 : 2;
      ctx.strokeStyle = up ? FACTION_COLORS[i] : 'rgba(255,255,255,0.18)';
      if (up && sel) {
        ctx.shadowColor = FACTION_COLORS[i];
        ctx.shadowBlur = 14;
      }
      ctx.beginPath();
      ctx.moveTo(t.a.x + 2, t.a.y);
      ctx.lineTo(t.b.x - 2, t.b.y);
      ctx.stroke();
      ctx.shadowBlur = 0;
    });
  }

  private drawHole(m: Machine): void {
    const ctx = this.ctx;
    const { c, core, reach } = m.table.hole;
    const lit = m.horizonLit || m.multiball;
    // Gravity field rings
    for (let i = 1; i <= 3; i++) {
      const rr = (reach / 3) * i - ((this.time * 18) % (reach / 3));
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(1, rr), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(193,140,255,${0.05 + (1 - rr / reach) * 0.12})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // Accretion disk
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(this.time * (lit ? 2.6 : 0.8));
    for (let i = 0; i < 3; i++) {
      ctx.rotate((Math.PI * 2) / 3);
      ctx.beginPath();
      ctx.ellipse(0, 0, core + 14, core + 5, 0, 0, Math.PI * 1.1);
      ctx.strokeStyle = lit ? `rgba(220,170,255,${0.9 - i * 0.2})` : `rgba(193,140,255,${0.45 - i * 0.1})`;
      ctx.lineWidth = 3 - i * 0.6;
      ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(c.x, c.y, core, 0, Math.PI * 2);
    ctx.fillStyle = '#000';
    ctx.shadowColor = lit ? '#c18cff' : '#5b3a8a';
    ctx.shadowBlur = lit ? 24 : 10;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = lit ? '#e8d2ff' : '#7b5aa8';
    ctx.lineWidth = 2;
    ctx.stroke();
    if (lit) {
      ctx.font = `700 9px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = Math.floor(this.time * 3) % 2 ? '#fff' : '#c18cff';
      ctx.fillText(m.multiball ? 'JACKPOT' : 'MULTIBALL', c.x, c.y + core + 24);
    }
  }

  private drawSaucer(m: Machine): void {
    const ctx = this.ctx;
    const { c, r } = m.table.saucer;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fill();
    ctx.strokeStyle = '#9cf6c8';
    ctx.lineWidth = 2;
    ctx.shadowColor = '#9cf6c8';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Crystal glyphs around the mine, one per crystal mined this ball (up to 6).
    for (let i = 0; i < 6; i++) {
      const x = 92 + i * 22, y = 113 - (i % 2) * 2;
      this.crystal(x + 10, y - 2, i < m.crystals ? '#9cf6c8' : 'rgba(156,246,200,0.18)');
    }
  }

  private crystal(x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x + 4, y);
    ctx.lineTo(x, y + 6);
    ctx.lineTo(x - 4, y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  private drawBumpers(m: Machine): void {
    const ctx = this.ctx;
    for (const b of m.table.bumpers) {
      const f = m.flash.bumper[b.id] > 0;
      const swarm = m.mission?.faction === 0;
      const col = FACTION_COLORS[b.id];
      pill(ctx, b.c.x, b.c.y, b.half, b.r + (f ? 3 : 0));
      const g = ctx.createRadialGradient(b.c.x - 6, b.c.y - 6, 2, b.c.x, b.c.y, b.r + b.half);
      g.addColorStop(0, f ? '#fff' : '#3b4cff');
      g.addColorStop(1, f ? col : '#141a5a');
      ctx.fillStyle = g;
      ctx.shadowColor = swarm || f ? col : '#3b4cff';
      ctx.shadowBlur = swarm || f ? 22 : 8;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = col;
      ctx.stroke();
      this.factionIcon(b.id, b.c.x, b.c.y, f ? '#000' : '#fff');
    }
  }

  /** Small sprites for the three factions: a bug, a ship, a prism. */
  private factionIcon(i: number, x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    if (i === 0) {
      ctx.ellipse(0, 1, 5, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * 4, -2); ctx.lineTo(s * 9, -6);
        ctx.moveTo(s * 4, 2); ctx.lineTo(s * 9, 3);
        ctx.moveTo(s * 2, -6); ctx.lineTo(s * 5, -10);
        ctx.stroke();
      }
    } else if (i === 1) {
      ctx.moveTo(0, -9); ctx.lineTo(7, 7); ctx.lineTo(0, 3); ctx.lineTo(-7, 7);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.moveTo(0, -9); ctx.lineTo(8, 5); ctx.lineTo(-8, 5);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -9); ctx.lineTo(0, 5);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSlings(m: Machine): void {
    const ctx = this.ctx;
    m.table.slings.forEach((s, i) => {
      const f = m.flash.sling[i] > 0;
      ctx.beginPath();
      ctx.moveTo(s.kick[0].x, s.kick[0].y);
      ctx.lineTo(s.kick[1].x, s.kick[1].y);
      ctx.strokeStyle = f ? '#fff' : RED;
      ctx.lineWidth = f ? 6 : 4;
      ctx.shadowColor = RED;
      ctx.shadowBlur = f ? 20 : 8;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.shadowBlur = 0;
    });
  }

  private drawStation(m: Machine): void {
    const ctx = this.ctx;
    const { x, y } = m.table.station;
    const active = m.saveT > 0 || m.repairReady;
    const f = m.flash.station > 0;
    const pulse = 0.6 + Math.sin(this.time * 6) * 0.4;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = f ? '#fff' : active ? `rgba(156,246,200,${pulse})` : 'rgba(156,246,200,0.12)';
    ctx.shadowColor = '#9cf6c8';
    ctx.shadowBlur = active ? 16 : 0;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#9cf6c8';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // A plus sign: repairs
    ctx.fillStyle = active ? '#0b2a1d' : 'rgba(156,246,200,0.4)';
    ctx.fillRect(x - 1.5, y - 5, 3, 10);
    ctx.fillRect(x - 5, y - 1.5, 10, 3);
  }

  private drawPlunger(m: Machine): void {
    const ctx = this.ctx;
    const { lane } = m.table;
    const py = lane.plungerY + m.world.plungerPull * 22;
    const cx = (lane.x0 + lane.x1) / 2;
    ctx.fillStyle = '#c9ced8';
    ctx.fillRect(cx - 12, py, 24, 5);
    // Spring
    ctx.strokeStyle = '#8a93a6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const coils = 6;
    const bottom = 612;
    for (let i = 0; i <= coils * 2; i++) {
      const yy = py + 5 + ((bottom - py - 5) * i) / (coils * 2);
      const xx = cx + (i % 2 ? 8 : -8);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();
    if (m.world.plungerPull > 0) {
      ctx.fillStyle = GOLD;
      ctx.fillRect(lane.x1 + 4, 600 - m.world.plungerPull * 80, 4, m.world.plungerPull * 80);
    }
  }

  private drawFlipper(f: FlipperState): void {
    const ctx = this.ctx;
    const { pivot, r0, r1 } = f.def;
    const tip = flipperTip(f);
    const a = f.angle;
    const nx = -Math.sin(a), ny = Math.cos(a);
    ctx.beginPath();
    ctx.arc(pivot.x, pivot.y, r0, a + Math.PI / 2, a - Math.PI / 2);
    ctx.lineTo(tip.x - nx * r1, tip.y - ny * r1);
    ctx.arc(tip.x, tip.y, r1, a - Math.PI / 2, a + Math.PI / 2);
    ctx.closePath();
    const g = ctx.createLinearGradient(pivot.x, pivot.y - r0, pivot.x, pivot.y + r0);
    g.addColorStop(0, '#ff7183');
    g.addColorStop(1, '#c2102b');
    ctx.fillStyle = g;
    ctx.shadowColor = RED;
    ctx.shadowBlur = f.pressed ? 16 : 6;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pivot.x, pivot.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  }

  private drawBalls(m: Machine): void {
    const ctx = this.ctx;
    const live = new Set<number>();
    for (const b of m.balls) {
      live.add(b.id);
      const trail = this.trails.get(b.id) ?? [];
      trail.push({ ...b.p });
      if (trail.length > 7) trail.shift();
      this.trails.set(b.id, trail);
      const sp = Math.hypot(b.v.x, b.v.y);
      if (sp > 500 && !b.held) {
        trail.forEach((p, i) => {
          ctx.beginPath();
          ctx.arc(p.x, p.y, BALL_R * (i / trail.length), 0, Math.PI * 2);
          ctx.fillStyle = this._skin === 'sketch' ? `rgba(0,0,0,${(i / trail.length) * 0.12})` : `rgba(160,220,255,${(i / trail.length) * 0.25})`;
          ctx.fill();
        });
      }
      let x = b.p.x, y = b.p.y, s = 1;
      if (b.held?.by === 'hole') {
        // Spiral into the singularity.
        const k = Math.max(0, b.held.t) * 4;
        x += Math.cos(this.time * 14) * k * 3;
        y += Math.sin(this.time * 14) * k * 3;
        s = 0.4 + Math.min(1, k / 6) * 0.6;
      }
      const img = this.sprites[direction(b.v.x, b.v.y)];
      const d = BALL_R * 2 * s;
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 3;
      if (img?.complete && img.naturalWidth) ctx.drawImage(img, x - d / 2, y - d / 2, d, d);
      else {
        ctx.beginPath();
        ctx.arc(x, y, d / 2, 0, Math.PI * 2);
        ctx.fillStyle = '#ccc';
        ctx.fill();
      }
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
    for (const id of [...this.trails.keys()]) if (!live.has(id)) this.trails.delete(id);
  }

  private drawParticles(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      p.t -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.t * 3));
      ctx.fillStyle = p.c;
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.t > 0);
  }

  private drawMessages(m: Machine): void {
    const msg = m.messages[m.messages.length - 1];
    let text = msg?.text;
    let sub = msg?.sub;
    let color = msg?.color ?? GOLD;
    if (m.phase === 'bonus') {
      text = `BALL ${m.ballNumber} BONUS`;
      sub = m.lastBonus.toLocaleString('en-US');
      color = GOLD;
    }
    if (!text) return;
    const ctx = this.ctx;
    const y = 338;
    ctx.save();
    const sk = this._skin !== 'neon';
    if (sk) color = ink(color);
    ctx.fillStyle = sk ? 'rgba(255,255,255,0.92)' : 'rgba(4,6,18,0.72)';
    ctx.fillRect(140, y - 26, 470, sub ? 58 : 40);
    ctx.strokeStyle = sk ? INK : color;
    ctx.lineWidth = sk ? 3 : 1.5;
    ctx.strokeRect(140, y - 26, 470, sub ? 58 : 40);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = sk ? `italic 700 24px ${S_FONT}` : `800 24px ${FONT}`;
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = sk ? 0 : 12;
    ctx.fillText(text, 375, y - 6);
    ctx.shadowBlur = 0;
    if (sub) {
      ctx.font = sk ? `italic 13px ${S_FONT}` : `600 13px ${FONT}`;
      ctx.fillStyle = sk ? INK : '#e8ecf5';
      ctx.fillText(sub, 375, y + 18);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ side panels

  private panelFrame(x: number): void {
    const ctx = this.ctx;
    const sketch = this._skin !== 'neon';
    ctx.fillStyle = sketch ? PAPER : 'rgba(6,8,20,0.78)';
    ctx.fillRect(x + 8, 10, TABLE_X - 16, VIEW_H - 20);
    ctx.strokeStyle = sketch ? INK : 'rgba(111,216,255,0.35)';
    ctx.lineWidth = sketch ? 3 : 1;
    ctx.strokeRect(x + 8.5, 10.5, TABLE_X - 17, VIEW_H - 21);
  }

  private stat(x: number, y: number, label: string, value: string, color = '#fff', size = 20): void {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const sketch = this._skin !== 'neon';
    ctx.font = sketch ? `italic 11px ${S_FONT}` : `700 10px ${FONT}`;
    ctx.fillStyle = sketch ? '#555' : 'rgba(169,179,194,0.9)';
    ctx.fillText(sketch ? label.charAt(0) + label.slice(1).toLowerCase() : label, x, y);
    ctx.font = sketch ? `700 ${size}px ${S_FONT}` : `800 ${size}px ${FONT}`;
    ctx.fillStyle = sketch ? ink(color) : color;
    ctx.fillText(value, x, y + size + 4);
  }

  private drawPanelsIdle(): void {
    this.panelFrame(0);
    this.panelFrame(TABLE_X + TABLE_W);
    const cx = TABLE_X / 2;
    this.stat(cx, 60, 'HIGH SCORE', this.best.toLocaleString('en-US'), GOLD, 15);
    const rx = TABLE_X + TABLE_W + TABLE_X / 2;
    this.stat(rx, 60, 'DEMO', 'PLAY', NEON, 15);
  }

  private drawPanels(m: Machine): void {
    const ctx = this.ctx;
    this.panelFrame(0);
    this.panelFrame(TABLE_X + TABLE_W);
    const cx = TABLE_X / 2;
    ctx.save();
    ctx.textAlign = 'center';
    const sk = this._skin !== 'neon';
    ctx.font = sk ? `italic 700 19px ${S_FONT}` : `900 19px ${FONT}`;
    ctx.fillStyle = sk ? S_RED : '#fff';
    ctx.shadowColor = NEON;
    ctx.shadowBlur = sk ? 0 : 10;
    ctx.fillText('STAR', cx, 44);
    ctx.fillText('BALL', cx, 66);
    ctx.restore();
    this.stat(cx, 110, 'SCORE', m.score.toLocaleString('en-US'), '#fff', m.score >= 10_000_000 ? 15 : 18);
    this.stat(cx, 175, 'BALL', `${m.ballNumber} / 3`, '#fff', 20);
    this.stat(cx, 240, 'HIGH SCORE', Math.max(this.best, m.score).toLocaleString('en-US'), GOLD, 14);
    // Balls remaining as little sprites
    const img = this.sprites.UpRight;
    for (let i = 0; i < 3 - m.ballNumber; i++) {
      if (img?.complete && img.naturalWidth) ctx.drawImage(img, cx - 20 + i * 22, 210, 16, 16);
    }

    const rx = TABLE_X + TABLE_W + TABLE_X / 2;
    this.stat(rx, 40, 'BONUS', `×${m.multiplier}`, NEON, 20);
    this.stat(rx, 100, 'CRYSTALS', String(m.crystals), '#9cf6c8', 20);
    this.stat(rx, 160, 'JUMPS', String(m.jumps), '#7fe3ff', 20);
    const fac = m.faction === null ? '—' : FACTIONS[m.faction];
    this.stat(rx, 220, 'FACTION', fac, m.faction === null ? '#666' : FACTION_COLORS[m.faction], 16);
    if (m.mission) {
      this.stat(rx, 280, 'MISSION', `${Math.ceil(m.mission.t)}s`, FACTION_COLORS[m.mission.faction], 20);
    } else {
      const lit = m.missionLights.filter(Boolean).length;
      this.stat(rx, 280, 'MISSION', `${lit} / 3`, '#888', 18);
    }
    const repair = m.saveT > 0 ? `${Math.ceil(m.saveT)}s` : m.repairReady ? 'READY' : 'OFF';
    this.stat(rx, 340, 'REPAIR', repair, m.saveT > 0 || m.repairReady ? '#9cf6c8' : '#666', 16);
    if (m.multiball) this.stat(rx, 400, 'MULTIBALL', String(m.balls.length), '#c18cff', 20);
    else if (m.horizonLit) this.stat(rx, 400, 'BLACK HOLE', 'LIT', '#c18cff', 16);
  }

  // ------------------------------------------------------------------ the 2005 sketch skin

  private buildSketch(t: Table): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(VIEW_W * this.dpr);
    c.height = Math.round(VIEW_H * this.dpr);
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    ctx.scale(this.dpr, this.dpr);
    if (this._skin === 'nebula') {
      drawTrifid(ctx, TABLE_X + 400, 270);
    } else {
      ctx.fillStyle = '#e9e7e1';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.save();
    ctx.translate(TABLE_X, 0);
    if (this._skin === 'sketch') {
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, TABLE_W, VIEW_H);
    }

    const line = (pts: Vec[], color = this.ink, width = 5) => {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    };
    const label = (text: string, x: number, y: number, size = 11, color = this.ink, rot = 0, align: CanvasTextAlign = 'center') => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.font = `italic ${size}px ${S_FONT}`;
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    // Green arrows, drawn as in the sketch: a shaft with an open head.
    const arrow = (x: number, y: number, dir: 1 | -1) => {
      ctx.strokeStyle = S_GREEN;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y - 11 * dir);
      ctx.lineTo(x, y + 9 * dir);
      ctx.moveTo(x - 5, y - 5 * dir);
      ctx.lineTo(x, y - 12 * dir);
      ctx.lineTo(x + 5, y - 5 * dir);
      ctx.stroke();
    };

    // Walls
    for (const o of t.outlines) line(o);
    // The black blocks between the faction lanes
    ctx.fillStyle = this.ink;
    for (const s of t.walls.filter((w) => w.kind === 'post')) ctx.fillRect(s.a.x - 8, s.a.y - 2, 16, s.b.y - s.a.y + 4);
    // Red accent strips from the sketch: inside the mine, beside the hyperspace lane
    line([v(236, 26), v(236, 98)], S_RED, 4);
    line([v(52, 156), v(52, 230)], S_RED, 4);
    // Slingshot triangles: black outline, red kicking edge (drawn live)
    for (const s of t.slings) line([...s.tri, s.tri[0]], this.ink, 4);
    // Trap door
    line([t.gate.a, t.gate.b], S_RED, 3);

    // Labels from the 2005 drawing (kept in French, as it was written)
    label('Mine de cristal', 166, 68, 11);
    label('Rampe Hyper', 66, 112, 10, this.ink, 0);
    label('espace', 66, 124, 10, this.ink, 0);
    arrow(40, 100, 1);
    label('Choix des factions', 328, 150, 10);
    label('Lancent des Missions', 548, 80, 11);
    label('Rampe de décollage', 660, 8, 10);
    label('Trappe', 735, 262, 10, this.ink, 0);
    label('Trou Noir - Affecte la', 562, 228, 10);
    label('gravité', 562, 241, 10);
    label('Station de Réparation', 375, 556, 10);
    label('Trou Noir', 378, 596, 10);
    arrow(773, 520, 1);
    for (let i = 0; i < 3; i++) {
      const tg = t.targets[i];
      const x = (tg.a.x + tg.b.x) / 2;
      label(FACTIONS[i].charAt(0) + FACTIONS[i].slice(1).toLowerCase(), x, 32, 10);
      arrow(x, 50, -1);
    }
    ctx.restore();
    return c;
  }

  private sketchDynamic(m: Machine): void {
    const ctx = this.ctx;
    const t = m.table;
    const blink = Math.floor(this.time * 4) % 2 === 0;

    // Mission rollovers: the red dashes along the top orbit.
    for (const s of t.sensors) {
      if (s.name === 'mission') {
        const on = m.missionLights[[0, 1, 2].indexOf(s.id)] || (!!m.mission && blink);
        ctx.fillStyle = on ? S_RED : this.paper;
        ctx.strokeStyle = S_RED;
        ctx.lineWidth = 2;
        ctx.save();
        ctx.translate(s.c.x, s.c.y + 4);
        ctx.rotate(-0.08);
        ctx.fillRect(-14, -3, 28, 6);
        ctx.strokeRect(-14, -3, 28, 6);
        ctx.restore();
      } else if (s.name === 'lane') {
        ctx.beginPath();
        ctx.arc(s.c.x, s.c.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = m.laneLights[s.id] ? S_RED : this.paper;
        ctx.fill();
        ctx.strokeStyle = S_RED;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        // Hyperspace lane: its red strip lights up with each jump.
        const on = m.mission?.faction === 1 ? blink : m.jumps % 3 > 0;
        ctx.beginPath();
        ctx.arc(s.c.x, s.c.y + 22, 5, 0, Math.PI * 2);
        ctx.fillStyle = on ? S_RED : this.paper;
        ctx.fill();
        ctx.strokeStyle = S_RED;
        ctx.stroke();
      }
    }

    // Faction drop targets: red blocks; outlined when down.
    t.targets.forEach((tg, i) => {
      const up = m.world.targetsUp[i];
      const w = 20, h = 30;
      const x = (tg.a.x + tg.b.x) / 2 - w / 2;
      const y = tg.a.y - h + 4;
      ctx.lineWidth = 2;
      ctx.strokeStyle = S_RED;
      if (up) {
        ctx.fillStyle = S_RED;
        ctx.fillRect(x, y, w, h);
      } else {
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(x, y + h - 6, w, 6);
        ctx.setLineDash([]);
      }
      if (m.faction === i) {
        ctx.strokeStyle = this.ink;
        ctx.strokeRect(x - 3, y - 3, w + 6, h + 6);
      }
      // the physical target line
      ctx.strokeStyle = up ? S_RED : 'rgba(232,16,28,0.2)';
      ctx.lineWidth = up ? 3 : 1;
      ctx.beginPath();
      ctx.moveTo(tg.a.x, tg.a.y);
      ctx.lineTo(tg.b.x, tg.b.y);
      ctx.stroke();
    });

    // Black hole: the red circle. Lit: thicker, pulsing, with gravity rings.
    const h = t.hole;
    const lit = m.horizonLit || m.multiball;
    for (let i = 1; i <= 3; i++) {
      const rr = (h.reach / 3) * i - ((this.time * 18) % (h.reach / 3));
      ctx.beginPath();
      ctx.arc(h.c.x, h.c.y, Math.max(1, rr), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(232,16,28,${0.03 + (1 - rr / h.reach) * (lit ? 0.18 : 0.07)})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(h.c.x, h.c.y, 22, 0, Math.PI * 2);
    ctx.strokeStyle = S_RED;
    ctx.lineWidth = lit ? 5 + Math.sin(this.time * 8) * 1.5 : 3;
    ctx.stroke();
    if (lit) {
      ctx.font = `italic 700 10px ${S_FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = blink ? S_RED : this.ink;
      ctx.fillText(m.multiball ? 'JACKPOT' : 'MULTIBALL', h.c.x, h.c.y - 30);
    }

    // Crystal mine: the red dot, plus a red tick for each crystal mined.
    const sc = t.saucer;
    ctx.beginPath();
    ctx.arc(sc.c.x, sc.c.y, 12, 0, Math.PI * 2);
    ctx.fillStyle = S_RED;
    ctx.fill();
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i < m.crystals ? S_RED : 'rgba(0,0,0,0.12)';
      ctx.fillRect(118 + i * 18, 82, 8, 8);
    }

    // Pop bumpers: the blue "?" sprites.
    for (const b of t.bumpers) {
      const f = m.flash.bumper[b.id] > 0;
      const swarm = m.mission?.faction === 0;
      pill(ctx, b.c.x, b.c.y, b.half + (f ? 2 : 0), b.r + (f ? 2 : 0));
      ctx.fillStyle = f ? '#5d5dff' : S_BLUE;
      ctx.fill();
      if (swarm) {
        ctx.strokeStyle = blink ? S_RED : this.ink;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.font = `16px ${S_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.fillText('?', b.c.x, b.c.y + 1);
    }

    // Slingshot kick edges and the top-right deflector (dashed, as drawn).
    t.slings.forEach((sl, i) => {
      const f = m.flash.sling[i] > 0;
      ctx.beginPath();
      ctx.moveTo(sl.kick[0].x, sl.kick[0].y);
      ctx.lineTo(sl.kick[1].x, sl.kick[1].y);
      ctx.strokeStyle = S_RED;
      ctx.lineWidth = f ? 7 : 4;
      ctx.lineCap = 'butt';
      if (i === 2) ctx.setLineDash([12, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    });

    // Repair station: the red dot between the flippers.
    const st = t.station;
    const active = m.saveT > 0 || m.repairReady;
    ctx.beginPath();
    ctx.arc(st.x, st.y, active ? 10 + Math.sin(this.time * 6) * 1.5 : 8, 0, Math.PI * 2);
    ctx.fillStyle = m.flash.station > 0 ? this.ink : active ? S_RED : this.paper;
    ctx.fill();
    ctx.strokeStyle = S_RED;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Plunger: the red block at the bottom of the lane.
    const { lane } = t;
    const py = lane.plungerY + m.world.plungerPull * 22;
    ctx.fillStyle = S_RED;
    ctx.fillRect(lane.x0 + 4, py, lane.x1 - lane.x0 - 8, 612 - py);

    // Flippers: red wedges.
    for (const f of m.world.flippers) {
      const { pivot, r0, r1 } = f.def;
      const tip = flipperTip(f);
      const a = f.angle;
      const nx = -Math.sin(a), ny = Math.cos(a);
      ctx.beginPath();
      ctx.arc(pivot.x, pivot.y, r0, a + Math.PI / 2, a - Math.PI / 2);
      ctx.lineTo(tip.x - nx * r1 * 0.3, tip.y - ny * r1 * 0.3);
      ctx.lineTo(tip.x + nx * r1 * 0.3, tip.y + ny * r1 * 0.3);
      ctx.closePath();
      ctx.fillStyle = S_RED;
      ctx.fill();
    }
  }
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, half: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x - half, y, r, Math.PI / 2, Math.PI * 1.5);
  ctx.arc(x + half, y, r, -Math.PI / 2, Math.PI / 2);
  ctx.closePath();
}

/** Neon colours are too pale on white; map them to the sketch's inks. */
function ink(color: string): string {
  const map: Record<string, string> = {
    '#ffd75e': S_RED, '#fff': INK, '#ffffff': INK, '#6fd8ff': S_BLUE, '#7fe3ff': S_BLUE, '#9cf6c8': S_GREEN,
    '#c18cff': S_RED, '#a9b3c2': '#555', '#666': '#999', '#888': '#777',
    '#7dff6b': S_GREEN, '#5fb4ff': S_BLUE, '#ffcf4a': '#c77700',
  };
  return map[color] ?? color;
}

function direction(vx: number, vy: number): string {
  if (Math.hypot(vx, vy) < 20) return 'UpRight';
  const a = Math.atan2(vy, vx); // screen space
  const i = Math.round(a / (Math.PI / 4));
  return ['Left', 'UpLeft', 'Up', 'UpRight', 'Right', 'DownRight', 'Down', 'DownLeft', 'Left'][i + 4] ?? 'UpRight';
}

export { TABLE_H };

/**
 * A nebula in the manner of M20, the Trifid: a pink emission core split into three lobes by dark
 * dust lanes, inside a blue reflection cloud, over a dense reddish star field. Drawn in code; the
 * 2005 game used a photograph that was not ours to publish.
 */
function drawTrifid(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  const r = rng(2005);
  ctx.fillStyle = '#07040a';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const blob = (x: number, y: number, rad: number, rgb: string, a: number) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  ctx.globalCompositeOperation = 'lighter';
  // Reddish-brown Milky Way dust across the whole field.
  for (let i = 0; i < 60; i++) blob(r() * VIEW_W, r() * VIEW_H, 80 + r() * 160, '110,40,45', 0.035 + r() * 0.03);
  // Blue reflection nebula, mostly above the core.
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 170;
    blob(cx + Math.cos(a) * d * 1.1, cy - 45 + Math.sin(a) * d * 0.9, 60 + r() * 100, '70,105,215', 0.034 + r() * 0.036);
  }
  // Pink emission core, below centre.
  for (let i = 0; i < 30; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 80;
    blob(cx + 10 + Math.cos(a) * d, cy + 45 + Math.sin(a) * d * 0.9, 35 + r() * 60, '215,45,105', 0.045 + r() * 0.05);
  }
  blob(cx + 6, cy + 34, 16, '255,215,235', 0.35);
  ctx.globalCompositeOperation = 'source-over';
  // Three dark dust lanes meeting near the bright centre.
  // Each lane is a chain of soft dark puffs that thins toward its end.
  ctx.filter = 'blur(4px)';
  for (const [a, l] of [[-2.25, 115], [-0.2, 100], [1.8, 90]] as const) {
    const ox = cx + 8, oy = cy + 36;
    for (let k = 0; k < 26; k++) {
      const t = k / 25;
      const bend = Math.sin(t * Math.PI) * 0.35;
      const x = ox + Math.cos(a + bend) * l * t + (r() - 0.5) * 5;
      const y = oy + Math.sin(a + bend) * l * t + (r() - 0.5) * 5;
      ctx.beginPath();
      ctx.arc(x, y, 7 * (1 - t * 0.7) + r() * 2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(10,3,10,${0.35 * (1 - t * 0.6)})`;
      ctx.fill();
    }
  }
  ctx.filter = 'none';
  // Dense star field, a few bright blue-white stars with diffraction spikes.
  for (let i = 0; i < 2200; i++) {
    const x = r() * VIEW_W, y = r() * VIEW_H, b = r();
    const warm = r() < 0.4;
    ctx.fillStyle = warm ? `rgba(255,${190 + b * 50},${150 + b * 60},${0.2 + b * 0.5})` : `rgba(${200 + b * 55},${215 + b * 40},255,${0.2 + b * 0.55})`;
    ctx.fillRect(x, y, b > 0.96 ? 1.6 : 1, b > 0.96 ? 1.6 : 1);
  }
  for (let i = 0; i < 22; i++) {
    const x = r() * VIEW_W, y = r() * VIEW_H, k = 2.5 + r() * 4;
    blob(x, y, k * 1.4, '200,220,255', 0.45);
    ctx.strokeStyle = 'rgba(210,225,255,0.4)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(x - k * 1.6, y); ctx.lineTo(x + k * 1.6, y);
    ctx.moveTo(x, y - k * 1.6); ctx.lineTo(x, y + k * 1.6);
    ctx.stroke();
  }
}
