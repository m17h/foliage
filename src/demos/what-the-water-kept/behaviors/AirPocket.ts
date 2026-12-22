import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'AirPocket',
  description: 'Air trapped under a roof. The submarine can come up in it and fill the tank. The object sits at the middle of its water line.',
  params: {
    width: { type: 'number', default: 6, min: 1, max: 60, unit: 'm', label: 'Width' },
    height: { type: 'number', default: 1.5, min: 0.3, max: 30, unit: 'm', label: 'Height', description: 'From its water line up to the roof.' },
    below: {
      type: 'number',
      default: 3,
      min: 1,
      max: 20,
      unit: 'm',
      label: 'Reaches down',
      description: 'How far below its water line the submarine counts as under it.',
    },
  },
  setup({ entity, params }) {
    return {
      /** Its water line when the point is in or right under it, else null. */
      surfaceFor(x: number, y: number): number | null {
        if (Math.abs(x - entity.position.x) >= params.width / 2) return null
        if (y >= entity.position.y + params.height || y <= entity.position.y - params.below) return null
        return entity.position.y
      },
    }
  },
})
