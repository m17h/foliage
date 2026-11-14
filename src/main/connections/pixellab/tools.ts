/**
 * PixelLab's agent tools (from https://api.pixellab.ai/mcp/docs, November
 * 2026), sorted by what a call does to the user's account:
 *
 * - read: free and read-only (status, lists, balance, download links). Never asks.
 * - spend: may use credits or plan generations. Asks unless the user allowed it.
 * - change: free but changes the user's PixelLab library (delete, rename, tags,
 *   map placement). Asks where other actions outside the project ask.
 * - blocked: PixelLab's remote sandboxes, hosted agents and chat. They run or
 *   publish things outside the engine and the project; never offered.
 *
 * Tools PixelLab adds later are treated as `spend` (they ask) until listed here.
 */
import type { AgentConnectionNotice } from '../../../shared/connections'

export type PixelLabToolClass = 'read' | 'spend' | 'change' | 'blocked'

/** Every tool name in PixelLab's MCP guide. */
export const PIXELLAB_DOCUMENTED_TOOLS = new Set([
  'create_character_pro_flash', 'create_character', 'create_character_state', 'animate_character', 'get_character', 'list_characters',
  'delete_character', 'update_character_tags', 'create_topdown_tileset', 'get_topdown_tileset', 'list_topdown_tilesets', 'delete_topdown_tileset',
  'create_sidescroller_tileset', 'get_sidescroller_tileset', 'list_sidescroller_tilesets', 'delete_sidescroller_tileset', 'create_isometric_tile',
  'get_isometric_tile', 'list_isometric_tiles', 'delete_isometric_tile', 'create_object_pro_flash', 'place_map_object', 'list_map_objects',
  'move_map_object', 'remove_map_object', 'import_object', 'create_map_object', 'get_map_object', 'create_1_direction_object',
  'create_8_direction_object', 'get_object', 'list_objects', 'animate_object', 'create_object_state', 'delete_object', 'update_object_tags',
  'select_object_frames', 'dismiss_review', 'expand_object_to_8_directions', 'chat_list_conversations', 'chat_get_messages', 'chat_send_message',
  'sandbox_create_session', 'sandbox_destroy_session', 'sandbox_bash', 'sandbox_run', 'sandbox_read', 'sandbox_write', 'sandbox_edit',
  'sandbox_sync', 'sandbox_deploy_worker', 'sandbox_undeploy', 'sandbox_playtest', 'sandbox_read_image', 'create_music', 'make_music_loop',
  'improve_music_style', 'write_music_lyrics', 'get_music', 'list_music', 'rename_music', 'delete_music', 'create_sound_effect',
  'get_sound_effect', 'list_sound_effects', 'rename_sound_effect', 'delete_sound_effect', 'create_image_pro_flash', 'edit_image_pro_flash',
  'inpaint_image', 'inpaint_image_pro_flash', 'get_pro_flash_capabilities', 'add_to_project', 'remove_from_project', 'manage_project',
  'delete_animation', 'create_map', 'delete_map', 'list_maps', 'get_map', 'edit_map', 'view_map', 'place_map_tiles', 'inpaint_map',
  'edit_map_areas', 'rename_asset', 'manage_state', 'set_canvas_size', 'mirror_animation', 'export_asset', 'create_ui_asset', 'list_jobs',
  'get_ui_asset', 'list_ui_assets', 'delete_ui_asset', 'create_ui_states', 'update_ui_asset', 'create_room', 'get_room', 'list_rooms',
  'delete_room', 'cut_out_room_furniture', 'search_help', 'agent_feedback', 'create_tiles_pro', 'create_path_tiles', 'create_building_kit',
  'get_tiles_pro', 'list_tiles_pro', 'delete_tiles_pro', 'import_tiles', 'create_portrait_character', 'get_portrait_character',
  'set_character_portrait', 'create_vocal_animation', 'get_vocal_animation', 'create_talking_gif', 'get_lip_sync', 'create_font', 'get_font',
  'create_image_pixflux', 'create_image_pixen', 'create_image_pro', 'get_image', 'list_images', 'edit_image', 'edit_image_pixen',
  'create_normal_map', 'transfer_outfit', 'edit_animation', 'image_to_pixelart', 'image_to_pixelart_pro', 'image_to_pixelart_pro_flash',
  'remove_background', 'unzoom_image', 'correct_pixelart', 'reduce_colors', 'animate_image', 'animate_image_pixminimax',
  'animate_with_skeleton_v3', 'estimate_skeleton', 'pixelart_workbench', 'vfx_workbench', 'save_to_asset', 'list_projects', 'agent_list',
  'agent_inspect', 'agent_talk', 'get_balance', 'get_upload_url', 'search_knowledge', 'cancel_job', 'wait_for_jobs',
])

