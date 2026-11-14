import { Aperture, CloudFog, Cloudy, Paintbrush, Rainbow, SunDim, type LucideIcon } from 'lucide-react'
import type { FillKind } from '@shared/layers2d/format'

export const FILL_ICONS: Record<FillKind, LucideIcon> = {
  color: Paintbrush,
  gradient: Rainbow,
  mist: CloudFog,
  clouds: Cloudy,
  vignette: Aperture,
  shafts: SunDim,
}
