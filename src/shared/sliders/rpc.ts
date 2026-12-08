/**
 * Engine RPC for sliders (the agent's `sliders` tool). Runs in the live
 * editor: sliders appear at once, their targets move like the user's own
 * drags, and every call is one undo step.
 */
import { z } from 'zod'
import { FilterDocSchema } from '../filters/format'
import { SliderSchema, SliderValueSchema } from './format'

/** A slider as the agent writes it: like in sliders.json, but `value` may be left out (it starts where its targets are). */
export const SliderInputSchema = SliderSchema.extend({ value: SliderValueSchema.optional() })
export type SliderInput = z.infer<typeof SliderInputSchema>

/** A screen filter as the agent writes it (filters/<id>.filter.json, the id beside it). */
export const FilterInputSchema = FilterDocSchema.omit({ format: true, version: true }).extend({ id: z.string() })
export type FilterInput = z.infer<typeof FilterInputSchema>

export const slidersRpcSchemas = {
  'sliders.edit': z.strictObject({
    make: z.array(SliderInputSchema).max(16).optional().describe('Sliders to add, or to replace by id (targets that stay keep their recorded bases)'),
    values: z.record(z.string(), SliderValueSchema).optional().describe('Move sliders: id -> value'),
    remove: z.array(z.string()).max(64).optional(),
    putBack: z.boolean().optional().describe('With remove: what they drove goes back to how it was (default: stays as it looks)'),
    filters: z.array(FilterInputSchema).max(8).optional().describe('Screen filters to add or replace by id (compiled first)'),
    removeFilters: z.array(z.string()).max(16).optional(),
    press: z.array(z.string()).max(8).optional().describe('Buttons to press in the running game'),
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
