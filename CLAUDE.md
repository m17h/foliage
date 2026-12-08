# Foliage: what this project is for

Read this before working on Foliage. It is the owner's intent; every change should serve it.

## The goal

Foliage is an AI-first game engine where **the AI does the hard work and the person keeps
creative control**.

- **Claude does the hard parts**: programming, art, animation, sound, the technical work.
- **The person focuses on the creative process and decisions**: what the game is, how it
  looks and feels, what's fun, what to change.
- **Easy enough for anyone**, including people who have never made a game or written code,
  while experienced creators still get deep, precise control.

### The problem it solves

When you vibe-code a game with AI alone, every small change has to be described in words.
While play-testing, the owner notices that a menu button is a little too big, a color is off,
or a building should turn slightly. Explaining that exactly to an agent is slow and
frustrating, and it takes away creative freedom. In Foliage, **you point at the thing and
change it yourself, with great hand tools, in seconds**: pause the game, click it, move,
rotate, resize, recolor, retexture or retune it, then continue playing. Changes are kept.
When words are the better tool, "Ask AI about this" tells Claude exactly what you mean.

Foliage succeeds only if building a game here is **better than plain Claude Code**: higher
quality games, and more control for the person, never less.

## Decisions the owner has made (2026-12-08)

- **Simple first, power never removed.** Everything is simple by default, with full control a
  click away (the Procreate model: easy to pick up, professional depth discovered over time,
  nothing too hidden). Never remove power to make something simpler; put it behind "More".
- **A product for other people.** Foliage will be released publicly, so first-run experience,
  installers, polish, plain-language help and reliability matter as much as features.
- **Code is never needed, always visible.** A person must be able to make a complete game
  without reading or writing code, but can always open and read the code (and developers can
  edit it in their own editor).
- **Every kind of game, done really well.** 2D pixel-art games get great first; 3D is still
  very important to get right. Never make a fix that only suits one genre.
- **Claude Code drives the AI**, through the Agent SDK using the user's own installed and
  signed-in Claude Code. Foliage never handles credentials or bundles Claude.
- **Windows and macOS.**

## Principles for every change

1. **Hand control and AI access for everything.** Every feature gets a simple manual UI *and*
   an agent tool path, so each person chooses what they touch and Claude can do it all too.
2. **Whatever Claude makes stays editable by hand.** Prefer data the editor can show and edit
   (scenes, behaviors with parameter cards, UI documents, Tuning controls, materials) over
   opaque code. These are defaults, not bans: Claude stays free to write custom code when the
   built-in route doesn't fit.
3. **Quality over speed.** Game quality and UI quality are the top measures. Speed and token
   counts are secondary and never traded for quality.
4. **The UI must look great and be easy.** Follow `src/renderer/src/components/ui/README.md`
   (kit components, sentence case, plain words: "object", never "entity"). Look at screenshots
   of UI work (`scripts/shot.mjs`) and judge them critically before calling it done.
5. **Never lose the person's work.** Hand edits must survive Claude's edits, undo, reloads and
   crashes. Existing projects must keep opening and working; when the format changes, migrate.
6. **Fixes must generalize.** No tuning to one demo or test project; verify on several kinds of
   game (2D and 3D, demos and fresh projects, imported art).
7. **Focus.** New feature areas wait until the current focus in `BUILD-PLAN.md` is done. Each
   proposed feature should make a person's creative control or Claude's results better.

## Working on this repo

- **Plan:** `BUILD-PLAN.md` is the single source of truth. Check items off with the date when
  done and add a Log line. Designs live in `docs/design/`, reviews in `docs/reviews/`.
- **Architecture:** `README.md` is the detailed reference (TypeScript, Electron, three.js,
  Rapier; `src/shared`, `src/main`, `src/renderer`, `src/runtime`, `src/templates`, `src/demos`).
- **Verify before finishing:** `npm run typecheck`, `npm run lint -- --quiet`,
  `npx vitest run --maxWorkers=4`, `npm run build`; UI scenarios with `npm run test:ui`.
- **Machine safety:** keep vitest at 4 workers or fewer. Never leave Electron, dev servers,
  vitest or headless browsers running. The machine once ran out of RAM from a runaway process.
- **Installer:** `npm run dist` builds `release/<version>/Foliage-Setup-<version>.exe`.
- **Keep the folder small:** the tools clean up after themselves (one shared build in `.shots`,
  run scratch removed, old outputs pruned); run `npm run clean` at the end of a work session;
  never commit build outputs.
