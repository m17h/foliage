# Finding things (`src/renderer/src/learn`)

How a person learns what Foliage can do and gets to it. One list of how-to
entries feeds four places:

- **Make** (title bar, beside World, Plan and Controls): every entry with a
  `group`, as a card with its picture, one sentence, where it lives, "Make it"
  and "Ask the AI". The open game's kind (2D or 3D) comes first.
- **Find** (Mod+K): answers questions ("dead cells", "make it rain", "why is it
  dark") among the commands; an answer says where the thing lives and offers
  Make it, Show me where (or Show me) and Ask the AI (`find.ts`, `search.ts`).
- **"?" help** in a section header or a screen header (`Help.tsx`):
  `<Section help={<HelpButton topic="place.look" />}>`.
- **The AI panel**: suggestions before anything is asked (`suggest.ts`) and,
  after a turn, where what it made lives (`changes.ts`, `AgentWhere.tsx`).

"Ask the AI" only fills the chat box (`shell/agent-handoff.ts`); nothing is sent.

## Adding entries (Tilemaps, 2D kit, Gameplay kit, anyone)

Add a file `entries/<area>.ts` and one import line in `entries/index.ts`:

```ts
import { registerHowTos, type HowTo } from '../howto'

export const TILEMAP_HOWTOS: HowTo[] = [
  {
    id: 'world.tilemap',                 // "<area>.<thing>", stable
    group: 'world',                      // Make group: character | world | things | look | play | plan; leave out for a help-only topic
    modes: ['2d'],                       // kinds of game; first = listed first; leave out for both
    title: 'Tile map',                   // what a person calls it, sentence case
    sentence: 'Paint the ground, walls and water from a tileset; edges join up by themselves.',   // one sentence
    where: 'Add › Tile map, then the brushes at the top left of the view',                         // the labels they will see, joined by " › "
    asks: ['tile map', 'paint tiles', 'make a map', 'tileset', 'autotile', 'zelda map', 'rpg map', 'make the map bigger'],
    keywords: 'tilemap tileset grid autotile',                                                     // single extra words
    make: { add: 'tilemap' },            // or { command }, { flow }, { screen }, { open: name, arg }
    ask: 'Make a top-down tile map for this scene: grass, a dirt path, a pond and a few trees, with walls the player cannot walk through.',
    preview: { kind: 'drawn', id: 'tilemap' },   // see "Pictures" below
    since: '2026-11-14',                 // marked New for people who visited Make before this date
    tour: [{ target: '[aria-label="Tile brush"]', say: 'Pick a tile and paint.' }],   // optional "Show me"
  },
]

registerHowTos(TILEMAP_HOWTOS)
```

Rules for good entries:

- `asks` are what a newcomer types or says, not the label: game names
  ("dead cells", "zelda"), outcomes ("make the map bigger"), problems ("falls
  through the floor"). Add the question you would ask a friend. The search
  folds plurals, -ing, small words and synonyms (`search.ts` SYNONYMS), forgives
  one-letter typos, and a question typed exactly as one of `asks` wins.
- `ask` is a request a person would be glad to send unchanged: specific, about
  this project, one or two sentences.
- `where` uses the interface's words (the UI kit's README lists them).
- Add a line to `search.test.ts` PHRASINGS for each new entry's most likely
  question; the test keeps the right answer first.
- Opening something that is not a command, an Add item or a screen: register
  an opener in your own code, `registerOpener('tilemap-brush', (arg) => …)`
  from `learn/run.ts`, and use `make: { open: 'tilemap-brush' }`.

### Pictures

`preview` is drawn by the engine's own code, never a file:

| kind | what it shows |
| --- | --- |
| `{ kind: 'sprite', sheet: 'builtin:sprout', animation: 'walk@down' }` | a built-in sprite sheet playing (`builtinSpriteSheet`) |
| `{ kind: 'effect', ref: 'builtin:campfire', pixel?: true }` | an effect playing (the Effect picker's strip) |
| `{ kind: 'material', ref: 'builtin:mossy-stone' }` | a material or decal swatch |
| `{ kind: 'terrain', start: 'hills' }` | a terrain starting point's map |
| `{ kind: 'mood', id: 'golden-hour' }` | a mood's sky and land |
| `{ kind: 'demo', id: 'lantern-hollow' }` | a demo's card picture |
| `{ kind: 'drawn', id }` | a little scene drawn in `Preview.tsx` (`DRAWN`), or an icon tile (`ICONS`) |

To add a drawn picture, add a function to `DRAWN` in `Preview.tsx`
(`(ctx, t) => void` on a 240 × 135 canvas, `t` in seconds; it runs at about
15 frames a second only while on screen and holds still for reduced motion).
A built-in sprite sheet of your own (`builtin:<name>` from
`builtinSpriteSheet`) works with `kind: 'sprite'` as it is.

## Guided flows

A flow joins three or more places for something with several steps
(`flows/`). `flows/pixel-flow.ts` is the pattern: the steps, what each needs
and the reducer are pure and tested; `PixelFlow.tsx` shows them in a dialog,
each step with a way to its full screen. Start one with
`startFlow(id, context)` from wherever people look for it.
