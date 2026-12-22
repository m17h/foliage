// Photographs each element of print.html (run through the screenshot tool, see art/how-it-is-made.md).
await page.evaluate(() => document.fonts.ready)
const root = '' // the game's folder, ending in a slash
const out = { notebook: 'art/textures/', mug: 'art/textures/', spine1: 'art/textures/', spine2: 'art/textures/', spine3: 'art/textures/', sticky: 'assets/ui/', ruler: 'assets/ui/', env: 'assets/ui/', paper: 'assets/ui/', logo: 'assets/ui/' }
for (const [id, dir] of Object.entries(out)) await page.locator('#' + id).screenshot({ path: root + dir + id + '.png', omitBackground: true })
