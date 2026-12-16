/** npm packages a game uses (main/project/packages.ts). */
export interface GamePackage {
  name: string
  /** The installed version; null when it is listed but not downloaded. */
  version: string | null
  description: string
  license: string | null
}

export interface PackageChange {
  /** Names, with an optional version: "simplex-noise", "simplex-noise@4". */
  add?: string[]
  remove?: string[]
}
