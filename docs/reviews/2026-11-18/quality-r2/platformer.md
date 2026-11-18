# Platformer blind review: games A–E

Prompt: a small 2D platformer with a hero who runs and jumps, platforms at different heights, coins with a
counter, and one enemy that walks back and forth.

I judged only what I could see and do: screenshots, the harness's position log and the console. I did not
look at source, scene files or `KEY.json`. All scripts and run outputs are under `reviews/platformer/`
(`scripts/*.json`, `runs/<game>-<script>/`). Shot names below refer to `runs/<run>/shots/`.

## What I ran (every game)

| Script | Purpose |
|---|---|
| default | The harness's standard platformer script |
| `jumpfeel.json` | Tap vs hold Space, ↑ and W, short and long runs, release-slide, run + held jump |
| `arc.json` | The same moves sampled every ~0.2 s, to measure the jump arc, top speed and stopping |
| `explore.json` | 28 s of running right with jumps, to find the level end, then Space / Enter / R |
| `combat.json` | Hop in place in the enemy's path (stomp), walk into the enemy 4×, then R / Enter / Space |
| `door.json` (B, C, E) | Run to the far wall, step back in small steps and press E / ↑ / ↓ at each spot |
| `gameover.json`, `gameover2.json` | Stand in the enemy's path for a long time, or walk back to it after every respawn |
| `A-win1..3.json`, `D-win1..2.json` | Scripted coin routes in the two single-screen games, to try to reach a win |

No game logged a console error. B, C and E each log one 404 for `/project/sliders.json`. They handle it,
and nothing visible breaks.

## Scores

| | A | B | C | D | E |
|---|---|---|---|---|---|
| Visual quality & polish | 4 | 9 | 9 | 3 | 8 |
| Visual bugs (10 = none) | 7 | 8 | 8 | 6 | 7 |
| Game feel | 6 | 8 | 8 | 5 | 7 |
| Completeness vs prompt | 8 | 10 | 10 | 6 | 10 |
| Gameplay bugs (10 = none) | 8 | 9 | 9 | 7 | 7 |
| Fun | 4 | 8 | 7 | 3 | 7 |
| **Overall /10** | **5.5** | **8.5** | **8** | **4** | **7.5** |

**Ranking:** 1. B, 2. C, 3. E, 4. A, 5. D.

B, C and E are clearly the same kind of game: the same pixel-art look, hero, HUD, physics and end screens,
on different level layouts. Their order comes from small layout and bug differences, not from a gap in
quality. A and D are much simpler single-screen games, a full tier below.

---

## Game A: single-screen, flat shapes, hearts and game over

**What it is.** One fixed screen, letterboxed (black bars above and below; the play area is about
1280×526). It has a small red-capped hero, 6 floating grass-topped platforms, 8 spinning coins
("0 / 8" counter), a purple blob enemy on the ground, and 3 hearts. A controls hint is shown at the top
(`A-default/004`).

- **Visual quality (4).** Clean but plain: flat rectangles, flat circle hills (one layer in loud pink),
  tiny sprites. The letterbox wastes about a quarter of the window. It reads well but looks like a
  prototype.
- **Visual bugs (7).** At the right edge the hero is drawn half off-screen (`A-explore/020`, x clamps at
  1301). The ground coin at x≈545 is drawn behind the enemy when it walks past (`A-jumpfeel/012`). I saw
  no floating or sunk objects.
- **Feel (6).** Responsive: top speed about 400 px/s right away, and it stops within ~20 px on release
  (`A-arc` run/release). Tap vs hold works: a tap rises ~100 px and a hold ~250 px (`A-arc` tap/hold).
  Platforms are one-way, so you can jump up through them. The jump is very floaty and high (a held jump
  covers half the screen), and the hero keeps full horizontal speed in the air after you let go: after
  the keys were released it drifted another 168 px (`A-jumpfeel` settle). That makes landing on narrow
  platforms hard. My scripted routes overshot P4 twice (`A-win1`, `A-win2`). ↑ and W also jump.
- **Completeness (8).** Everything in the prompt is there, plus lives and a lose state. Stomping works:
  the enemy disappears for the rest of the round (`A-explore` 008→011, the enemy position freezes). A hit
  costs a heart and sends you back to the spawn point. Losing all 3 shows "Game over · Press R or Enter
  to play again" (`A-default/019`). R resets coins and lives (`A-combat` 047→048). Win: unconfirmed (see
  "Note on A's win" below).
