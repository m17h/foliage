/**
 * The three files of a Windows release: the installer, its .blockmap (lets an
 * update download only what changed) and latest.yml (tells installed copies
 * which version is newest, with the installer's size and checksum).
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { load } from 'js-yaml'

export const installerName = (version) => `Foliage-Setup-${version}.exe`

export async function hashFile(file, algorithm, encoding) {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk)
  return hash.digest(encoding)
}

/** The release files in `dir` and everything wrong with them (`problems` empty: good). */
export async function checkReleaseFiles(dir, version) {
  const installer = join(dir, installerName(version))
  const blockmap = `${installer}.blockmap`
  const yml = join(dir, 'latest.yml')
  const files = [installer, blockmap, yml]
  const problems = files.filter((file) => !existsSync(file)).map((file) => `${basename(file)} is missing`)
  if (problems.length) return { installer, files, problems }

  const size = statSync(installer).size
  const sha512 = await hashFile(installer, 'sha512', 'base64')
  const info = load(readFileSync(yml, 'utf8')) ?? {}
  const entry = info.files?.[0] ?? {}
  const expect = (what, found, wanted) => {
    if (found !== wanted) problems.push(`latest.yml has ${what} ${JSON.stringify(found)}, expected ${JSON.stringify(wanted)}`)
  }
  expect('version', info.version, version)
  expect('files', info.files?.length, 1)
  expect('file name', entry.url, basename(installer))
  expect('path', info.path, basename(installer))
  expect('size', entry.size, size)
  expect('sha512', entry.sha512, sha512)
  expect('sha512 (top level)', info.sha512, sha512)
  // GitHub renames uploads with other characters in their name, and then latest.yml would point nowhere.
  for (const file of files) if (!/^[A-Za-z0-9._-]+$/.test(basename(file))) problems.push(`GitHub would rename ${basename(file)}`)
  if (!statSync(blockmap).size) problems.push(`${basename(blockmap)} is empty`)
  return { installer, files, problems, size }
}
