/**
 * Opt in with FOLIAGE_WEB_E2E=<absolute path to Playwright>. See docs/WEB-EXPORT.md.
 * Use the real Web-only export and hand the browser check only its sendable ZIP.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { it } from 'vitest'
import { demoInfo } from '@shared/demos'
import { PROJECT_MANIFEST_FILE } from '@shared/project'
import { repoLayout } from '../game/engine-paths'
import { PackStore } from '../motion/packs'
import { buildDemoFiles } from '../project/templates'
import { exportGame } from './run'

const repo = resolve(import.meta.dirname, '../../..')
const demos = ['honeybell-farm', 'kitepost', 'tidechime'] as const

it.skipIf(!process.env.FOLIAGE_WEB_E2E).each(demos)('plays %s from a hosted Web ZIP', async (demo) => {
  const work = mkdtempSync(join(tmpdir(), 'foliage-web-'))
  try {
    const project = join(work, 'project')
    const name = demoInfo(demo).title
    for (const [path, data] of buildDemoFiles(name, demo)) {
      mkdirSync(dirname(join(project, path)), { recursive: true })
      writeFileSync(join(project, path), data)
    }
    const manifest = JSON.parse(readFileSync(join(project, PROJECT_MANIFEST_FILE), 'utf8'))
    const packs = new PackStore(join(work, 'user-packs'), join(repo, 'resources', 'motion-packs'))
    const result = await exportGame({ folder: join(work, 'export'), webOnly: true }, {
      project: { path: project, name, manifest },
      engine: repoLayout(repo),
      runtime: null,
      platform: 'win32',
      documentsDir: work,
      readPackFile: (id, file) => packs.read(id, file),
      packExtras: async id => ((await packs.info(id))?.manifest.files ?? []).filter(file => /^license/i.test(file)),
    })
    if (!result.ok) throw new Error(result.error)
    if (!result.summary.webZipPath) throw new Error('Missing Web ZIP')
    execFileSync(process.execPath, [join(repo, 'scripts', 'check-web-zip.mjs'), demo, result.summary.webZipPath], { stdio: 'inherit' })
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}, 360_000)
