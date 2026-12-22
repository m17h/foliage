#!/usr/bin/env node
/**
 * One page with the pictures of every game of a round, for a person to look through:
 *   node scripts/game-builds/page.mjs        ->  <round>/Look here.html (one file, no sound, works offline)
 *
 * A game is shown once its records/<id>/words.json says what it is, in plain words:
 *   { "title", "about", "verdict", "pictures": [["1-start", "What this shows"], ...], "earlier"?: true }
 * "earlier" marks a try that was built again: it is folded away under the newer one.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildOf, durable, picturesDir, PROMPTS, readRecord, recordDir } from './lib.mjs'

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const games = PROMPTS.flatMap((p) => Array.from({ length: 9 }, (_, i) => buildOf(`${p.id}-${i + 1}`))).filter((b) => existsSync(join(recordDir(b), 'words.json')))
  .map((b) => ({ b, words: JSON.parse(readFileSync(join(recordDir(b), 'words.json'), 'utf8')), minutes: Math.round((readRecord(b)?.turn?.wallMs ?? 0) / 60_000) }))
const pictures = ({ b, words }) => words.pictures.map(([name, caption]) => `<figure><img loading="lazy" alt="${esc(caption)}" src="data:image/jpeg;base64,${readFileSync(join(picturesDir(b), `${name}.jpg`)).toString('base64')}"><figcaption>${esc(caption)}</figcaption></figure>`).join('\n')
const body = PROMPTS.map((p) => {
  const all = games.filter((g) => g.b.prompt.id === p.id)
  const now = all.find((g) => !g.words.earlier)
  if (!now) return ''
  return `<section><h2>${esc(now.words.title)}</h2>
<blockquote>${esc(p.text)}</blockquote>
<p>${esc(now.words.about)}</p>
<div class="pictures">${pictures(now)}</div>
<p><b>Honest verdict:</b> ${esc(now.words.verdict)} <span class="small">Made in ${now.minutes} minutes from that one message.</span></p>
${all.filter((g) => g.words.earlier).map((g) => `<details><summary>The first try, before the instructions were improved</summary><p>${esc(g.words.verdict)}</p><div class="pictures">${pictures(g)}</div></details>`).join('')}</section>`
}).join('\n')
writeFileSync(join(durable, 'Look here.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Games made with the new instructions</title>
<style>
:root{color-scheme:light dark;--bg:#f7f6f2;--ink:#22241f;--soft:#666a60;--line:#d9d7ce}
@media(prefers-color-scheme:dark){:root{--bg:#171916;--ink:#eceae2;--soft:#a3a69b;--line:#363a33}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 system-ui,sans-serif}
main{max-width:1500px;margin:auto;padding:40px 24px 80px}
h1{font-size:34px;margin:0 0 8px}h2{font-size:26px;margin:0 0 8px}p{max-width:75ch}
section{border-top:1px solid var(--line);padding:36px 0 12px}
blockquote{margin:0 0 14px;padding-left:14px;border-left:3px solid var(--line);color:var(--soft);max-width:80ch}
.pictures{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(620px,100%),1fr));gap:18px;margin:18px 0}
figure{margin:0}img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;border-radius:6px;cursor:zoom-in}
figcaption,.small{color:var(--soft);font-size:15px}figcaption{margin-top:6px}summary{cursor:pointer;padding:8px 0}
dialog{border:0;padding:0;background:none;max-width:100vw;max-height:100vh}dialog img{width:min(100vw,177vh);cursor:zoom-out;border-radius:0}dialog::backdrop{background:#000d}
</style>
<main><h1>Games made with the new instructions</h1>
<p>Each game was made in Foliage from one message, with nothing said afterwards. The message is quoted above the pictures. Click a picture to see it large.</p>
${body}</main><dialog><img alt=""></dialog>
<script>const d=document.querySelector('dialog');addEventListener('click',e=>{if(d.open)d.close();else if(e.target.matches('figure img')){d.firstChild.src=e.target.src;d.showModal()}})</script></html>`)
console.log(`${games.length} game(s): ${join(durable, 'Look here.html')}`)
