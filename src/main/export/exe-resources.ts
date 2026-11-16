/**
 * Gives an exported Windows program the game's own identity in Explorer:
 * its icon (every icon group of the executable) and its version information
 * (ProductName and FileDescription are the game's name; Electron's and
 * GitHub's company, copyright and file names are removed or replaced).
 * Uses resedit (MIT, pure JavaScript). The executable's signature, if any,
 * is dropped: it would no longer match.
 */
import { readFile, writeFile } from 'node:fs/promises'

type ResEdit = typeof import('resedit')

const load = (): Promise<ResEdit> => import('resedit')

/** Strings that name Electron, GitHub or the editor, or mark Electron's installer (Squirrel), and go away. */
export const REMOVED_VERSION_STRINGS = ['CompanyName', 'LegalCopyright', 'LegalTrademarks', 'Comments', 'PrivateBuild', 'SpecialBuild', 'SquirrelAwareVersion'] as const

export function versionStrings(name: string, version: string): Record<string, string> {
  return {
    ProductName: name,
    FileDescription: name,
    InternalName: name,
    OriginalFilename: `${name}.exe`,
    ProductVersion: version,
    FileVersion: version,
  }
}

export async function brandWindowsExe(exePath: string, options: { name: string; ico: Uint8Array; version?: string }): Promise<void> {
  const ResEdit = await load()
  const version = options.version ?? '1.0.0'
  const exe = ResEdit.NtExecutable.from(await readFile(exePath), { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exe)

  const icons = ResEdit.Data.IconFile.from(options.ico).icons.map((icon) => icon.data)
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)
  if (groups.length === 0) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icons)
  for (const group of groups) ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons)

  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] ?? ResEdit.Resource.VersionInfo.createEmpty()
  const languages = info.getAllLanguagesForStringValues()
  if (languages.length === 0) languages.push({ lang: 1033, codepage: 1200 })
  for (const language of languages) {
    for (const key of REMOVED_VERSION_STRINGS) info.removeStringValue(language, key, false)
    info.setStringValues(language, versionStrings(options.name, version))
  }
  info.setFileVersion(version)
  info.setProductVersion(version)
  info.outputToResourceEntries(res.entries)

  res.outputResource(exe)
  await writeFile(exePath, Buffer.from(exe.generate()))
}

export interface ExeInfo {
  /** Version strings of the first language. */
  strings: Record<string, string>
  /** Pixel sizes of the icons in the first icon group (256 for "0"). */
  iconSizes: number[]
  /** The PNG of the largest icon, when it is one. */
  largestIcon: Uint8Array | null
}

/** Reads back what brandWindowsExe wrote (for checks and tests). */
export async function readWindowsExeInfo(exePath: string): Promise<ExeInfo> {
  const ResEdit = await load()
  const exe = ResEdit.NtExecutable.from(await readFile(exePath), { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exe)
  const info = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0]
  const language = info?.getAllLanguagesForStringValues()[0]
  const strings = info && language ? { ...info.getStringValues(language) } : {}
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0]
  const iconSizes = group ? group.icons.map((icon) => icon.width || 256) : []
  let largestIcon: Uint8Array | null = null
  if (group) {
    const biggest = [...group.icons].sort((a, b) => (b.width || 256) - (a.width || 256))[0]
    const entry = biggest ? res.entries.find((e) => e.type === 3 && e.id === biggest.iconID) : undefined
    largestIcon = entry ? new Uint8Array(entry.bin) : null
  }
  return { strings, iconSizes, largestIcon }
}
