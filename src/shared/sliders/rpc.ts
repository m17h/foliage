/**
 * Engine RPC for sliders (the agent's `sliders` tool). Runs in the live
 * editor: sliders appear at once, their targets move like the user's own
 * drags, and every call is one undo step.
 */
import { z } from 'zod'
import { FilterDocSchema, FilterUniformSchema } from '../filters/format'
import { SliderSchema, SliderValueSchema } from './format'

/** A slider as the agent writes it: like in sliders.json, but `value` may be left out (it starts where its targets are). */
export const SliderInputSchema = SliderSchema.extend({ value: SliderValueSchema.optional() })
export type SliderInput = z.infer<typeof SliderInputSchema>

/**
 * Uniforms written short: `amount: 0.6` is a number, `true` a switch, `"#ff8800"` a color (each with just
 * that value); full declarations pass as they are.
 */
export function expandUniforms(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  return Object.fromEntries(Object.entries(value).map(([name, u]) => [
    name,
    typeof u === 'number' ? { type: 'number', value: u } : typeof u === 'boolean' ? { type: 'switch', value: u } : typeof u === 'string' && u.startsWith('#') ? { type: 'color', value: u } : u,
  ]))
}

/**
 * A screen filter as the agent writes it (filters/<id>.filter.json, the id beside it); uniforms may be
 * written short. Without `fragment` it changes an existing filter: only the fields given (a uniform's
 * value keeps its range and label).
 */
export const FilterInputSchema = FilterDocSchema.omit({ format: true, version: true }).extend({
  id: z.string(),
  fragment: FilterDocSchema.shape.fragment.optional(),
  enabled: z.boolean().optional(),
  order: z.number().optional(),
  uniforms: z.preprocess(expandUniforms, z.record(z.string(), FilterUniformSchema).optional()),
})
export type FilterInput = z.infer<typeof FilterInputSchema>

export const slidersRpcSchemas = {
  'sliders.edit': z.strictObject({
    make: z.array(SliderInputSchema).max(100).optional().describe('Sliders to add, or to replace by id (targets that stay keep their recorded bases)'),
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
    /** pressed: buttons whose handlers ran (the tool adds a picture of the game after them). */
    result: { summary: string; sliders: SliderReport[]; pressed?: string[] }
  }
}
