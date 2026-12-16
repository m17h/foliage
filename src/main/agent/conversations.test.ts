import { describe, expect, it, vi } from 'vitest'
import { Conversations, EngineGate, GameLease, engineChanges, engineTargets, SCENE_LOOK } from './conversations'
import type { Together } from './conversations'

const cwd = 'C:/game'
function pair() {
  let time = 1000
  const c = new Conversations(() => time)
  const pass = (ms: number) => { time += ms }
  c.begin('a', { cwd, title: 'Enemies', ask: 'Add a bat that swoops', scene: 'scenes/main.scene.json' })
  pass(1000)
  return { c, pass }
}

describe('conversations know what the others are doing', () => {
  it('says nothing while there is only one', () => {
    const { c } = pair()
    expect(c.brief('a')).toEqual([])
    expect(c.news('a')).toBeNull()
    expect(c.clash('a', ['x.ts'])).toBeNull()
  })

  it('tells a new conversation who works on what, and the running one that it started, its plan and its end, each once', () => {
    const { c, pass } = pair()
    c.setPlan('a', 'behaviors/Bat.ts and the bats in the cave')
    c.follow({ threadId: 'a', type: 'tool-started', toolCallId: '1', name: 'Write', kind: 'edit', title: 'Write behaviors/Bat.ts', input: {} })
    c.touchFiles('a', ['behaviors/Bat.ts'], 'own')
    c.begin('b', { cwd, title: 'Menu', ask: 'Make the title screen prettier' })
    expect(c.brief('b')).toEqual([{ conversation: 'Enemies', state: 'working now', askedTo: 'Add a bat that swoops', plan: 'behaviors/Bat.ts and the bats in the cave', doing: 'Write behaviors/Bat.ts', changedFiles: ['behaviors/Bat.ts'] }])
    expect(c.news('b')).toBeNull()
    expect(c.news('a')).toContain('"Menu" started working: Make the title screen prettier')
    expect(c.news('a')).toBeNull()
    c.setPlan('b', 'ui/title.ui.json only')
    expect(c.news('a')).toContain('"Menu" says: ui/title.ui.json only')
    pass(5000)
    c.touchFiles('b', ['ui/title.ui.json'], 'own')
    c.end('b')
    expect(c.news('a')).toContain('"Menu" finished (Make the title screen prettier); it changed ui/title.ui.json')
    expect(c.news('a')).toBeNull()
    // Started and finished between two steps.
    c.begin('quick', { cwd, title: 'Coins', ask: 'Gold coins' })
    c.touchFiles('quick', ['art/coin.png'], 'own')
    c.end('quick')
    expect(c.news('a')).toContain('"Coins" finished (Gold coins); it changed art/coin.png')
    expect(c.news('a')).toBeNull()
  })

  it('tells the next message what others changed since this conversation’s last reply, and nothing older', () => {
    const { c, pass } = pair()
    c.begin('b', { cwd, title: 'Menu', ask: 'title' })
    c.touchFiles('b', ['old.ts'], 'own')
    pass(10)
    c.end('a')
    pass(10)
    c.touchFiles('b', ['ui/title.ui.json'], 'own')
    c.end('b')
    pass(10)
    c.begin('a', { cwd, title: 'Enemies', ask: 'more' })
    expect(c.brief('a')).toEqual([expect.objectContaining({ conversation: 'Menu', state: 'finished', changedFiles: ['ui/title.ui.json'] })])
  })

  it('never mixes projects', () => {
    const { c } = pair()
    c.begin('z', { cwd: 'C:/other', title: 'Elsewhere', ask: 'x' })
    expect(c.brief('z')).toEqual([])
    expect(c.news('a')).toBeNull()
  })
})

