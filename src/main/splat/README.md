# Making splats (main process)

Three routes to a Gaussian splat; the first needs nothing outside Foliage.

| Route | Where | What runs |
| --- | --- | --- |
| From the project's own content | `src/shared/splat/from-mesh.ts`, `src/renderer/src/splats/make` | The viewport photographs the content; a worker fuses the pictures; Good/Best: Brush trains from that (`refine` job) |
| From photos or a video | `jobs.ts`, `train.ts`, `trainers/` | COLMAP (cameras, only when the photos have none), then Brush |
| From a prompt | `worlds/marble.ts` | World Labs Marble with the user's own key |

| File | What it does |
| --- | --- |
| `trainers/types.ts`, `trainers/brush.ts` | A trainer's command line, progress lines and exports (another trainer is a new adapter) |
| `trainers/colmap.ts` | COLMAP's one-command reconstruction and its progress lines |
| `trainers/colmap-cameras.ts` | Where each photo was taken (`images.bin`), saved as `<name>.cameras.json` (`src/shared/splat/cameras.ts`): the first view and `view_splat` of a captured place are from there |
| `programs.ts` | Finding Brush and COLMAP on the computer (Blender's pattern), the user's own pick, per-user settings |
| `managed.ts` | Foliage's own copies: pinned release URL + SHA-256, verified before unpacking, in `<userData>/tools/<id>/<version>/` |
| `train.ts` | Running them: progress, preview pictures from exports, cancel (whole process tree) |
| `jobs.ts` | One job at a time per kind; saving the result as `assets/splats/<name>.spz` and placing it |
| `worlds/marble.ts` | The documented Marble API (request building, uploads, polling, errors); `WorldGenerator` for other services |
| `consent.ts` | A world from a prompt asks before spending credits (also in Full auto unless turned off) |
| `fake/` | In-process stand-ins for Brush, COLMAP and Marble (tests, `FOLIAGE_SPLAT_FAKE=1`, `FOLIAGE_WORLDLABS_FAKE=1`) |
| `index.ts` | Electron wiring: Connections, IPC, the engine RPC methods `splat.job.*` |

## Facts checked for real (2026-11-15, Windows 11, RTX 4070 Ti SUPER)

- Brush 0.3.0 (`brush_app.exe`, Apache-2.0): reads COLMAP or Nerfstudio data,
  does not find cameras; `--version` prints `brush-cli 0.3.0`; steps are
  `--total-steps`; nothing is printed unless `RUST_LOG=info`, then
  "Refine iter N, M splats". Two traps handled in `src/shared/splat/dataset.ts`:
  images under 16,387 bytes fail ("early eof"), and without a starting PLY it
  seeds random splats only near the cameras. A Nerfstudio dataset's export is
  in that dataset's frame (our Y-up); a COLMAP dataset's is y-down.
- COLMAP 4.2.1 (no-CUDA Windows build): `automatic_reconstructor` with the
  arguments in `trainers/colmap.ts`; SIFT runs on the CPU; progress lines as
  parsed there ("Registering image #9 (num_reg_frames=20)").
- World Labs Marble: built from docs.worldlabs.ai/api only, tested with the
  fake. A first real run must confirm what `marble.ts` assumes (see its header).

## Quality rules

- From the project's own content, a trained result is pruned to the true
  surfaces (`pruneToSurface` in `src/shared/splat/from-mesh.ts`: off-surface
  floaters, needles, faint splats go; sizes clamped) and kept only when it
  measures closer to the source than the direct result on views it was not
  made from (8 orbit views, or every 8th of the caller's own cameras).
- Photos: Brush holds back every 16th photo and renders it as it trains;
  those pictures are the job's previews (the truest preview there is).
- Photos is experimental (Find and the AI only): right near where the photos
  were taken, smeared elsewhere. The result is pruned against the cameras
  (`pruneCaptured`), the job reports a poor capture, and "Make it a level"
  then straightens from the photos' up, sizes from their height and starts
  the player under a photo, skipping the general clean-up. That clean-up
  deletes the faint splats a trained capture is mostly made of.

## Development seams

`FOLIAGE_SPLAT_BRUSH=<exe>` / `FOLIAGE_SPLAT_COLMAP=<exe>` use those programs
(automation's throwaway user data then needs no download);
`FOLIAGE_SPLAT_FAKE=1` and `FOLIAGE_WORLDLABS_FAKE=1` use the fakes. None of
them exist in a packaged app.

## Checks

```sh
npx vitest run src/main/splat src/shared/splat
```
