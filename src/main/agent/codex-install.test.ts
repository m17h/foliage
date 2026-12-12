import { expect, it } from 'vitest'
import { CodexToolCheck } from './codex-check'

// Explicit opt-in. The production check allows only a disposable thread and
// inspection RPCs, with no model turn or editor handler.
it.skipIf(process.env.FOLIAGE_CODEX_PREFLIGHT !== '1')('the local Codex installation accepts Foliage tools without a model turn', async () => {
  const check = new CodexToolCheck()
  try {
    const result = await check.run()
    if (!result.ok) throw Error(result.error)
    expect(result.value.tools).toBeGreaterThan(0)
    console.log('Accepted', result.value.tools, 'Foliage tool definitions. No model turn started.')
  } finally {
    await check.shutdown()
  }
}, 40_000)