const READ_EXTRA = new Set(['search_help', 'search_knowledge', 'view_map', 'wait_for_jobs', 'export_asset', 'get_pro_flash_capabilities', 'get_balance', 'get_upload_url'])
/** Free per the guide, but they change what is stored in the user's PixelLab account. */
const CHANGE = new Set([
  'update_character_tags', 'update_object_tags', 'move_map_object', 'place_map_object', 'place_map_tiles', 'create_map', 'edit_map',
  'manage_state', 'manage_project', 'add_to_project', 'remove_from_project', 'set_canvas_size', 'mirror_animation', 'import_object',
  'import_tiles', 'dismiss_review', 'cancel_job', 'rename_asset',
])

export function classifyPixelLabTool(tool: string): PixelLabToolClass {
  if (/^(sandbox|agent|chat)_/.test(tool)) return 'blocked'
  if (/^(get|list)_/.test(tool) || READ_EXTRA.has(tool)) return 'read'
  if (CHANGE.has(tool) || /^(delete|remove|rename)_/.test(tool)) return 'change'
  return 'spend'
}

/** MCP tool name without the server prefix ("mcp__pixellab__create_character" -> "create_character"). */
export function bareToolName(name: string, prefix: string): string {
  return name.startsWith(prefix) ? name.slice(prefix.length) : name
}

const LABELS: Record<string, string> = {
  create_1_direction_object: 'Create object',
  create_8_direction_object: 'Create object (8 directions)',
  expand_object_to_8_directions: 'Turn object to 8 directions',
  get_balance: 'Check balance',
  wait_for_jobs: 'Wait for finished art',
  list_jobs: 'List running jobs',
  export_asset: 'Get download link',
  get_pro_flash_capabilities: 'Check price',
  search_help: 'Look up help',
  pixelart_workbench: 'Pixel art workbench',
  vfx_workbench: 'Effects workbench',
  image_to_pixelart: 'Turn image into pixel art',
  image_to_pixelart_pro: 'Turn image into pixel art (Pro)',
  image_to_pixelart_pro_flash: 'Turn image into pixel art (Pro Flash)',
  get_upload_url: 'Prepare an upload',
  create_normal_map: 'Create lighting map',
}

