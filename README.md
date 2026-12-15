# Star Ball

[![CI](https://github.com/Arkasha83/star-ball/actions/workflows/ci.yml/badge.svg)](https://github.com/Arkasha83/star-ball/actions/workflows/ci.yml)

**[▶ Play it in your browser](https://chris-ferrario.com/games/star-ball)**

![Star Ball in play: the 2005 sketch table over the nebula, during a three-ball multiball jackpot](docs/screenshot.jpg)


A 2026 web remake of **Star Ball**, a Java pinball prototype from 2005. The original got as far as
balls bouncing under gravity with ball-to-ball collisions; its design sketch ("Premier Jet") planned a
full space table. This remake builds that table.

**From 2005:** the table layout and labels of the design sketch, the ball sprites (`public/original/ball/`),
and the ball-to-ball collision formula (restitution 0.9, equal masses) from `Pinball.CollisionResult`.

**New:** flippers, plunger, a fixed-step physics engine (capsule walls, 600 Hz substeps), scoring and rules,
sound, high scores, and a second "neon" skin. The sketch's StarCraft factions are replaced by original ones
(HIVE, FLEET, PRISM), and the original's nebula photo by a nebula drawn in code.

## Play

- Flippers: Z / Left Shift / ← and M / Right Shift / →. Touch: hold either half of the table.
- Plunger: hold Space, Enter or ↓ and release. Touch: the PULL button.
- P or Esc pauses, K cycles the artwork: the 2005 sketch over the nebula, the sketch on white, and neon.

Rules: knock down a faction target to choose it; light the three orbit rollovers to start its mission;
drop all three targets to light the black hole, which bends every shot and starts 3-ball multiball;
shoot the hyperspace lane for jumps and the crystal mine; every third crystal arms the repair station.

## Develop

```
npm install
npm run dev      # http://localhost:5175
npm test         # engine tests
npm run sim      # headless bot games: escapes, stuck balls, event counts
npm run build    # static build in dist/ (relative paths, works from a subfolder)
```
