# Game project (2D)

A small browser game in TypeScript, built with Vite, drawn on a 2D canvas.

- **Rendering:** the Canvas 2D API on `<canvas id="game">` (no engine). `three` and Rapier 3D are installed too if you want them.
- **Entry:** `src/main.ts` (a square you move with WASD/arrows; replace or extend it).
- **Input:** `src/input.ts` (`input.axis()`, `input.jump()`, `input.isDown(code)`, `input.wasPressed(code)`; call `input.endFrame()` once per frame).

## Commands

- `npm run dev`: dev server with hot reload.
- `npm run typecheck`: type-check only.
- `npm run build`: type-check, then build to `dist/`. Run it before you finish; it must pass.

## Conventions

- Keep the game playable in the browser with no errors in the console.
- Keep gameplay numbers and colors (speeds, sizes, counts, colors, positions) as named constants or data near the top of the file that uses them, so they are easy to tune by hand.
- Automated play tests read `window.__game.player` (`{ x, y }`, pixels): keep it updated every frame for the character the player controls.
- Images: draw them in code, or add files under `public/` and load them by URL.
- Add npm packages if you need them (`npm install <name>`).
