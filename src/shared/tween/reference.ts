/** `engine_reference("tweens")`: `game.tween`, `game.chain`, `game.parallel` and the easing curves. */
import { EASE_FAMILIES } from './ease'

export const TWEENS_REFERENCE = `## Tweens

\`game.tween(target, to, options?)\` changes values smoothly over game time
with an easing curve: the quick route to pops, bounces, slides, fades, doors,
floating pickups and squash, with the same feel in every game. Write your own
motion in \`update\` when a game needs something else (it follows a moving
thing, physics, input).

\`\`\`ts
// Pop in: starts at scale 0 at once, overshoots a little, settles at 1.
game.tween(entity.scale, 1, { from: 0, seconds: 0.35, ease: 'backOut' })

// A floating pickup: up and down forever.
game.tween(entity.position, { y: '+=0.25' }, { seconds: 1, ease: 'sineInOut', yoyo: true, repeat: true })

// A door: swing open, wait, swing shut, with a sound in between.
game.chain([
  game.tween(door.rotation, { y: Math.PI / 2 }, { seconds: 0.6, ease: 'backOut' }),
  2,
  () => door.sound.play('builtin:door'),
  game.tween(door.rotation, { y: 0 }, { seconds: 0.6 }),
])
\`\`\`

- **target**: any object with the values: \`entity.position\` / \`rotation\` /
  \`quaternion\` / \`scale\`, \`entity\` itself (\`{ position: { y: 2 }, scale: 1.2 }\`),
  \`entity.sprite\` (\`opacity\`, \`color\` "#hex"), \`entity.light\` (\`intensity\`,
  \`color\`), \`entity.mesh.material\` (\`opacity\` turns transparency on by itself,
  \`color\`, \`emissiveIntensity\`), an HTML element (\`opacity\`, \`left\`...), a
  plain object (\`{ score: 0 }\` with \`onUpdate\` to show it).
- **to**: numbers (\`2\`, or relative \`'+=1'\`, \`'-=1'\`, \`'*=2'\`); vectors and
  rotations take a vector, \`[x, y, z]\`, one number for every axis, or some
  axes (\`{ y: 2 }\`); quaternions take a quaternion or an Euler (slerp, the
  short way round); colors take a Color, \`'#ff8800'\` or \`0xff8800\`. Angles in
  radians.
- **options**: \`seconds\` (0.5), \`ease\` ('smooth'), \`delay\`, \`repeat\` (a
  count of extra plays, \`true\` = forever), \`yoyo\` (every other play goes
  back), \`from\` (start values, set at once; keys only in \`from\` go back to
  their current value), \`unscaled\` (real time: runs while paused, ignores
  \`time.scale\`; for menus), \`onUpdate(amount)\`, \`onFinish()\`.
- **eases**: \`linear\`, \`smooth\` (slow start and end), \`easeIn\`, \`easeOut\`,
  \`easeInOut\`, and ${EASE_FAMILIES.join(', ')} with \`In\`, \`Out\` or \`InOut\`
  (\`sineInOut\`, \`backOut\`...). \`backOut\` pops, \`elasticOut\` wobbles,
  \`bounceOut\` drops and bounces. GSAP and CSS names work too (\`back.out\`,
  \`power2.inOut\`, \`ease-in-out\`), or pass a function of t (0..1).
- **chains**: \`game.chain(steps, options?)\` runs steps one after another:
  tweens written in the list (they wait their turn), seconds to wait,
  functions to call, and lists that run together. \`game.parallel(steps)\`
  runs them together. Both take \`delay\`, \`repeat\`, \`yoyo\`, \`unscaled\`,
  \`onFinish\`, and return a tween.
- **the handle**: \`await game.tween(...)\` (true at the end, false when
  stopped), \`finished\`, \`playing\`, \`pause()\`, \`resume()\`, \`finish()\` (jump to
  the end, runs onFinish), \`stop()\` (values go to the end, nothing is left
  half-way; \`stop('start')\` puts them back, \`stop('here')\` leaves them).
- **taking over**: a tween starts from where the value is; a new tween of
  the same value takes it over (turning a door back half-way needs no stop).

How it fits the engine:
- Game time: it stands still while the game is paused and follows
  \`time.scale\`, unless \`unscaled\`.
- It is dropped with its object (destroyed, or the scene changes) without
  touching it again; when the behavior that made it is destroyed, the values
  go to their end. Code after \`await\` doesn't run once the object is gone.
- Bodies: moving or turning an object with a body runs in the physics steps.
  A kinematic body is moved as MovingPlatform moves (what stands on it rides
  along, drawn smoothly). A dynamic or static body is moved as kinematic
  while the tween runs (it pushes what it meets) and gets its kind back
  after; a dynamic one leaves with the speed it had. A tween moves its
  object along its path whatever is in the way, so characters usually move
  with \`character.move\` (it slides along walls).
- The curves alone: \`ease(name, t)\` and \`EASE_NAMES\` come from 'engine' too.
`
