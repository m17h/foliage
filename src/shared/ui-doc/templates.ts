/**
 * Starting points for a new screen (Add › More › Screen, Claude's
 * `ui_screen`): a menu, a shop, a HUD panel, settings, a dialog. Each is a
 * plain UI document in the kit's look that works as it is and is meant to be
 * changed (by hand or by Claude). Pure.
 */
import { UI_DOC_FORMAT, UI_DOC_VERSION, type UiDoc } from './format'

export const UI_TEMPLATES = ['menu', 'shop', 'hud-panel', 'settings', 'dialog'] as const
export type UiTemplate = (typeof UI_TEMPLATES)[number]

export const UI_TEMPLATE_LABELS: Readonly<Record<UiTemplate, string>> = {
  menu: 'Menu',
  shop: 'Shop',
  'hud-panel': 'HUD panel',
  settings: 'Settings',
  dialog: 'Dialog',
}

/** What each one is, in a line (menus, Find). */
export const UI_TEMPLATE_INFO: Readonly<Record<UiTemplate, string>> = {
  menu: 'A card with a title and buttons that open and close screens.',
  shop: 'Buy things with a counter (coins); each button sends an event your game code or links answer.',
  'hud-panel': 'A small panel in a corner: health and a counter, always showing.',
  settings: 'Volume sliders and full screen, with the built-in key settings one press away.',
  dialog: 'A panel at the bottom: who speaks, what they say, and two answers.',
}

const base = (name: string, layer: UiDoc['layer']): Pick<UiDoc, 'format' | 'version' | 'name' | 'layer' | 'look'> => ({ format: UI_DOC_FORMAT, version: UI_DOC_VERSION, name, layer, look: 'game' })

