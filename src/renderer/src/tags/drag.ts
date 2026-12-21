/** Things dragged into the message box: rows of the Objects panel, files of Assets, and anything with its own `TAG_DRAG`. */
import { ENTITY_DRAG_TYPE, getAssetDrag, hasAssetDrag } from '@/lib/asset-drag'
import { assetTag, objectTag, type NewTag } from './draft'

export const hasTagDrag = (data: DataTransfer | null): boolean => hasAssetDrag(data) || !!data?.types.includes(ENTITY_DRAG_TYPE)

export function droppedTags(data: DataTransfer): NewTag[] {
  const asset = getAssetDrag(data)
  if (asset) return [assetTag(asset.path)]
  try {
    const ids: unknown = JSON.parse(data.getData(ENTITY_DRAG_TYPE))
    return Array.isArray(ids) ? ids.flatMap((id) => objectTag(String(id)) ?? []) : []
  } catch {
    return []
  }
}
