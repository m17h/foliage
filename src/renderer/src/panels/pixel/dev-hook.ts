/**
 * Development hook `window.__foliagePixelStudio` (with `npm run dev` and
 * shot.mjs builds only): the studio's store and commands for scripted
 * checks, so tests can open documents, pick tools and colors and read what
 * the AI hand-off would put in the chat.
 */
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { pixelHandlers } from '@/engine-rpc/pixel-handlers'
import * as pixel from '@/store/pixel'
import { pixelStudioContext } from './agent-context'
import * as commands from './edit-commands'
import { useAiActivity } from './ai-activity'
import { handOff } from './handoff'
import { approveAnimation, approveFrames } from './approval'
import { usePixelScopes } from '@/store/pixel-scope'
import { currentTarget } from './hooks'
import { newPixelArt, useNewPixelArt } from './NewPixelArtDialog'
import * as requests from './requests'
import { openPixelStudio, useStudio } from './studio-store'

declare global {
  interface Window {
    __foliagePixelStudio?: Record<string, unknown>
  }
}

if (DEV_HOOKS && typeof window !== 'undefined') {
  window.__foliagePixelStudio = { studio: useStudio, openPixelStudio, commands, pixel, requests, currentTarget, context: pixelStudioContext, activity: useAiActivity, newPixelArt, newDialog: useNewPixelArt, handlers: pixelHandlers, handOff, approveFrames, approveAnimation, scopes: usePixelScopes }
}
