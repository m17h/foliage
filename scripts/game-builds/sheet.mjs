#!/usr/bin/env node
/** A contact sheet of a build's pictures for a quick look: node scripts/game-builds/sheet.mjs farm-1 out.jpg [name,name] [columns] */
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildOf, picturesDir } from './lib.mjs'

const { chromium } = createRequire(join(homedir(), '.claude', 'tools', 'screenshot', 'shot.mjs'))('playwright-core')
const [id, out, names = '', columns = '2'] = process.argv.slice(2)
const dir = picturesDir(buildOf(id))
const files = readdirSync(dir).filter((f) => f.endsWith('.jpg') && (!names || names.split(',').includes(f.slice(0, -4)))).sort()
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' })
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 800 } })
  await page.setContent(`<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(${columns},1fr);gap:6px;font:16px sans-serif;color:#fff">${files.map((f) => `<div>${f.slice(0, -4)}<img style="width:100%;display:block" src="data:image/jpeg;base64,${readFileSync(join(dir, f)).toString('base64')}"></div>`).join('')}</body>`)
  await page.screenshot({ path: out, type: 'jpeg', quality: 88, fullPage: true })
} finally { await browser.close() }
