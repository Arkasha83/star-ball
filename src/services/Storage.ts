// Settings and high scores in localStorage (kept in memory when storage is unavailable).

export interface Save {
  muted: boolean;
  /** Table artwork: the 2005 sketch over the nebula, the sketch on white, or neon. */
  skin: 'nebula' | 'sketch' | 'neon';
  /** Top five scores, highest first. */
  scores: { score: number; date: string }[];
  games: number;
}

const KEY = 'star-ball:save';

const fresh = (): Save => ({ muted: false, skin: 'nebula', scores: [], games: 0 });

export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return { ...fresh(), ...(JSON.parse(raw) as Partial<Save>) };
  } catch {
    return fresh();
  }
}

export function writeSave(s: Save): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

/** Records a finished game; returns its rank (0-based) in the top five, or -1. */
export function recordScore(s: Save, score: number): number {
  s.games++;
  const entry = { score, date: new Date().toISOString().slice(0, 10) };
  s.scores.push(entry);
  s.scores.sort((a, b) => b.score - a.score);
  s.scores = s.scores.slice(0, 5);
  return s.scores.indexOf(entry);
}