/** "create_topdown_tileset" -> "Create top-down tileset", "create_image_pro_flash" -> "Create image (Pro Flash)". */
export function pixelLabActionLabel(tool: string): string {
  if (LABELS[tool]) return LABELS[tool]
  let words = tool
  let suffix = ''
  const variants: [RegExp, string][] = [[/_pro_flash$/, 'Pro Flash'], [/_pro$/, 'Pro'], [/_pixflux$/, 'Pixflux'], [/_pixen$/, 'Pixen'], [/_pixminimax$/, 'Pixminimax'], [/_v3$/, 'v3']]
  for (const [pattern, name] of variants) {
    if (pattern.test(words)) { words = words.replace(pattern, ''); suffix = ` (${name})`; break }
  }
  const text = words.replace(/topdown/g, 'top-down').replace(/sidescroller/g, 'side-scroller').replace(/_ui_/g, '_UI_').replace(/^ui_/, 'UI_').split('_').filter(Boolean).join(' ')
  return (text.charAt(0).toUpperCase() + text.slice(1) + suffix).slice(0, 60)
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
const clean = (text: string) => text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()

/** What the call makes, in the agent's words: the description, or a name. */
export function pixelLabSubject(input: unknown): string | null {
  const p = rec(input)
  const pick = (...keys: string[]) => keys.map((k) => p[k]).find((v): v is string => typeof v === 'string' && v.trim().length > 0)
  const lower = pick('lower_description')
  const upper = pick('upper_description', 'transition_description')
  const text = pick('description', 'action_description', 'edit_description', 'prompt', 'style', 'name', 'text')
    ?? (lower && upper ? `${lower} → ${upper}` : lower)
    ?? (typeof p.template_animation_id === 'string' ? p.template_animation_id.replace(/[-_]/g, ' ') : undefined)
  return text ? clean(text).slice(0, 160) : null
}

const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
const gens = (n: number) => `about ${n} generation${n === 1 ? '' : 's'}`
function ladder(size: number, steps: [number, number][], last: number): number {
  for (const [max, cost] of steps) if (size <= max) return cost
  return last
}

/**
 * Rough cost from PixelLab's published price list (generations), for the
 * approval card. Null when it depends on more than the inputs show; the agent
 * can quote exact prices for free with `get_pro_flash_capabilities` or `search_help`.
 */
export function estimatePixelLabCost(tool: string, input: unknown): string | null {
  const p = rec(input)
  const longest = Math.max(num(p.width) ?? 0, num(p.height) ?? 0, num(p.size) ?? 0) || null
  switch (tool) {
    case 'create_character': {
      const mode = typeof p.mode === 'string' ? p.mode : 'v3'
      const size = num(p.size)
      if (mode === 'standard') return gens(1)
      if (mode === 'pro') return size ? gens(ladder(size, [[85, 10], [113, 15]], 25)) : 'about 10–25 generations'
      return size ? gens(ladder(size, [[90, 2], [128, 3], [156, 4], [181, 5], [202, 6], [221, 7], [239, 8]], 9)) : 'about 2–3 generations'
    }
    case 'create_character_pro_flash':
      return gens(ladder(longest ?? 64, [[88, 6], [96, 7], [128, 8], [156, 9], [180, 10], [200, 11], [208, 12], [220, 15], [236, 16]], 17))
    case 'create_image_pro_flash': case 'edit_image_pro_flash': case 'inpaint_image_pro_flash':
      return longest ? gens(ladder(longest, [[96, 5], [208, 6]], 9)) : 'about 5–9 generations'
    case 'create_image_pixflux': case 'create_image_pixen': case 'edit_image_pixen': case 'image_to_pixelart': case 'remove_background':
      return gens(1)
    case 'unzoom_image': case 'correct_pixelart': case 'reduce_colors':
      return 'about 0.1 generation'
    case 'create_image_pro': case 'edit_image': case 'edit_animation': case 'create_ui_asset': case 'inpaint_image':
      return 'about 10–25 generations'
    case 'image_to_pixelart_pro': return gens(20)
    case 'image_to_pixelart_pro_flash': return gens(6)
    case 'cut_out_room_furniture': return gens(10)
    case 'create_room': return 'about 20–25 generations'
    case 'create_vocal_animation': return gens(3)
    case 'create_music': return gens(10)
    case 'make_music_loop': return gens(4)
    default: return null
  }
}

export function pixelLabNotice(tool: string, input: unknown): AgentConnectionNotice {
  const kind = classifyPixelLabTool(tool)
  return {
    connection: 'pixellab',
    service: 'PixelLab',
    action: pixelLabActionLabel(tool),
    subject: pixelLabSubject(input),
    spends: kind === 'spend',
    changesLibrary: kind === 'change',
    estimate: kind === 'spend' ? estimatePixelLabCost(tool, input) : null,
  }
}

/** Chat row title: "PixelLab · Create character “brave knight”". */
export function pixelLabTitle(tool: string, input: unknown): string {
  const subject = pixelLabSubject(input)
  const action = pixelLabActionLabel(tool)
  const showSubject = subject && classifyPixelLabTool(tool) !== 'read'
  return `PixelLab · ${action}${showSubject ? ` “${subject.slice(0, 80)}”` : ''}`
}
