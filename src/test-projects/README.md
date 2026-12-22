# Test projects

Small projects for tests only. The app never ships or offers them (demos live in `src/demos`).
Tests open a copy; `scripts/lib/test-projects.mjs` makes one for the UI tests and benchmarks.

- **top-down-map**: a 48 x 32 tile map seen from above. It is two map chunks wide, with the path
  and a wall crossing the chunk edge at x = 8. It has its own game palette and built-in 2D art.
  Taking a crate plays a sound, saves and sets a checkpoint, so it also covers Continue,
  Play checks that reopen, and exported saves.
- **capsule-rings**: a small 3D game made of plain shapes: a capsule runs, jumps and collects five
  rings. No title card and no saves. The default sample of the screenshot tool and the benchmarks.
- **lantern-platformer**: a small pixel-art platformer with a layered hero, lit sprites, a title
  card, checkpoints and a portal. `scripts/make-lantern-platformer-art.mjs` and `-rig.mjs` draw its art.
