import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AgentUsage } from '@shared/agent'
import { ReplyUsage } from './ReplyMetrics'

const render = (data: Partial<AgentUsage>) => renderToStaticMarkup(createElement(ReplyUsage, {
  usage: { inputTokens: 900, outputTokens: 36, costUsd: null, durationMs: 1500, ...data },
}))

describe('expanded reply usage', () => {
  it('shows cache writes as part of new input and explains repeated context', () => {
    const text = render({ turns: 3, cacheReadInputTokens: 600, cacheCreationInputTokens: 270, costUsd: 0.5 })
    expect(text).toContain('900 input tokens')
    expect(text).toContain('3 model requests')
    expect(text).toContain('Repeated context counts each time')
    expect(text).toContain('600 reused from cache')
    expect(text).toContain('300 new input (270 saved to cache)')
    expect(text).toContain('Subscription billing may differ')
  })

  it('distinguishes reported zeros from partial, legacy or inconsistent data', () => {
    expect(render({ cacheReadInputTokens: 0, cacheCreationInputTokens: 0 })).toContain('900 new input')
    expect(render({})).toContain('No cost reported')
    expect(render({})).not.toContain('reused from cache')
    expect(render({ cacheReadInputTokens: 100 })).not.toContain('new input')
    expect(render({ cacheReadInputTokens: 100, cacheCreationInputTokens: 900 })).not.toContain('new input')
  })
})
