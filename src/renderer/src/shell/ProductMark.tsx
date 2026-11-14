/**
 * Product mark: the Foliage tree (see logo/FoliageLogo.tsx). Small sizes use
 * trees drawn for 16, 24 and 32 px; the art snaps to whole device pixels.
 */
import { FoliageMark } from './logo/FoliageLogo'

export interface ProductMarkProps {
  size?: number
  className?: string
  /** No longer used (the mark needs no knock-out gaps); kept so existing callers compile. */
  surface?: string
}

export function ProductMark({ size = 18, className }: ProductMarkProps) {
  return <FoliageMark size={size} className={className} />
}