- **Gameplay bugs (8).** No errors and no stuck spots. Every coin I tried was reachable. Hits have almost
  no invulnerability window and the respawn is instant, so the enemy can take 2 lives within seconds
  (`A-combat` 012, 023, 029).
- **Fun (4).** The whole thing is one screen with 8 coins. Getting them takes about a minute, and the
  floaty air control is more frustrating than fun. Once the enemy is stomped there is no threat left.

## Game B: scrolling pixel-art level with a goal door. The most complete and polished

**What it is.** A side-scrolling level about 60 m wide. It has parallax mountains, pine forest and
clouds, grassy slopes and terraces, wooden plank platforms, decorative chests, a red beetle enemy,
26 coins, 3 hearts plus a "× 3" lives counter, and a stone doorway at the end (`B-default/005`,
`B-explore/026`).

- **Visual quality (9).** Good-looking, coherent pixel art with a lot of layers. The hero has run, jump,
  hurt and death animations: in `B-gameover2/033` he lies on the ground. Coins spin. Death dims the
  screen and shows a "× 2" life card (`B-combat/049`). The end panels are well designed.
- **Visual bugs (8).** Wherever a coin was picked up, a small white sparkle stays on screen for the rest
  of the run (`B-door/043`: four leftover sparkles still there ~15 s later). It looks like the pickup
  effect never clears. The hero's sword overlaps the end wall slightly. Otherwise the grounding is clean:
  the hero sits correctly on slopes and planks (`B-jumpfeel/013`).
- **Feel (8).** Speed is about 6.5 m/s with almost no slide on release (`B-arc` release 0.14 m). A tap
  hops ~1.7 m and a hold rises ~3 m, enough to land on a plank (`B-arc`). The camera follows smoothly,
  and slopes walk naturally. ↑ does not jump; only Space does. That's acceptable, but the game shows no
  controls hint.
- **Completeness (10).** It has everything in the prompt plus hearts, lives, game over and a win.
  Reaching the door shows "Level complete! · Coins 8 / 26 · Time 0:21 · Play again (Space or Enter)"
  (`B-door/049`). Losing all lives shows "Game over · Out of lives · Try again" (`B-gameover2/035`). Both
  restart cleanly (`B-door/077`, back at the start with 0 / 26).
- **Gameplay bugs (9).** No errors and no stuck spots in 6 runs. The enemy really patrols (ledge and
  slopes) and drains hearts on contact; 3 hearts × 3 lives is forgiving but fair. The door triggers only
  when you are on the ground at it: jumping past it in `B-explore` did nothing, which is fine.
- **Fun (8).** It has a real goal (reach the door), a reason to explore (26 coins, time on the results
  panel), and a working lose → retry loop. It's short, but you'd replay it for a better coin count or
  time.

## Game C: same family as B, different layout, red door

**What it is.** It looks, sounds and plays like B. The level is about 60 m wide with steps and dips, a
green slime enemy, 21 coins and a crimson-brick end door (`C-default/005`, `C-explore/049`).

- **Visual quality (9).** It matches B. The magenta/red door clashes a little with the forest palette,
  but it reads well as a goal.
- **Visual bugs (8).** The same lingering pickup sparkles as B (`C-explore/019`, `C-default/019`).
  Nothing else stood out.
- **Feel (8).** It has the same physics and camera as B (`C-arc`). Some terrain steps are sheer ledges
  that you have to jump, so walking left against one just stops you (`C-combat/026`). That's correct
  collision, but walking back through the level feels a bit stop-start.
- **Completeness (10).** The end door gives "Level complete! · Coins 5 / 21 · Time 0:19 · Play again"
  (`C-door/042`). Hearts, lives, the death animation and respawn all work (`C-combat/036`, then lives
  × 2). In my long stand-in-place test, C's enemy only killed me once before I respawned out of its
  reach (`C-gameover`), so I didn't see C's game-over panel myself. It uses the same lives HUD and death
  flow as B.
- **Gameplay bugs (9).** No errors and no stuck spots.
- **Fun (7).** It has the same loop as B. The layout is a little flatter, with fewer coins and fewer
  elevated routes.

## Game E: same family, with a pond pit that catches you

**What it is.** The same style and systems as B and C. The level is about 66 m wide with a sunken pond,
a green slime, 22 coins (plus a small red collectible), and a stone end door (`E-default/005`,
`E-explore/049`).

- **Visual quality (8).** As polished as B and C, and the pond adds variety. The red silhouette hurt
  flash reads well (`E-default/018`).
