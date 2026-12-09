/**
 * The `wind` reference topic (engine_reference("wind")): sprites and plant tiles that sway with
 * the scene's wind and bend when things pass through (shared/sway.ts, runtime/sway.ts).
 */
export const WIND_GUIDE = `## Wind and touch (sway)

A sprite field for any 2D or 3D scene, with or without layers. Plants and
hanging things move with the scene's wind (\`environment.weather\` \`wind\` 0-1
and \`windDirection\`; game code \`game.effects.wind\`) and bend when characters
or anything else moving passes through them, springing back with a little
overshoot: bushes, flowers, grass, trees, banners, flags, vines, lanterns on
chains. Gusts run across the scene so neighbours move one after another, each
object has its own flutter, and with no wind a small breeze remains. Pixel art
moves in whole art pixels per row band (rows by the anchor stay, never
smeared); smooth art bends smoothly; outlines, shadows, glows, stacked images
and dissolve move with it.

\`sway\`: { \`amount\` 0-2 (0.5 a plant; 0.2-0.3 a big tree; 1 tall grass),
\`anchor\` \`bottom\` (its base stays: plants) | \`top\` (hangs and swings:
banners, vines, lanterns) | \`whole\` (bobs: floats, hovering signs), \`touch\`
0-1 (how much passers-by push it, 0.6), \`stiffness\` 0-1 (0 soft and slow, 1
quick), \`speed\` (its flutter, 1), \`rustle\` (optional effect played where
something pushes through, e.g. \`"builtin:falling-leaves"\`) }; \`{}\` gives the
defaults. Use it on plants and hanging cloth or chains, not on characters,
props or buildings. \`update_entity\` with \`{ "sprite": { "sway": { "amount": 1 } } }\`
changes only that setting; \`"sway": null\` removes it.

Tile maps: the map file's \`sway\` { \`amount\` (1), \`touch\` (0.7) } moves its
plant tiles the same way (tufts, flowers, reeds, crops, bushes, trees; vines and
chains swing; tall grass ripples); new maps have it, maps without it stand
still.

It moves while playing (and in the editor while View › Play effects is on), so
check it with \`play_game\` \`frames\` (a strip over time) and walk a character
through. Game code: \`entity.sprite.sway = { anchor: 'top' }\` (merged with what
it has), \`= null\` stops (copies made after that stay still too); reading it
gives the settings or null.`
