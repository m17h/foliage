import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Keepsake',
  description: 'Something its owner is waiting for: who that is, what they say, and where it stands on the Halcyon.',
  params: {
    title: { type: 'string', default: 'A keepsake', label: 'What it is' },
    owner: { type: 'string', default: '', label: 'Whose it is' },
    letter: { type: 'string', multiline: true, default: '', label: 'What they say', description: 'Shown on paper when it comes aboard.' },
    hint: { type: 'string', default: '', label: 'Where to look', description: 'Shown when the sonar finds it.' },
    picture: { type: 'string', default: '', label: 'Picture', description: 'The image file of its picture in the list at the top of the screen.' },
    last: { type: 'boolean', default: false, label: 'Found last', description: 'The sonar only answers for it once all others are aboard.' },
    deck: {
      type: 'vec3',
      default: [7, 1.6, 0],
      label: 'Place on deck',
      description: "Where it stands on the boat, from the boat's left end and waterline.",
    },
    deckSize: { type: 'number', default: 0.62, min: 0.2, max: 1.5, label: 'Size on deck' },
  },
  setup({ entity, params, game }) {
    let aboard = false
    let glow: any = null
    const phase = Math.random() * 6
    return {
      start() {
        glow = entity.children.find((c) => /glint/i.test(c.name)) ?? null
      },
      update() {
        if (glow?.sprite) glow.sprite.opacity = aboard ? 0 : 0.13 + Math.sin(game.time.elapsed * 1.7 + phase) * 0.07
      },
      aboard: () => aboard,
      setAboard() {
        aboard = true
        if (glow) glow.enabled = false
      },
      info: () => params,
      picture: () => (params.picture ? game.url(params.picture) : ''),
    }
  },
})