- **Visual bugs (7).** When the hero is in the pond he is drawn *in front of* the water instead of in it
  (`E-combat/030`, `E-gameover/020`), so the water looks like a blue wall behind him. World coins
  near the top of the level pass under the lives icon and hearts (`E-combat/030`, `E-explore/049`). The
  pickup sparkles linger here too.
- **Feel (7).** It has the same physics as B and C (`E-arc`). The pond is a pit about 2 m deep with
  sheer sides. A tap jump (1.85 m) standing still doesn't clear it (`E-combat` 053). You need a held jump
  or a running jump.
- **Completeness (10).** The door gives "Level complete! · Coins 4 / 22 · Time 0:21" (`E-door/049`), and
  hearts, lives and death all work (`E-default/018-019`). I didn't reach E's game over: in my long test
  the hero walked into the pond and spent 60 s at the bottom out of the enemy's reach
  (`E-gameover`, y stays at −6.98).
- **Gameplay bugs (7).** The pond sits on the main path from the start and, as above, traps a player
  who doesn't know to hold jump. It is escapable, not a hard bug, but it's the only real snag I found in
  the B/C/E family. No errors.
- **Fun (7).** It has the same loop as B. The pond is a small extra obstacle, though it feels more like
  a nuisance than a challenge.

## Game D: single-screen, no lives, no lose state

**What it is.** One fixed screen with bright pink letterbox bars. It has a small blue hero, 6 stepped
platforms, 10 coins ("0 / 10"), a red blob enemy, and a hint line: "Move: A/D or ←/→ · Jump: Space/W/↑
· Restart: R" (`D-default/005`).

- **Visual quality (3).** The art is flat and minimal like A's. The hot-pink bars around a dark-blue sky
  are garish, and the sprites are tiny. The look is the weakest of the five.
- **Visual bugs (6).** The hero is drawn half off-screen at the right edge (`D-explore/024`). After a hit
  the hero blinks invisible (`D-default/008-009` show no hero at all), and since there's no other hit
  feedback this reads like he vanished. There is no HUD for health or lives.
- **Feel (5).** It's responsive: about 345 px/s, a quick stop, and tap (~86 px) vs hold (~124 px) jumps
  (`D-arc`). The jump is short and the layout is a staircase of small hops, so the platforming works
  (`D-win2`: all six platforms climbed in sequence). But it feels stiff, with no momentum or weight.
- **Completeness (6).** Hero, platforms, coins with a counter and a patrolling enemy are all there, and
  stomping works (`D-default` 010→011, the enemy is gone). There are no lives and no lose state:
  touching the enemy just teleports you to the start, as often as it happens (`D-combat`, 6 teleports).
  Coins are kept. R restarts (`D-explore/055`). My scripted route got 7 / 10 coins (`D-win2/052`)
  before the enemy guarding the last two ground coins reset me, so I couldn't confirm whether 10 / 10
  shows a win.
- **Gameplay bugs (7).** No errors or stuck spots. The instant teleport with no feedback or penalty is
  a design gap rather than a crash, but in play it feels broken.
- **Fun (3).** With no stakes and one small screen, there's little reason to keep playing once the coins
  are taken.

---

## Note on A's win

I could not confirm a win in A. My scripted coin routes reached 3 / 8 (`A-win1`) and 6 / 8 (`A-win2`), then missed the P4→P5→P6 landings because of the air momentum described above. A third attempt never got the shared game window, so I stopped it. The game's state shows 'playing' and 'lost', and nothing I did produced a win screen, so I scored A's completeness and fun without assuming one exists. D's win is unconfirmed for the same reason (7 / 10 in `D-win2`).

## Problems at a glance

- **A:** single static screen; the letterbox wastes about a quarter of the window; the hero half off the
  right edge; floaty jump with full air momentum makes landings imprecise; almost no hit invulnerability.
- **B:** leftover pickup sparkles stay wherever coins were taken; no on-screen controls hint; ↑ doesn't
  jump.
- **C:** the same sparkles; sheer steps make backtracking stop-start; I didn't see its game-over panel
  myself.
- **E:** the pond pit traps you unless you hold jump; the hero is drawn in front of the water; world
  coins and gems pass under the HUD; the same sparkles.
- **D:** no lives or lose state (the enemy just teleports you home); garish pink letterbox; the hero
  blinks invisible after a hit with no other feedback; half off-screen at the right edge; win
  unconfirmed.
