/**
 * `engine_reference("filters")`: screen filters, the GLSL contract and
 * worked examples (the same ones the tests compile-check).
 */
import { FILTER_EXAMPLES, MAX_FILTER_UNIFORMS } from './format'

const example = (id: string) => JSON.stringify({ id, ...FILTER_EXAMPLES[id] })

export const FILTERS_REFERENCE = `## Screen filters (filters/<id>.filter.json)

A screen filter is the project's own post-processing: a small GLSL program drawn over the whole finished picture, after the built-in look (exposure, bloom, grade, vignette; 2D screen effects), in 3D and 2D scenes. Filters always draw in Play and in the paused game; the editing view leaves them out unless the user turns on View › Show screen filters (a filter that bends the picture would put handles and clicks off), so check a filter, or a control that drives one, with play_game({capture: true}); a capture_viewport answer says when filters were left out. Several draw in "order" (lowest first, then id). Make them with the sliders tool's filters (compiled first: errors come back with line numbers, nothing is written; an entry without fragment changes an existing filter: {"id": "crt", "uniforms": {"amount": 0.6}}) or by writing the file; the scene's Look lists them (on/off, order), and a Tuning control drives one with a target {"on": "filter:<id>", "field": "<uniform>" or "enabled"}. A uniform a control drives follows the control: a rewrite keeps the control's value, so move the control (values) instead.

File fields: label, description?, enabled (default true), order (default 0), uniforms ({name: {type: "number" | "color" | "switch", value, min?, max?, step?, label?}}, at most ${MAX_FILTER_UNIFORMS}; names like amount, size, tint; not GLSL words or built-in function names), fragment (GLSL ES 3.00).

The contract: fragment defines vec4 effect(vec2 uv), the new color of the pixel at uv (0..1, origin bottom left). It may read:
- tDiffuse (sampler2D): the picture so far, display colors 0..1: texture(tDiffuse, uv) (texture2D works too)
- resolution (vec2): its size in pixels; one pixel is 1.0 / resolution
- time (float): seconds of game time (0 in the editor's still view)
- each uniform by name: number -> float, color -> vec3 (0..1), switch -> bool
The returned color is clamped to 0..1 and drawn opaque. A filter that does not compile is skipped (never a black screen) and the Console and the tool say why, with the line. Give filters a strength uniform ("amount", 0-1) and mix toward the result, so one slider fades them in: mix(src, result, amount).

Game code: game.look.addFilter('wobble', { fragment, uniforms: { amount: 0.5 } }) (gone with the calling behavior's entity), game.look.filter('crt')?.set('amount', 0.3), .enabled = false, game.look.filters().

Examples (each compiles):
${example('pixelate')}
${example('crt')}
${example('halftone')}`
