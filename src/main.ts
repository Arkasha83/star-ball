import './style.css';
import { Game } from './Game';

const game = new Game();
void game.boot();
// Dev builds expose the game for automated play-testing; stripped from production.
if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
