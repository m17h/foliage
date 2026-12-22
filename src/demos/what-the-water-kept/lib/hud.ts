import type { Game } from 'engine'

/** What the painted parts of the HUD show. Where they sit, how big they are and their words: ui/hud.ui.json. */
export interface HudFacts {
  air(): { share: number; low: boolean; filling: boolean; hurt: number }
  /** The address of each keepsake's picture, and whether it is still below, in the claw or on deck. */
  keepsakes(): { picture: string; place: 'below' | 'claw' | 'deck' }[]
  towLines(): { left: number; of: number }
}

/** Calls `draw` every frame until the screen is taken down. */
function eachFrame(draw: () => void) {
  let live = true
  const tick = () => {
    if (!live) return
    draw()
    requestAnimationFrame(tick)
  }
  tick()
  return () => {
    live = false
  }
}

/** Registers the pictures of the HUD: the "widget" parts of ui/hud.ui.json. */
export function paintHud(game: Game, facts: HudFacts) {
  const brush = `background:url(${game.url('assets/art/ui/brush.webp')}) center/100% 100% no-repeat`

  // The gauge: a brass dial whose needle trembles when the air runs low.
  game.screens.widget('air-dial', (el) => {
    const layer = 'position:absolute;inset:0;width:100%'
    el.innerHTML = `<div style="position:relative;width:100%;aspect-ratio:1"><img src="${game.url('assets/art/ui/dial.webp')}" style="${layer}"><img src="${game.url('assets/art/ui/needle.webp')}" style="${layer}"></div>`
    const dial = el.firstElementChild as HTMLElement
    const needle = dial.children[1] as HTMLElement
    let shown = 1
    return eachFrame(() => {
      const air = facts.air()
      const t = game.time.elapsed
      const worried = air.low && !air.filling
      shown += (air.share - shown) * 0.12
      needle.style.transform = `rotate(${144 + shown * 252 + (worried ? Math.sin(t * 40) * 1.6 : 0)}deg)`
      const jolt = air.hurt * 5
      const beat = worried ? 1.04 + Math.sin(t * 7) * 0.04 : 1
      dial.style.transform = `translate(${Math.sin(t * 70) * jolt}px, ${Math.cos(t * 60) * jolt}px) scale(${beat})`
      dial.style.filter = worried
        ? `drop-shadow(0 0 ${10 + Math.sin(t * 7) * 8}px #ff6a3c)`
        : air.filling && air.share < 0.99
          ? 'drop-shadow(0 0 12px #a6efd2)'
          : 'none'
    })
  })

  // Words on a stroke of dark paint: the depth and the tips. They hide when there is nothing to say.
  game.screens.widget('painted-words', (el, node, ctx) => {
    const side = node.props.side === 'left' ? 'flex-start' : 'center'
    el.innerHTML = `<div style="display:flex;justify-content:${side}"><div style="${brush};padding:.42em 1.6em .5em;text-align:center;line-height:1.2;transition:opacity .35s;text-wrap:balance"></div></div>`
    const box = el.firstElementChild!.firstElementChild as HTMLElement
    const path = typeof node.props.shows === 'string' ? node.props.shows : ''
    let was: string | null = null
    return eachFrame(() => {
      const words = path ? String(ctx.read(path) ?? '') : node.text
      if (words === was) return
      was = words
      box.style.opacity = words ? '1' : '0'
      if (words) box.textContent = words
    })
  })

  // The seven keepsakes: dark while they are below, bright in the claw and once aboard.
  game.screens.widget('keepsake-list', (el) => {
    el.innerHTML = `<div style="${brush};display:flex;gap:.3em;align-items:center;justify-content:center;padding:.5em 1.7em .6em"></div>`
    const row = el.firstElementChild as HTMLElement
    const looks = {
      below: 'filter:brightness(.95) saturate(.15) opacity(.5)',
      claw: 'filter:drop-shadow(0 0 8px #ffce70);transform:scale(1.25)',
      deck: 'filter:drop-shadow(0 0 5px #f0a83e88)',
    }
    let was = ''
    return eachFrame(() => {
      // In a narrow window the list gives way to the gauges on the other side.
      const em = parseFloat(getComputedStyle(el.parentElement ?? el).fontSize) || 16
      const room = game.ui.clientWidth / em - 17.5
      el.style.zoom = String(Math.min(1, Math.max(0.5, room / 21)))
      const list = facts.keepsakes()
      const now = list.map((k) => k.place).join()
      if (now === was) return
      was = now
      row.innerHTML = list
        .map((k) => `<img src="${k.picture}" style="height:2.5em;width:2.3em;object-fit:contain;transition:all .4s;${looks[k.place]}">`)
        .join('')
    })
  })

  // How often the Halcyon can still haul her up.
  game.screens.widget('tow-lines', (el) => {
    let was = ''
    return eachFrame(() => {
      const { left, of } = facts.towLines()
      if (`${left}/${of}` === was) return
      was = `${left}/${of}`
      const hooks = Array.from(
        { length: of },
        (_, i) => `<img src="${game.url('assets/art/boat/hook.webp')}" style="height:1.7em;${i < left ? '' : 'filter:brightness(0) opacity(.45)'}">`,
      )
      el.innerHTML = `<div style="${brush};display:flex;gap:.15em;justify-content:center;padding:.4em 1em .45em">${hooks.join('')}</div>`
    })
  })

  // A letter on paper, sliding up when a keepsake comes aboard.
  game.screens.widget('letter', (el) => {
    el.innerHTML = `<div style="position:relative;opacity:0;transition:all .7s cubic-bezier(.2,.9,.3,1)"><img src="${game.url('assets/art/ui/letter.webp')}" style="display:block;width:100%"><div style="position:absolute;inset:12% 7% 16% 7%;display:flex;flex-direction:column;justify-content:center;text-align:center;color:#33262a;text-shadow:none"><div style="font-size:1.12em;line-height:1.25;text-wrap:balance"></div><div style="font-size:.92em;margin-top:.45em;color:#8a4a2a"></div></div></div>`
    const paper = el.firstElementChild as HTMLElement
    const [words, from] = Array.from(paper.children[1]!.children) as HTMLElement[]
    let was: unknown
    return eachFrame(() => {
      const letter = game.screens.data.get<{ text: string; from: string } | null>('letter', null)
      if (letter === was) return
      was = letter
      paper.style.opacity = letter ? '1' : '0'
      paper.style.transform = `translateY(${letter ? 0 : 30}px) rotate(-.6deg)`
      if (!letter) return
      words!.textContent = letter.text
      from!.textContent = letter.from
    })
  })
}
