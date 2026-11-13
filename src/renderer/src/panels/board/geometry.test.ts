import { describe, expect, it } from 'vitest'
import { CARD_HEIGHT, CARD_WIDTH } from '@shared/board-layout'
import { arrowSides, fitRect, neighborCard, routeArrows, toBoard, toScreen, zoomAt } from './geometry'

const rect = (x: number, y: number) => ({ x, y, w: CARD_WIDTH, h: CARD_HEIGHT })

describe('board camera', () => {
  it('converts between screen and board and zooms around the cursor', () => {
    const camera = { x: 100, y: 50, zoom: 2 }
    expect(toScreen(camera, toBoard(camera, [300, 200]))).toEqual([300, 200])
    const zoomed = zoomAt(camera, 1.5, [300, 200])
    expect(toBoard(zoomed, [300, 200])).toEqual(toBoard(camera, [300, 200]))
    expect(zoomAt(camera, 100, [0, 0]).zoom).toBe(2.5)
  })

  it('fits content in view without zooming past 100% by default', () => {
    const camera = fitRect({ x: 0, y: 0, w: 200, h: 100 }, { w: 1000, h: 800 })
    expect(camera.zoom).toBe(1)
    expect(toScreen(camera, [100, 50])).toEqual([500, 400])
    expect(fitRect({ x: 0, y: 0, w: 8000, h: 100 }, { w: 1000, h: 800 }).zoom).toBeLessThan(0.15 + 1e-9)
  })
})

describe('arrow routing', () => {
  it('leaves from the side facing the target and enters the opposite side', () => {
    expect(arrowSides(rect(0, 0), rect(400, 0), 'right')).toEqual({ fromSide: 'right', toSide: 'left' })
    expect(arrowSides(rect(400, 0), rect(0, 0), 'right')).toEqual({ fromSide: 'left', toSide: 'right' })
    expect(arrowSides(rect(0, 0), rect(0, 300), 'right')).toEqual({ fromSide: 'bottom', toSide: 'top' })
    // Diagonal: the board's flow direction wins.
    expect(arrowSides(rect(0, 0), rect(360, 220), 'right').fromSide).toBe('right')
    expect(arrowSides(rect(0, 0), rect(300, 260), 'down').fromSide).toBe('bottom')
    // From the end of one row back to the start of the next: leave downwards, like a line break.
    expect(arrowSides(rect(4000, 0), rect(0, 300), 'right')).toEqual({ fromSide: 'bottom', toSide: 'top' })
  })

  it('spreads branches along the side in the order of their targets and ends on the card edge', () => {
    const positions = { a: [0, 150] as [number, number], b: [400, 0] as [number, number], c: [400, 300] as [number, number] }
    const routes = routeArrows([{ from: 'a', to: 'c' }, { from: 'a', to: 'b' }], positions, 'right')
    const toB = routes.get('a\u0000b')!
    const toC = routes.get('a\u0000c')!
    expect(toB.start[0]).toBe(CARD_WIDTH)
    expect(toB.start[1]).toBeLessThan(toC.start[1])
    expect(toB.end).toEqual([400, CARD_HEIGHT / 2])
    expect(toB.path.startsWith('M240 ')).toBe(true)
    expect(toB.head.startsWith('M400 60')).toBe(true)
  })

  it('finds the nearest card in a direction', () => {
    const positions = { a: [0, 0] as [number, number], b: [400, 10] as [number, number], c: [400, 600] as [number, number], d: [-400, 0] as [number, number] }
    expect(neighborCard(positions, 'a', 'right')).toBe('b')
    expect(neighborCard(positions, 'a', 'left')).toBe('d')
    expect(neighborCard(positions, 'a', 'down')).toBe('c')
    expect(neighborCard(positions, 'a', 'up')).toBeNull()
  })
})
