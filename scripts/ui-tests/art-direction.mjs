import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, newProject, settledShot, waitForEditor } from './scenarios.mjs'

export const artDirectionScenario = {
  name: 'Art direction survives reopening, a competing edit and pixel style overrides',
  async run(t) {
    const { app } = t
    const folder = await newProject(t, '2d')
    const file = join(folder, 'art/game.artdirection.json')
    const palette = join(folder, 'art/palette.json')
    const colors = readFileSync(palette, 'utf8')
    const saved = () => JSON.parse(readFileSync(file, 'utf8'))
    const ui = '[data-testid=art-direction]'
    const lighting = '[data-testid=direction-lighting]'
    const open = async () => {
      await app.click({ text: 'View', selector: 'nav button' })
      await app.click({ text: 'Art direction', selector: '[role=menuitem]' })
      await app.waitFor("document.querySelector('" + lighting + "')", 'the art guide to load')
    }
    const closed = () => app.waitFor("!document.querySelector('" + ui + "')", 'the art guide to close')
    const tool = async (name, params) => {
      const reply = await app.call('tool:' + name, params)
      expect(reply && !reply.isError, name + ' failed · ' + reply?.text)
      return reply.text
    }
    await open()
    await app.click('[aria-label="Default pixel style"]')
    await app.click({ text: 'Four-tone handheld', selector: '[role=option]' })
    await app.click(lighting)
    await app.type('Pale moonlight from the left')
    await app.click('[data-testid=direction-architecture]')
    await app.type('Copper roofs and round windows')
    await settledShot(app, 'guide')
    await app.click({ text: 'Changes', selector: ui + ' [role=tab]' })
    await app.waitFor("document.querySelector('[data-guide-change=lighting]')?.innerText.includes('Pale moonlight')", 'the unsaved lighting preview')
    expect(!existsSync(file), 'Preview wrote a guide.')
    await app.click('[data-testid=direction-save]')
    await closed()
    expect(saved().style === 'handheld' && saved().lighting.includes('moonlight'), 'The guide failed to save.')
    await app.eval('window.__foliage.project.getState().close()', 30_000)
    await app.waitFor('!window.__foliage.project.getState().project', 'the project to close')
    await app.eval('window.__foliageOpenProject(' + JSON.stringify(folder) + ')', 60_000)
    await waitForEditor(t)

    await app.click("button[aria-label='Add object']")
    await app.click({ text: 'New pixel art', selector: '[role=menuitem]' })
    await app.waitFor("document.querySelector('[data-testid=direction-suggestion]')?.innerText.includes('From Art direction')", 'the game style to be recommended')
    await app.click('[aria-label="Style or palette"]')
    await app.click({ text: 'Bright 16-bit', selector: '[role=option]' })
    await app.waitFor("document.querySelector('[data-testid=direction-suggestion]')?.innerText.includes('Override')", 'a one-picture override')
    await app.click({ text: 'Cancel', selector: '[role=dialog] button' })
    await app.waitFor("!document.querySelector('[role=dialog]')", 'the new picture dialog to close')
    expect(saved().style === 'handheld', 'The override changed the project style.')

    const doc = 'art/frog.pixel.json'
    await tool('pixel_create', { path: doc, width: 16, height: 16 })
    await tool('pixel_draw', { doc, ops: [
      { op: 'rect', x: 3, y: 6, w: 10, h: 6, color: 3 },
      { op: 'rect', x: 4, y: 4, w: 3, h: 4, color: 3 },
      { op: 'rect', x: 9, y: 4, w: 3, h: 4, color: 3 },
      { op: 'rect', x: 5, y: 5, w: 1, h: 2, color: 1 },
      { op: 'rect', x: 10, y: 5, w: 1, h: 2, color: 1 },
      { op: 'rect', x: 6, y: 9, w: 4, h: 1, color: 1 },
      { op: 'rect', x: 2, y: 11, w: 3, h: 2, color: 2 },
      { op: 'rect', x: 11, y: 11, w: 3, h: 2, color: 2 },
    ] })
    const report = await tool('pixel_view', { doc, mode: 'info' })
    expect(report.includes('Palette matches') && report.includes('Scale matches'), 'The AI picture ignored the saved style · ' + report)
    await tool('set_environment', { environment: { artDirection: { style: 'modern-indie', preview: true } } })
    expect(saved().style === 'handheld', 'An AI preview changed the guide.')
    await open()
    await app.click({ text: 'Check art', selector: ui + ' [role=tab]' })
    await app.waitFor("document.querySelector('[data-testid=direction-check]')?.innerText.includes('Palette matches')", 'the picture to match')
    await settledShot(app, 'check')
    await app.click({ text: 'Guide', selector: ui + ' [role=tab]' })
    await app.click(lighting)
    await app.key('a', ['control'])
    await app.type('Warm evening')
    await tool('set_environment', { environment: { artDirection: { lighting: 'Cold morning', animation: 'Slow blinks' } } })
    await app.click('[data-testid=direction-save]')
    await app.waitFor("document.querySelector('[data-guide-change=lighting]')?.innerText.includes('Cold morning')", 'the competing edit to be shown')
    await settledShot(app, 'conflict')
    await app.click({ text: 'Keep draft', selector: ui + ' button' })
    await app.click('[data-testid=direction-save]')
    await closed()
    expect(saved().lighting === 'Warm evening' && saved().animation === 'Slow blinks' && saved().architecture.includes('Copper'), 'Saving lost hand or AI edits.')
    expect(readFileSync(palette, 'utf8') === colors, 'An art direction edit changed the game palette.')
  },
}