/** A new document from a template (`name`: its title). */
export function uiTemplate(kind: UiTemplate, name = UI_TEMPLATE_LABELS[kind]): UiDoc {
  switch (kind) {
    case 'menu':
      return {
        ...base(name, 'screen'),
        pauses: true,
        backdrop: '#0b0814',
        focus: 'play',
        back: { do: 'close' },
        nodes: [
          {
            id: 'card',
            type: 'panel',
            frame: 'card',
            place: { at: 'center', x: 0, y: 0, size: 1 },
            gap: 0.6,
            children: [
              { id: 'title', type: 'text', role: 'title', text: name },
              { id: 'space', type: 'spacer', height: 0 },
              {
                id: 'buttons',
                type: 'column',
                gap: 0.55,
                children: [
                  { id: 'play', type: 'button', text: 'Play', action: { do: 'close' } },
                  { id: 'settings', type: 'button', text: 'Settings', action: { do: 'open', screen: 'builtin:settings' } },
                  { id: 'back', type: 'button', text: 'Back', action: { do: 'close' } },
                ],
              },
            ],
          },
        ],
      }
    case 'shop':
      return {
        ...base(name, 'screen'),
        pauses: true,
        backdrop: '#0b0814',
        focus: 'buy-potion',
        back: { do: 'close' },
        sample: { 'inventory.coins': 12 },
        nodes: [
          {
            id: 'shop',
            type: 'panel',
            frame: 'card',
            place: { at: 'center', x: 0, y: 0, size: 1 },
            width: '42%',
            gap: 0.6,
            children: [
              { id: 'title', type: 'text', role: 'title', text: name },
              {
                id: 'wallet',
                type: 'row',
                gap: 0.4,
                children: [
                  { id: 'coin', type: 'icon', icon: 'coin' },
                  { id: 'coins', type: 'text', text: '{inventory.coins}' },
                ],
              },
              { id: 'space', type: 'spacer', height: 0 },
              {
                id: 'items',
                type: 'column',
                gap: 0.55,
                align: 'stretch',
                children: [
                  { id: 'buy-potion', type: 'button', icon: 'potion', text: 'Potion · 5', disabled: 'inventory.coins < 5', action: [{ do: 'event', name: 'buy', payload: 'potion' }, { do: 'sound', id: 'builtin:coin' }] },
                  { id: 'buy-key', type: 'button', icon: 'key', text: 'Key · 10', disabled: 'inventory.coins < 10', action: [{ do: 'event', name: 'buy', payload: 'key' }, { do: 'sound', id: 'builtin:coin' }] },
                  { id: 'close', type: 'button', text: 'Back', action: { do: 'close' } },
                ],
              },
            ],
          },
        ],
      }
    case 'hud-panel':
      return {
        ...base(name, 'hud'),
        nodes: [
          {
            id: 'panel',
            type: 'panel',
            place: { at: 'top-right', x: 0, y: 0, size: 1 },
            gap: 0.35,
            align: 'start',
            children: [
              // Named, and only when the player has health (a game without it shows no empty bar).
              { id: 'health', type: 'bar', text: 'Health', value: 'player.health', max: 'player.maxHealth', width: '12em', visible: 'player.maxHealth' },
              {
                id: 'coins-row',
                type: 'row',
                gap: 0.4,
                children: [
                  { id: 'coin', type: 'icon', icon: 'coin' },
                  { id: 'coins', type: 'text', text: '{inventory.coins}' },
                ],
              },
            ],
          },
        ],
      }
    case 'settings':
      return {
        ...base(name, 'screen'),
        pauses: true,
        backdrop: '#0b0814',
        back: { do: 'close' },
        nodes: [
          {
            id: 'card',
            type: 'panel',
            frame: 'card',
            place: { at: 'center', x: 0, y: 0, size: 1 },
            gap: 0.6,
            children: [
              { id: 'title', type: 'text', role: 'title', text: name },
              { id: 'space', type: 'spacer', height: 0 },
              {
                id: 'rows',
                type: 'column',
                gap: 0.45,
                align: 'stretch',
                children: [
                  { id: 'master', type: 'slider', text: 'Master volume', value: 'settings.volume.master', min: 0, max: 1, step: 0.1 },
                  { id: 'music', type: 'slider', text: 'Music', value: 'settings.volume.music', min: 0, max: 1, step: 0.1 },
                  { id: 'effects', type: 'slider', text: 'Effects', value: 'settings.volume.effects', min: 0, max: 1, step: 0.1 },
                  { id: 'fullscreen', type: 'toggle', text: 'Full screen', value: 'settings.fullscreen' },
                  { id: 'keys', type: 'button', text: 'Keys and buttons…', action: { do: 'open', screen: 'builtin:settings' } },
                  { id: 'back', type: 'button', text: 'Back', action: { do: 'close' } },
                ],
              },
            ],
          },
        ],
      }
    case 'dialog':
      return {
        ...base(name, 'panel'),
        pauses: true,
        focus: 'yes',
        back: { do: 'close' },
        sample: { 'data.speaker': 'Old Man', 'data.line': 'The lanterns went out last night. Will you help me light them again?' },
        nodes: [
          {
            id: 'box',
            type: 'panel',
            place: { at: 'bottom', x: 0, y: 0, size: 1 },
            width: '70%',
            gap: 0.5,
            align: 'stretch',
            children: [
              { id: 'speaker', type: 'text', role: 'highlight', text: '{data.speaker}', style: { align: 'left' } },
              { id: 'line', type: 'text', text: '{data.line}', style: { align: 'left' } },
              {
                id: 'answers',
                type: 'row',
                gap: 0.6,
                align: 'end',
                children: [
                  { id: 'yes', type: 'button', text: 'I’ll help', action: [{ do: 'event', name: 'dialog-answer', payload: 'yes' }, { do: 'close' }] },
                  { id: 'no', type: 'button', text: 'Not now', action: [{ do: 'event', name: 'dialog-answer', payload: 'no' }, { do: 'close' }] },
                ],
              },
            ],
          },
        ],
      }
  }
}

/** A file name for a new screen: "ui/<name>.ui.json", not one of `taken`. */
export function newScreenPath(name: string, taken: ReadonlySet<string>): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'screen'
  let path = `ui/${slug}.ui.json`
  for (let i = 2; taken.has(path); i++) path = `ui/${slug}-${i}.ui.json`
  return path
}