describe('conversations stay out of each other’s way', () => {
  it('holds the first change to a file or object another is working on, once, and lets it through after', () => {
    const { c } = pair()
    c.begin('b', { cwd, title: 'Menu', ask: 'title' })
    c.touchFiles('a', ['behaviors/Bat.ts'], 'own')
    c.touchObjects('a', ['bat-1'])
    expect(c.clash('b', ['other.ts'], ['tree'])).toBeNull()
    expect(c.clash('b', ['behaviors/Bat.ts'])).toContain('"Enemies" is working on behaviors/Bat.ts')
    expect(c.clash('b', ['behaviors/Bat.ts'])).toBeNull()
    expect(c.clash('b', [], ['bat-1'])).toContain('bat-1')
    // Writing the scene's file over another's live scene edits is a clash too.
    expect(c.clash('b', ['scenes/main.scene.json'])).toContain('scenes/main.scene.json')
    // Its own things, and those of one that finished, are no clash.
    expect(c.clash('a', ['behaviors/Bat.ts'])).toBeNull()
    c.touchFiles('a', ['late.ts'], 'own')
    c.end('a')
    expect(c.clash('b', ['late.ts'])).toBeNull()
  })

  it('keeps the open scene open while another works in it, and says when it was changed under this one', () => {
    const { c, pass } = pair()
    c.begin('b', { cwd, title: 'Level 2', ask: 'build it', scene: 'scenes/main.scene.json' })
    expect(c.sceneInUse('b', 'scenes/two.scene.json')).toBeNull()
    c.touchObjects('a', ['bat-1'])
    expect(c.sceneInUse('b', 'scenes/two.scene.json')).toContain('"Enemies" is working in the open scene')
    expect(c.sceneInUse('b', 'scenes/main.scene.json')).toBeNull()
    pass(5)
    c.sceneOpened('a', 'scenes/three.scene.json')
    expect(c.sceneMoved('a')).toBeNull()
    expect(c.sceneMoved('b')).toContain('opened scenes/three.scene.json')
    expect(c.sceneMoved('b')).toBeNull()
  })

  it('names code others are in the middle of, for a failing test', () => {
    const { c } = pair()
    c.begin('b', { cwd, title: 'Menu', ask: 'title' })
    expect(c.unfinishedCode('b')).toBeNull()
    c.touchFiles('a', ['behaviors/Bat.ts', 'art/bat.png'], 'own')
    expect(c.unfinishedCode('b')).toContain('behaviors/Bat.ts')
    expect(c.unfinishedCode('b')).not.toContain('bat.png')
  })

  it('knows when two commands overlapped, so neither claims the files alone', () => {
    const { c, pass } = pair()
    c.begin('b', { cwd, title: 'Menu', ask: 'title' })
    c.commandStarted('a', 'c1')
    pass(10)
    c.commandStarted('b', 'c2')
    expect(c.commandEnded('a', 'c1')).toBe(true)
    expect(c.commandEnded('b', 'c2')).toBe(true)
    pass(10)
    c.commandStarted('a', 'c3')
    expect(c.commandEnded('a', 'c3')).toBe(false)
    const since = 5000
    expect(c.changedByOther('b', 'x.png', since)).toBe(false)
    pass(10_000)
    c.touchFiles('a', ['x.png'], 'own')
    expect(c.changedByOther('b', 'x.png', since)).toBe(true)
    expect(c.changedByOther('a', 'x.png', since)).toBe(false)
  })
})

describe('what an engine call changes', () => {
  it('finds objects and documents, before and after, and nothing for calls that only look', () => {
    expect(engineTargets('scene.updateEntity', { id: 'hero', patch: {} })).toEqual({ files: [], objects: ['hero'] })
    expect(engineTargets('scene.batch', { create: [{ preset: 'box', id: 'n1' }], update: [{ id: 'u1', patch: {} }] }).objects).toEqual(['n1', 'u1'])
    expect(engineTargets('scene.setEnvironment', { environment: {} }).objects).toEqual([SCENE_LOOK])
    expect(engineTargets('pixel.apply', { doc: 'art/hero.pixel.json', ops: [] }).files).toEqual(['art/hero.pixel.json'])
    expect(engineTargets('rig.edit', { character: 'art/hero.rig.json', edit: {} }).files).toEqual(['art/hero.rig.json'])
    expect(engineTargets('scene.getEntities', { ids: ['hero'] })).toEqual({ files: [], objects: [] })
    expect(engineTargets('pixel.preview', { doc: 'art/hero.pixel.json' }).files).toEqual([])
    expect(engineChanges('scene.createEntity', { preset: 'box' }, { entity: { id: 'made' } }).objects).toEqual(['made'])
    expect(engineChanges('scene.batch', {}, { created: [{ id: 'x', name: 'X' }], updated: [] }).objects).toEqual(['x'])
  })
})

