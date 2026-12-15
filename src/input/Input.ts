// Keyboard, gamepad and touch input.
//   Flippers: Z / Left Shift / Left arrow, and M / Right Shift / Right arrow.
//   Plunger: hold Space, Enter or Down arrow, release to launch.
//   Touch: hold the left or right half of the table for that flipper; the PULL button plunges.

import type { Input as MachineInput } from '../engine/Machine';

const LEFT = ['KeyZ', 'ShiftLeft', 'ArrowLeft', 'KeyA'];
const RIGHT = ['KeyM', 'Slash', 'ShiftRight', 'ArrowRight', 'KeyL'];
const PLUNGE = ['Space', 'Enter', 'NumpadEnter', 'ArrowDown', 'KeyS'];
const GAME_KEYS = new Set([...LEFT, ...RIGHT, ...PLUNGE, 'ArrowUp']);

export class Input {
  private down = new Set<string>();
  private touches = new Map<number, 'left' | 'right' | 'plunge'>();
  onPause: () => void = () => {};
  /** Any key or tap: used to start the game and unlock audio. */
  onAny: () => void = () => {};
  enabled = false;

  constructor(stage: HTMLElement, private plungeBtn: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code) && this.enabled) e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'Escape' || e.code === 'KeyP') this.onPause();
      this.onAny();
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => {
      this.down.clear();
      this.touches.clear();
    });

    const opts = { passive: false } as const;
    const start = (e: TouchEvent) => {
      document.body.classList.add('touch');
      if (!this.enabled) return;
      const rect = stage.getBoundingClientRect();
      for (const t of Array.from(e.changedTouches)) {
        const target = t.target as HTMLElement;
        if (target.closest('button:not(.touch-plunge)')) continue;
        if (target.closest('.touch-plunge')) this.touches.set(t.identifier, 'plunge');
        else this.touches.set(t.identifier, t.clientX < rect.left + rect.width / 2 ? 'left' : 'right');
      }
      this.plungeBtn.classList.toggle('down', [...this.touches.values()].includes('plunge'));
      e.preventDefault();
    };
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) this.touches.delete(t.identifier);
      this.plungeBtn.classList.toggle('down', [...this.touches.values()].includes('plunge'));
    };
    stage.addEventListener('touchstart', start, opts);
    stage.addEventListener('touchend', end);
    stage.addEventListener('touchcancel', end);
  }

  read(): MachineInput {
    const any = (codes: string[]) => codes.some((c) => this.down.has(c));
    const touch = [...this.touches.values()];
    const pad = navigator.getGamepads?.().find((g) => g && g.connected) ?? null;
    const btn = (i: number) => !!pad?.buttons[i]?.pressed;
    return {
      left: any(LEFT) || touch.includes('left') || btn(4) || btn(6) || btn(14),
      right: any(RIGHT) || touch.includes('right') || btn(5) || btn(7) || btn(15),
      plunge: any(PLUNGE) || touch.includes('plunge') || btn(0) || btn(13),
    };
  }

  clear(): void {
    this.down.clear();
    this.touches.clear();
  }
}
