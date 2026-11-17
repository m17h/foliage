# Game project (3D)

A small browser game in TypeScript, built with Vite.

- **Rendering:** three.js (`three`). **Physics:** Rapier (`@dimforge/rapier3d-compat`; call `await RAPIER.init()` once before use).
- **Entry:** `src/main.ts` (a ground and a player capsule you move with WASD/arrows and Space to jump; replace or extend it).
- **Input:** `src/input.ts` (`input.axis()`, `input.jump()`, `input.isDown(code)`, `input.wasPressed(code)`; call `input.endFrame()` once per frame).

## Commands

- `npm run dev`: dev server with hot reload.
- `npm run typecheck`: type-check only.
- `npm run build`: type-check, then build to `dist/`. Run it before you finish; it must pass.

## Conventions

- Keep the game playable in the browser with no errors in the console.
- Keep gameplay numbers and colors (speeds, sizes, counts, colors, positions) as named constants or data near the top of the file that uses them, so they are easy to tune by hand.
- Automated play tests read `window.__game.player` (`{ x, y, z }`, world units): keep it updated every frame for the character the player controls.
- Add npm packages if you need them (`npm install <name>`).
