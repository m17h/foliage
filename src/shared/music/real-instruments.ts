/**
 * The part of `engine_reference("music")` about ready instruments with sliders, playing a guitar, and
 * credits. Made from the presets, so it never drifts.
 */
import { instrumentList } from './format'
import { instrumentSources } from './sources'

export function realInstrumentsReference(): string {
  const list = instrumentList()
  const sliders = list.filter((i) => Object.keys(i.knobs).length).map((i) => `- ${i.id}: ${Object.entries(i.knobs).map(([name, k]) => `${name} ${k.min}..${k.max} (${k.value})`).join(', ')}`)
  const credited = list.filter((i) => instrumentSources(i.id).credit.length).map((i) => `- ${i.id}: ${instrumentSources(i.id).credit.map((s) => s.licence).join(', ')}`)
  return `### Real guitars and rock drums

Ready instruments with sliders, set on the track: \`"knobs": { "drive": 7 }\` (the user has the same ones on the Sounds page):
${sliders.join('\n')}

The guitars are one real guitar, recorded dry, through an amp built into Foliage. All notes of a track go through one amp,
so write power chords as chords ("E2+B2+E3:0.5:0.9") and a second guitar as a second track. crunch-guitar and heavy-guitar play every note
twice, left and right: one track is a wall. They hear \`how\`: chugs "E2:0.25:0.8:mute", a full chord on the accents, "G3:1:0.8:slide",
"A4:1:0.9:bend", "B4:2:0.9:vibrato", "E3:0.25:0.6:dead" for funk scratches, "D5:0.25:0.8:hammer". Low strings start at E2: lower notes are
tuned down and growl. Keep keyboards and pads out of 200 to 2000 Hz where the guitars play, and let the bass double their roots.
The amp is an effect too, for any track or bus: \`{ "type": "amp", "model": "clean" | "crunch" | "high-gain", "drive": 6, "tone": 5 }\`.
Send several guitar tracks to one bus (\`out\`) with an amp when they should break up together.

Rock drums: \`X\` accents and \`o\` ghosts are other recordings, not only louder ones. Fills go down the toms: tom-high, tom-mid, tom-low, tom-floor.
To bend a real sound further (your own strumming, reversed cymbals, a gated snare): \`audio.sample\` in \`engine_reference("music-code")\`.

Credits: Foliage keeps track of who recorded what and puts CREDITS.txt beside every exported game; nothing to do for you.
These need that credit to be shown (the user can turn them off on the Sounds page):
${credited.join('\n')}
`
}
