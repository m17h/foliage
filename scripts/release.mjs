#!/usr/bin/env node
/**
 * Publishes the version in package.json as a release on GitHub (Windows). From
 * that moment every installed Foliage offers it as an update.
 *
 *   npm run release -- --notes <file>               builds the installer, then publishes
 *   npm run release -- --notes <file> --use-built   publishes the installer in release/<version>/
 *   npm run release -- --notes <file> --dry-run     everything up to uploading
 *
 * `--notes`: a Markdown file with what is new (people read it under "What's new").
 *
 * Refuses unless everything is committed and pushed (HEAD is origin/main), the
 * version is new, and `gh` is signed in with write access. The files are
 * uploaded to a draft, which nobody else sees; only when GitHub has all of
 * them, complete, is the draft published as the latest release.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatBytes } from './lib/housekeeping.mjs'
import { checkReleaseFiles, hashFile } from './lib/release-files.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const tag = `v${version}`
const out = join(root, 'release', version)

function stop(message) {
  console.error(`\n${message}`)
  process.exit(1)
}
function run(program, args, { input, allowFail = false } = {}) {
  const result = spawnSync(program, args, { cwd: root, encoding: 'utf8', input, windowsHide: true, maxBuffer: 64 << 20 })
  if (allowFail) return result.status === 0 ? result.stdout.trim() : null
  if (result.status !== 0) stop(`${program} ${args.slice(0, 3).join(' ')} failed: ${(result.stderr || result.error?.message || '').trim()}`)
  return result.stdout.trim()
}
const git = (...args) => run('git', args)
const ok = (text) => console.log(`✓ ${text}`)

// --- arguments ------------------------------------------------------------------------------------
const args = process.argv.slice(2)
const take = (flag) => args.includes(flag) && Boolean(args.splice(args.indexOf(flag), 1))
const dryRun = take('--dry-run')
const useBuilt = take('--use-built')
const at = args.indexOf('--notes')
const [, notesFile] = at < 0 ? [] : args.splice(at, 2)
if (args.length || !notesFile) stop('Usage: npm run release -- --notes <file> [--use-built] [--dry-run]')
const notes = existsSync(notesFile) && statSync(notesFile).isFile() ? resolve(notesFile) : stop(`There is no file ${notesFile}.`)
if (!readFileSync(notes, 'utf8').trim()) stop(`${notesFile} is empty. Say what is new in this version.`)
if (process.platform !== 'win32') stop('The Windows installer is built on Windows.')

// --- may this be released? ------------------------------------------------------------------------
// src/shared/updates.ts is where installed copies look.
const [, owner, name] = /RELEASES = \{ owner: '([^']+)', repo: '([^']+)' \}/.exec(readFileSync(join(root, 'src', 'shared', 'updates.ts'), 'utf8')) ?? stop('RELEASES is not in src/shared/updates.ts.')
const repo = `${owner}/${name}`
const numbers = /^(\d+)\.(\d+)\.(\d+)$/
if (!numbers.test(version)) stop(`The version in package.json is ${version}. Releases are three numbers, such as 1.2.3.`)

/** Run again before publishing: a build takes a minute, and this folder may have changed meanwhile. */
function requirePushed() {
  const changes = git('status', '--porcelain')
  if (changes) stop(`There are changes that are not committed:\n${changes.split('\n').slice(0, 15).join('\n')}`)
  git('fetch', '--quiet', 'origin', 'main')
  const [head, main] = [git('rev-parse', 'HEAD'), git('rev-parse', 'origin/main')]
  if (head !== main) stop(`This commit (${head.slice(0, 7)}) is not origin/main (${main.slice(0, 7)}). Push it, or pull, first.`)
  return head
}
const commit = requirePushed()
ok(`Everything is committed and pushed (${commit.slice(0, 7)})`)

