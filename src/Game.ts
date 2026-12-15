// App shell: the fixed-step loop, menus, attract-mode demo, sound and high scores.

import { Bot } from './engine/bot';
import { FACTIONS, Machine } from './engine/Machine';
import { Input } from './input/Input';
import { Renderer, TABLE_X, VIEW_H, VIEW_W } from './render/Renderer';
import { Audio } from './services/Audio';
import { loadSave, recordScore, writeSave, type Save } from './services/Storage';

const STEP = 1 / 60;

type Mode = 'title' | 'play' | 'paused' | 'over';

export class Game {
  private save: Save = loadSave();
  private canvas = document.getElementById('table') as HTMLCanvasElement;
  private frame = document.querySelector('.frame') as HTMLElement;
  private screens = document.getElementById('screens') as HTMLElement;
  private renderer = new Renderer(this.canvas);
  private audio = new Audio();
  private input = new Input(document.querySelector('.stage') as HTMLElement, document.querySelector('.touch-plunge') as HTMLElement);
  private machine = new Machine();
  private bot = new Bot();
  private mode: Mode = 'title';
  private acc = 0;
  private last = 0;

  async boot(): Promise<void> {
    this.audio.muted = this.save.muted;
    this.renderer.best = this.save.scores[0]?.score ?? 0;
    this.applySkin();
    const skinBtn = document.getElementById('btn-skin') as HTMLButtonElement;
    skinBtn.addEventListener('click', () => {
      this.toggleSkin();
      skinBtn.blur();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyK' && !e.repeat) this.toggleSkin();
    });
    this.fit();
    window.addEventListener('resize', () => this.fit());
    new ResizeObserver(() => this.fit()).observe(document.querySelector('.stage') as HTMLElement);
    this.input.onAny = () => this.audio.unlock();
    this.input.onPause = () => this.togglePause();
    document.addEventListener('pointerdown', () => this.audio.unlock());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'play') this.togglePause();
    });
    const snd = document.getElementById('btn-sound') as HTMLButtonElement;
    snd.classList.toggle('off', this.save.muted);
    snd.addEventListener('click', () => {
      this.save.muted = !this.save.muted;
      this.audio.muted = this.save.muted;
      snd.classList.toggle('off', this.save.muted);
      writeSave(this.save);
      snd.blur();
    });
    (document.getElementById('btn-pause') as HTMLButtonElement).addEventListener('click', (e) => {
      this.togglePause();
      (e.currentTarget as HTMLButtonElement).blur();
    });
    this.showTitle();
    requestAnimationFrame((t) => this.loop(t));
  }

  private toggleSkin(): void {
    const order = ['nebula', 'sketch', 'neon'] as const;
    this.save.skin = order[(order.indexOf(this.save.skin) + 1) % order.length];
    writeSave(this.save);
    this.applySkin();
  }

  private applySkin(): void {
    this.renderer.skin = this.save.skin;
    document.body.classList.toggle('skin-sketch', this.save.skin !== 'neon');
    document.body.classList.toggle('skin-nebula', this.save.skin === 'nebula');
    // The button names the look it switches to.
    const next = { nebula: 'PAPER', sketch: 'NEON', neon: '2005' } as const;
    (document.getElementById('btn-skin') as HTMLButtonElement).textContent = next[this.save.skin];
  }

  /** Fit the 1060x600 view inside the stage, keeping its aspect ratio. */
  private fit(): void {
    const stage = document.querySelector('.stage') as HTMLElement;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const s = Math.min(w / VIEW_W, h / VIEW_H);
    const cw = Math.floor(VIEW_W * s);
    const ch = Math.floor(VIEW_H * s);
    this.frame.style.width = `${cw}px`;
    this.frame.style.height = `${ch}px`;
    this.renderer.resize(cw, ch);
  }

  private loop(now: number): void {
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : STEP;
    this.last = now;
    this.tick(dt);
    requestAnimationFrame((t) => this.loop(t));
  }

  /** Advance the simulation by real time `dt` in fixed steps, then draw. Exposed for testing. */
  tick(dt: number): void {
    if (this.mode !== 'paused') {
      this.acc += dt;
      while (this.acc >= STEP) {
        this.acc -= STEP;
        this.stepOnce();
      }
    }
    this.renderer.draw(this.machine, this.mode === 'paused' ? 0 : dt, { showHud: this.mode !== 'title' });
    document.body.classList.toggle('in-lane', this.mode === 'play' && this.machine.ballInLane);
  }

  private stepOnce(): void {
    const m = this.machine;
    const input = this.mode === 'title' ? this.bot.input(m, STEP) : this.mode === 'play' ? this.input.read() : { left: false, right: false, plunge: false };
    m.step(input, STEP);
    for (const e of m.events) {
      if (this.mode === 'play') this.audio.play(e);
      this.fx(e);
      if (e.kind === 'gameOver') {
        if (this.mode === 'title') this.machine = new Machine();
        else this.gameOver(e.score);
      }
    }
  }

  private fx(e: Machine['events'][number]): void {
    const t = this.machine.table;
    const r = this.renderer;
    if (e.kind === 'bumper') {
      const b = t.bumpers[e.id];
      r.burst(b.c.x, b.c.y, ['#7dff6b', '#5fb4ff', '#ffcf4a'][e.id], 8);
    } else if (e.kind === 'hole' || e.kind === 'multiball') r.burst(t.hole.c.x, t.hole.c.y, '#c18cff', 24);
    else if (e.kind === 'jackpot') r.burst(t.hole.c.x, t.hole.c.y, '#ffd75e', 40);
    else if (e.kind === 'saucer') r.burst(t.saucer.c.x, t.saucer.c.y, '#9cf6c8', 16);
    else if (e.kind === 'save') r.burst(t.station.x, t.station.y, '#9cf6c8', 20);
    else if (e.kind === 'target') {
      const g = t.targets[e.id];
      r.burst((g.a.x + g.b.x) / 2, g.a.y, ['#7dff6b', '#5fb4ff', '#ffcf4a'][e.id], 12);
    }
  }

  // ------------------------------------------------------------------ screens

  private show(html: string): HTMLElement {
    this.screens.innerHTML = html;
    const first = this.screens.querySelector<HTMLButtonElement>('button.primary');
    first?.focus({ preventScroll: true });
    return this.screens;
  }

  private showTitle(): void {
    this.mode = 'title';
    this.input.enabled = false;
    document.body.classList.add('in-menu');
    this.machine = new Machine();
    const best = this.save.scores[0]?.score;
    const el = this.show(`
      <div class="screen title">
        <h1>STAR <span>BALL</span></h1>
        <div class="remaster">2026 REMAKE</div>
        <p class="credit">A pinball prototype from 2005, finished twenty years later</p>
        <div class="menu">
          <button class="primary" data-act="play">LAUNCH</button>
          <button data-act="help">HOW TO PLAY</button>
          <button data-act="scores">HIGH SCORES</button>
        </div>
        <p class="hint">${best ? `Best: ${best.toLocaleString('en-US')} · ` : ''}Z / M flippers · hold Space to plunge</p>
      </div>`);
    el.querySelector('[data-act=play]')?.addEventListener('click', () => this.start());
    el.querySelector('[data-act=help]')?.addEventListener('click', () => this.showHelp());
    el.querySelector('[data-act=scores]')?.addEventListener('click', () => this.showScores());
  }

  private showHelp(): void {
    const el = this.show(`
      <div class="screen">
        <h2>HOW TO PLAY</h2>
        <ul class="help">
          <li><b>Flippers:</b> Z or Left Shift or ← · M or Right Shift or →. On a phone, hold the left or right half of the table.</li>
          <li><b>Plunger:</b> hold Space, Enter or ↓ and release. Pull harder to send the ball round the orbit.</li>
          <li><b>Factions:</b> knock down a <i class="hive">HIVE</i>, <i class="fleet">FLEET</i> or <i class="prism">PRISM</i> target to choose who flies your next mission. Drop all three to light the black hole.</li>
          <li><b>Missions:</b> light the three rollovers along the top orbit. HIVE makes the bumpers worth 5×, FLEET pays 100,000 per hyperspace jump, PRISM lights the black hole.</li>
          <li><b>Black hole:</b> its gravity bends every shot. When lit, it swallows the ball and starts 3-ball multiball; hit it again for the jackpot.</li>
          <li><b>Crystal mine:</b> shoot up the hyperspace lane on the left. Every third crystal brings the repair station online, which saves one drained ball.</li>
        </ul>
        <div class="menu row"><button class="primary" data-act="back">BACK</button></div>
      </div>`);
    el.querySelector('[data-act=back]')?.addEventListener('click', () => this.showTitle());
  }

  private showScores(): void {
    const rows = this.save.scores.length
      ? this.save.scores.map((s, i) => `<tr><th>${i + 1}</th><td>${s.score.toLocaleString('en-US')}</td><th>${s.date}</th></tr>`).join('')
      : '<tr><td colspan="3">No games yet</td></tr>';
    const el = this.show(`
      <div class="screen">
        <h2>HIGH SCORES</h2>
        <table class="scores">${rows}</table>
        <div class="menu row"><button class="primary" data-act="back">BACK</button></div>
      </div>`);
    el.querySelector('[data-act=back]')?.addEventListener('click', () => this.showTitle());
  }

  private start(): void {
    this.audio.unlock();
    this.machine = new Machine();
    this.mode = 'play';
    this.input.clear();
    this.input.enabled = true;
    this.screens.innerHTML = '';
    document.body.classList.remove('in-menu');
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private togglePause(): void {
    if (this.mode === 'play') {
      this.mode = 'paused';
      this.input.clear();
      const el = this.show(`
        <div class="screen">
          <h2>PAUSED</h2>
          <div class="menu">
            <button class="primary" data-act="resume">RESUME</button>
            <button data-act="quit">QUIT TO TITLE</button>
          </div>
        </div>`);
      el.querySelector('[data-act=resume]')?.addEventListener('click', () => this.togglePause());
      el.querySelector('[data-act=quit]')?.addEventListener('click', () => this.showTitle());
    } else if (this.mode === 'paused') {
      this.mode = 'play';
      this.screens.innerHTML = '';
      this.input.clear();
    }
  }

  private gameOver(score: number): void {
    this.mode = 'over';
    this.input.enabled = false;
    const rank = recordScore(this.save, score);
    writeSave(this.save);
    this.renderer.best = this.save.scores[0]?.score ?? 0;
    const m = this.machine;
    setTimeout(() => {
      if (this.mode !== 'over') return;
      const el = this.show(`
        <div class="screen over">
          <div class="kicker">GAME OVER</div>
          <div class="final">${score.toLocaleString('en-US')}</div>
          <div class="sub">${rank === 0 ? 'NEW HIGH SCORE' : rank > 0 ? `#${rank + 1} ON YOUR TABLE` : `Best ${this.renderer.best.toLocaleString('en-US')}`}</div>
          <p class="hint">Last faction: ${m.faction === null ? 'none' : FACTIONS[m.faction]}</p>
          <div class="menu row">
            <button class="primary" data-act="again">PLAY AGAIN</button>
            <button data-act="title">TITLE</button>
          </div>
        </div>`);
      el.querySelector('[data-act=again]')?.addEventListener('click', () => this.start());
      el.querySelector('[data-act=title]')?.addEventListener('click', () => this.showTitle());
    }, 1200);
  }

  /** Dev/test hooks */
  get state() {
    return { mode: this.mode, machine: this.machine, tableX: TABLE_X };
  }
}
