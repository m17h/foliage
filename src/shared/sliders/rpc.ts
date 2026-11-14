/**
 * Engine RPC for sliders (the agent's `sliders` tool). Runs in the live
 * editor: sliders appear at once, their targets move like the user's own
 * drags, and every call is one undo step.
 */
import { z } from 'zod'
import { SliderSchema, SliderValueSchema } from './format'

/** A slider as the agent writes it: like in sliders.json, but `value` may be left out (it starts where its targets are). */
export const SliderInputSchema = SliderSchema.extend({ value: SliderValueSchema.optional() })
export type SliderInput = z.infer<typeof SliderInputSchema>

export const slidersRpcSchemas = {
  'sliders.edit': z.strictObject({
    make: z.array(SliderInputSchema).max(16).optional().describe('Sliders to add, or to replace by id (targets that stay keep their recorded bases)'),
    values: z.record(z.string(), SliderValueSchema).optional().describe('Move sliders: id -> value'),
    remove: z.array(z.string()).max(64).optional(),
    putBack: z.boolean().optional().describe('With remove: what they drove goes back to how it was (default: stays as it looks)'),
  }),
}

export interface SliderReport {
  id: string
  label: string
  group: string | null
  kind: string
  value: unknown
  /** One line per target: what it drives now, or why it matches nothing. */
  targets: string[]
}

export interface SlidersRpcMethods {
  'sliders.edit': {
    params: z.infer<(typeof slidersRpcSchemas)['sliders.edit']>
    result: { summary: string; sliders: SliderReport[] }
  }
}