if (run('gh', ['auth', 'status', '--hostname', 'github.com'], { allowFail: true }) === null) stop('The GitHub program (gh) is not signed in, or not installed. Run: gh auth login')
const api = (path, ...more) => JSON.parse(run('gh', ['api', `repos/${repo}${path}`, ...more]))
if (!api('').permissions?.push) stop(`The account gh is signed in with cannot publish in ${repo}.`)
// Drafts are in this list too.
const releases = api('/releases?per_page=100')
const same = releases.find((release) => release.tag_name === tag)
if (same?.draft) stop(`There is an unfinished draft of ${tag}, probably from a release that failed. Remove it first: gh release delete ${tag} --repo ${repo} --yes`)
if (same) stop(`${tag} is already released. Raise the version in package.json first.`)
if (git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`)) stop(`The tag ${tag} exists already. Raise the version in package.json, or delete the tag.`)
const order = (v) => numbers.exec(v.replace(/^v/, ''))?.slice(1).reduce((sum, n) => sum * 100_000 + Number(n), 0) ?? 0
const newest = releases.filter((release) => !release.draft && !release.prerelease).sort((a, b) => order(b.tag_name) - order(a.tag_name))[0]
if (newest && order(newest.tag_name) >= order(version)) stop(`${newest.tag_name} is released already, and ${version} is not newer. Nobody would be offered it.`)
ok(`${tag} is new in ${repo}${newest ? ` (now: ${newest.tag_name})` : ' (the first release)'}`)

// --- the files ------------------------------------------------------------------------------------
if (!useBuilt) {
  const built = spawnSync(process.execPath, [join(root, 'scripts', 'dist.mjs')], { cwd: root, stdio: 'inherit' })
  if (built.status !== 0) stop('The installer could not be built.')
}
const from = existsSync(join(out, 'built-from.json')) ? JSON.parse(readFileSync(join(out, 'built-from.json'), 'utf8')) : null
if (from?.commit !== commit || !from.clean) stop(`The installer in release/${version}/ was not built from this commit${from?.commit === commit ? ' alone (there were other changes)' : ''}. Run again without --use-built.`)
const { files, problems, size } = await checkReleaseFiles(out, version)
if (problems.length) stop(`The files in release/${version}/ are not right:\n- ${problems.join('\n- ')}`)
ok(`${basename(files[0])} (${formatBytes(size)}) fits its latest.yml`)

const title = `Foliage ${version}`
if (dryRun) {
  console.log(`\nDry run: nothing was uploaded. The release "${title}" would be ${tag} at ${commit.slice(0, 7)} in ${repo}, with:`)
  for (const file of files) console.log(`  ${basename(file)}  ${statSync(file).size} bytes`)
  console.log(`\n${readFileSync(notes, 'utf8').trim()}`)
  process.exit(0)
}

// --- upload to a draft, check, publish ------------------------------------------------------------
requirePushed()
const abandon = (why) => stop(`${why}\nNothing was published. Remove the draft before trying again: gh release delete ${tag} --repo ${repo} --yes`)
const draft = api('/releases', '-X', 'POST', '-f', `tag_name=${tag}`, '-f', `target_commitish=${commit}`, '-f', `name=${title}`, '-F', `body=@${notes}`, '-F', 'draft=true')
console.log('Uploading...')
for (const file of files) {
  if (run('gh', ['release', 'upload', tag, file, '--repo', repo], { allowFail: true }) === null) abandon(`${basename(file)} could not be uploaded.`)
}
const uploaded = api(`/releases/${draft.id}`).assets
for (const file of files) {
  const asset = uploaded.find((a) => a.name === basename(file))
  if (!asset) abandon(`${basename(file)} is not in the draft (GitHub has: ${uploaded.map((a) => a.name).join(', ') || 'nothing'}).`)
  if (asset.state !== 'uploaded' || asset.size !== statSync(file).size) abandon(`${asset.name} is incomplete on GitHub (${asset.size} of ${statSync(file).size} bytes).`)
  if (asset.digest && asset.digest !== `sha256:${await hashFile(file, 'sha256', 'hex')}`) abandon(`${asset.name} arrived damaged on GitHub.`)
}
ok(`GitHub has all ${files.length} files, complete`)
const published = api(`/releases/${draft.id}`, '-X', 'PATCH', '-F', 'draft=false', '-f', 'make_latest=true')
ok(`Published: ${published.html_url}`)

// What an installed Foliage reads. GitHub can need a moment.
const wanted = readFileSync(files[2], 'utf8')
for (let attempt = 0; ; attempt++) {
  const found = await fetch(`https://github.com/${repo}/releases/latest/download/latest.yml`).then((r) => (r.ok ? r.text() : null)).catch(() => null)
  if (found === wanted) break
  if (attempt === 12) stop(`The release is out, but ${repo}'s latest release does not give this version's latest.yml yet. Check the release page.`)
  await new Promise((r) => setTimeout(r, 5000))
}
ok(`Installed copies are now offered ${version}`)
