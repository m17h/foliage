/**
 * "Ask AI" on the character screen: requests that name the character file
 * and what is selected, put into the agent's composer for the user to read
 * and send (never sent by themselves).
 */
import { useRef } from 'react'
import { ChevronDown, Copy, Crown, Dumbbell, MessageSquareText, PaintbrushVertical, Sparkles, Swords, Wrench } from 'lucide-react'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui'
import { draftAgentRequest } from '@/shell/agent-handoff'
import { useCharacter } from './character-store'
import { useChecks } from './hooks'
import { animateRequest, fixChecksRequest, heavierRequest, redrawFilledRequest, reuseRequest, selectionRequest, variantRequest, type CharacterFocus, type CharacterRef } from './model/requests'
import type { Session } from './session'

/** What is selected, in request terms. */
export function focusOf(s: Session, keys: readonly { frame: number }[]): CharacterFocus {
  const frames = keys.length ? ([Math.min(...keys.map((k) => k.frame)), Math.max(...keys.map((k) => k.frame))] as const) : s.mode === 'animate' && s.animation ? ([s.frame, s.frame] as const) : null
  return { parts: s.ui.selection, animation: s.mode === 'animate' ? (s.target?.key ?? s.animation) : null, frames, facing: s.view }
}

export function AskAiMenu({ s, compact }: { s: Session; compact?: boolean }) {
  const keys = useCharacter((st) => st.keys)
  // After a hand-off the composer keeps the focus (the menu would hand it back to its button).
  const handedOff = useRef(false)
  const draft = (text: string) => {
    handedOff.current = true
    draftAgentRequest(text)
  }
  const checks = useChecks(s)
  const ref: CharacterRef = { path: s.path, doc: s.doc }
  const part = s.ui.selection.length === 1 ? s.ui.selection[0]! : null
  const filled = s.doc.parts.filter((p) => p.filled?.length).map((p) => ({ name: p.name, pixels: p.filled!.reduce((n, r) => n + r[2] * r[3], 0) }))
  const animationName = s.animation && s.mode === 'animate' ? s.animation : (s.names.find((n) => /walk|run/.test(n)) ?? s.animation)
  const relevant = (checks ?? []).filter((c) => !s.animation || c.animation.split('@')[0] === s.animation)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="accent" size="sm" icon={Sparkles} trailingIcon={ChevronDown} data-testid="character-ask-ai">
          {compact ? 'AI' : 'Ask AI'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-72" onCloseAutoFocus={(event) => handedOff.current && (event.preventDefault(), (handedOff.current = false))}>
        <DropdownMenuLabel>The request opens in the agent panel for you to send</DropdownMenuLabel>
        <DropdownMenuItem icon={MessageSquareText} onSelect={() => draft(selectionRequest(ref, focusOf(s, keys)))}>
          Ask about what’s selected…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={Swords} onSelect={() => draft(animateRequest(ref, 'attack'))}>
          Animate an attack
        </DropdownMenuItem>
        <DropdownMenuItem icon={Dumbbell} disabled={!animationName} onSelect={() => animationName && draft(heavierRequest(ref, animationName))}>
          {animationName ? `Make “${animationName}” heavier` : 'Make an animation heavier'}
        </DropdownMenuItem>
        <DropdownMenuItem icon={Wrench} disabled={!checks?.length} onSelect={() => draft(fixChecksRequest(ref, relevant.length ? relevant : (checks ?? [])))}>
          {checks?.length ? `Fix what the checks found (${checks.length})` : 'Fix what the checks found'}
        </DropdownMenuItem>
        <DropdownMenuItem icon={Crown} onSelect={() => draft(variantRequest(ref, part, part ? 'look' : 'hat'))}>
          {part ? `Add a variant to “${part}”` : 'Add a hat variant'}
        </DropdownMenuItem>
        <DropdownMenuItem icon={Copy} onSelect={() => draft(reuseRequest(ref))}>
          Make a second character that reuses these animations
        </DropdownMenuItem>
        {filled.length ? (
          <DropdownMenuItem icon={PaintbrushVertical} onSelect={() => draft(redrawFilledRequest(ref, filled))}>
            Redraw what the split invented
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