describe('the editor and the game are shared by taking turns', () => {
  const signal = () => new AbortController().signal
  const tick = () => new Promise<void>((r) => setImmediate(r))

  it('never overlaps engine calls of two replies, lets one reply’s overlap, first come first served', async () => {
    const gate = new EngineGate()
    const log: string[] = []
    const release: Record<string, () => void> = {}
    const call = (turn: string, name: string) => gate.run(turn, signal(), () => {
      log.push(`+${name}`)
      return new Promise<void>((r) => { release[name] = () => { log.push(`-${name}`); r() } })
    })
    const all = [call('a', 'a1'), call('a', 'a2'), call('b', 'b1'), call('a', 'a3')]
    await tick()
    expect(log).toEqual(['+a1', '+a2'])
    release.a1!()
    await tick()
    expect(log).toEqual(['+a1', '+a2', '-a1'])
    release.a2!()
    await tick()
    expect(log.at(-1)).toBe('+b1')
    release.b1!()
    await tick()
    expect(log.at(-1)).toBe('+a3')
    release.a3!()
    await Promise.all(all)
  })

  it('a stopped reply leaves the line, and a failing call frees the editor', async () => {
    const gate = new EngineGate()
    await expect(gate.run('a', signal(), () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    let done!: () => void
    const first = gate.run('a', signal(), () => new Promise<void>((r) => { done = r }))
    const stop = new AbortController()
    const waiting = gate.run('b', stop.signal, async () => 'never')
    const last = gate.run('c', signal(), async () => 'c')
    stop.abort()
    await expect(waiting).rejects.toThrow('stopped')
    done()
    await first
    expect(await last).toBe('c')
  })

  it('gives the game to one conversation until it stops it, ends, or leaves it alone', async () => {
    vi.useFakeTimers()
    try {
      const game = new GameLease(1000, 5000, 10)
      const who = (id: string) => id.toUpperCase()
      expect(await game.run('a', signal(), who, async () => 'started')).toBe('started')
      const refused = expect(game.run('b', signal(), who, async () => 'x')).rejects.toThrow('"A" is testing the game right now')
      await vi.advanceTimersByTimeAsync(1100)
      await refused
      // It stops the game: the other's turn.
      await game.run('a', signal(), who, async () => undefined, true)
      expect(await game.run('b', signal(), who, async () => 'b')).toBe('b')
      game.release('b')
      expect(await game.run('a', signal(), who, async () => 'a')).toBe('a')
      await vi.advanceTimersByTimeAsync(5000)
      expect(await game.run('b', signal(), who, async () => 'after idle')).toBe('after idle')
    } finally { vi.useRealTimers() }
  })
})

describe('conversations that change the same things are grouped, to be checked together', () => {
  function three() {
    let time = 1000
    const groups: Together[] = []
    const c = new Conversations(() => ++time, (g) => groups.push(g))
    for (const id of ['a', 'b', 'c']) c.begin(id, { cwd, title: id.toUpperCase(), ask: id, scene: 'scenes/main.scene.json' })
    return { c, groups, ids: () => groups.at(-1)?.members.map((m) => m.id).sort() }
  }

  it('groups two, takes in a third, and joins groups that meet', () => {
    const { c, groups, ids } = three()
    c.touchFiles('a', ['Bat.ts'], 'own')
    c.touchObjects('b', ['hero'])
    expect(groups).toEqual([])
    c.touchFiles('b', ['Bat.ts'], 'own')
    expect(groups).toEqual([{ id: expect.any(String), members: expect.arrayContaining([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }]), things: ['Bat.ts'] }])
    // The same again is no news.
    c.touchFiles('a', ['Bat.ts'], 'own')
    expect(groups).toHaveLength(1)
    c.touchObjects('c', ['hero'])
    expect(ids()).toEqual(['a', 'b', 'c'])
    expect(groups.at(-1)).toMatchObject({ id: groups[0]!.id, things: ['Bat.ts', 'hero'] })
    // Two groups that meet become one.
    c.begin('d', { cwd, title: 'D', ask: 'd' })
    c.begin('e', { cwd, title: 'E', ask: 'e' })
    c.touchFiles('d', ['x.ts'], 'own')
    c.touchFiles('e', ['x.ts'], 'own')
    expect(ids()).toEqual(['d', 'e'])
    c.touchFiles('e', ['Bat.ts'], 'own')
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('working in the same scene is not sharing; writing its file over the other’s edits is', () => {
    const { c, groups } = three()
    c.touchObjects('a', ['tree'])
    c.touchObjects('b', ['rock'])
    expect(groups).toEqual([])
    c.touchFiles('b', ['scenes/main.scene.json'], 'own')
    expect(groups).toHaveLength(1)
  })

  it('ignores files two commands at once may have changed, replies that did not overlap, and checks', () => {
    const { c, groups } = three()
    c.touchFiles('a', ['art/x.png'], 'unsure')
    c.touchFiles('b', ['art/x.png'], 'unsure')
    c.touchFiles('a', ['done.ts'], 'own')
    c.end('a')
    c.begin('later', { cwd, title: 'Later', ask: 'l' })
    c.touchFiles('later', ['done.ts'], 'own')
    c.begin('check', { cwd, title: 'Check', ask: '', review: true })
    c.touchFiles('b', ['b.ts'], 'own')
    c.touchFiles('check', ['b.ts'], 'own')
    expect(groups).toEqual([])
    // One that finished while the other still worked did overlap.
    c.touchFiles('c', ['done.ts'], 'own')
    expect(groups).toHaveLength(1)
  })
})

describe('the user’s own changes and messages between conversations', () => {
  it('tells what the user changed by hand at the next step, and holds a change to the same thing until then', () => {
    const { c } = pair()
    c.userChanged('a', ['Hero (hero-1): moved to [3, 0, 0]'])
    expect(c.clash('a', [], ['other'])).toBeNull()
    expect(c.clash('a', [], ['hero-1'])).toContain('moved to [3, 0, 0]')
    expect(c.clash('a', [], ['hero-1'])).toBeNull()
    c.userChanged('a', ['art/hero.pixel.json: Draw ×3'])
    expect(c.news('a')).toContain('art/hero.pixel.json: Draw ×3')
    expect(c.news('a')).toBeNull()
    // Not heard before the reply ended: kept for the next message.
    c.userChanged('a', ['Tree (t): deleted'])
    c.end('a')
    c.begin('a', { cwd, title: 'Enemies', ask: 'more' })
    expect(c.leftover('a')).toEqual(['Tree (t): deleted'])
    expect(c.leftover('a')).toEqual([])
  })

  it('tells a sub-agent what the user changed without keeping it from the conversation itself', () => {
    const { c } = pair()
    c.userChanged('a', ['Door (door-1): recolored'])
    expect(c.clash('a', [], ['door-1'], 'helper-1')).toContain('recolored')
    expect(c.clash('a', [], ['door-1'], 'helper-1')).toBeNull()
    expect(c.clash('a', [], ['door-1'], 'helper-2')).toContain('recolored')
    expect(c.clash('a', [], ['door-1'])).toContain('recolored')
    expect(c.news('a')).toBeNull()
  })

  it('finds the conversation a message is for by its name, a working one first', () => {
    const { c } = pair()
    c.begin('b', { cwd, title: 'Make the title screen prettier and…', ask: 'x' })
    expect(c.find('b', '“Enemies”')).toEqual({ id: 'a', title: 'Enemies', working: true })
    expect(c.find('a', 'Make the title screen')?.id).toBe('b')
    expect(c.find('a', 'Mak')).toBeNull()
    expect(c.find('a', 'Make the title screen prettier and add a moon behind it')?.id).toBe('b')
    expect(c.find('a', 'Make the title screen prettier and…')?.id).toBe('b')
    expect(c.find('a', 'Enemies')).toBeNull()
  })
})
