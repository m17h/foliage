/**
 * Marks on inspector field labels, provided by an ancestor: a section says
 * what its fields belong to (`FieldScope`, e.g. "mesh" or "behaviors.Spin"),
 * and a provider (`FieldMarks`) decides, per scope and label, whether to
 * show something next to the label (e.g. "this copy differs from its
 * original"). Without a provider nothing is shown and nothing is computed.
 */
import { createContext, useContext, type ReactNode } from 'react'

export type FieldMarker = (scope: string | null, label: ReactNode, field: string | undefined) => ReactNode

export const FieldMarks = createContext<FieldMarker | null>(null)
export const FieldScope = createContext<string | null>(null)

/**
 * A badge after a section's title, decided by an ancestor for the section's scope (`FieldScope`),
 * e.g. "Next play" on parts of an object that show only the next time the game starts.
 */
export type SectionBadger = (scope: string | null) => ReactNode
export const SectionBadges = createContext<SectionBadger | null>(null)

export function useSectionBadge(): ReactNode {
  const badger = useContext(SectionBadges)
  const scope = useContext(FieldScope)
  return badger ? badger(scope) : null
}

export function useFieldMark(label: ReactNode, field: string | undefined): ReactNode {
  const marker = useContext(FieldMarks)
  const scope = useContext(FieldScope)
  return marker ? marker(scope, label, field) : null
}
