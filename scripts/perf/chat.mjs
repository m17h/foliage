// Runs in the disposable editor after Play has stopped. No provider, IPC or
// model latency is included in the update-to-DOM measurements.
async function transcript() {
  const store = window.__foliage.agent
  const { providers, threads, activeThreadId } = store.getState()
  const thread = threads.find(t => t.id === activeThreadId)
  if (!thread?.loaded || thread.running || thread.items.length) throw Error('Expected a fresh conversation')
  const turns = 300
  const items = []
  for (let i = 1; i <= turns; i++) {
    items.push(
      { kind: 'user', id: 'u' + i, text: 'Adjust the speed at checkpoint ' + i },
      { kind: 'tool', id: 'r' + i, name: 'scene_read', title: 'Read checkpoint ' + i,
        toolKind: 'engine', input: {}, output: 'Found the player.', status: 'ok', permission: null },
      { kind: 'text', id: 'a' + i, text: '**Checkpoint ' + i + '** now uses the new speed. Try a lap to check the timing.' },
    )
  }
  const frame = () => new Promise(requestAnimationFrame)
  const current = { ...thread, running: true, startedAt: Date.now() }
  const update = rows => threads.map(t => t === thread ? { ...current, items: rows } : t)
  const log = () => document.querySelector('[role=log][aria-label=Conversation]')
  const round = n => Math.round(n * 100) / 100
  try {
    const start = performance.now()
    store.setState({
      providers: providers.map(p => p.id === 'claude' ? { ...p, installed: true, authenticated: true, problem: null } : p),
      threads: update(items),
    })
    await frame()
    await frame()
    const mountMs = round(performance.now() - start)
    const panel = log()
    const rows = panel?.firstElementChild
    if (rows?.childElementCount !== items.length || panel.scrollHeight <= panel.clientHeight ||
      !rows.firstElementChild.textContent.includes('checkpoint 1') ||
      !rows.lastElementChild.textContent.includes('Checkpoint ' + turns)) throw Error('Incomplete chat history')
    let history = items
    function append(i) {
      const next = history.slice()
      const marker = ' step' + i + '.'
      next[next.length - 1] = { ...next.at(-1), text: next.at(-1).text + marker }
      history = next
      return new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (!rows.lastElementChild.textContent.includes(marker)) return
          const ms = performance.now() - sent
          observer.disconnect()
          clearTimeout(timeout)
          resolve(ms)
        })
        const timeout = setTimeout(() => {
          observer.disconnect()
          reject(Error('Missing streamed text ' + i))
        }, 5000)
        observer.observe(rows, { childList: true, characterData: true, subtree: true })
        const sent = performance.now()
        store.setState({ threads: update(next) })
      })
    }
    const times = []
    for (let i = 0; i < 66; i++) {
      await frame()
      const elapsed = await append(i)
      if (i >= 6) times.push(elapsed)
    }
    await frame()
    await frame()
    if (panel.scrollHeight - panel.clientHeight - panel.scrollTop > 12) throw Error('Chat stopped following the stream')
    panel.scrollTop = 0
    await frame()
    await frame()
    history = history.slice()
    history[0] = { ...history[0], text: 'Earlier message updated' }
    await append(66)
    await frame()
    await frame()
    if (panel.scrollTop > 12 || !rows.firstElementChild.textContent.includes('Earlier message updated')) {
      throw Error('Earlier chat rows are stale or scrolling away failed')
    }
    times.sort((a, b) => a - b)
    const percentile = p => round(times[Math.ceil(p * times.length) - 1])
    return { turns, rows: items.length, mountMs, updates: times.length, medianMs: percentile(0.5), p95Ms: percentile(0.95) }
  } finally {
    store.setState({ threads, providers })
  }
}

export async function measureChat(app) {
  await app.waitFor('window.__foliage.agent.getState().providers && !window.__foliage.agent.getState().statusLoading', 'the chat panel')
  return app.eval('(' + transcript.toString() + ')()', 60_000)
}
