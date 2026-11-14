/** Rig files on disk for Node-side tests, benches and scripts (not used by the app). */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RigLoadIO } from '../../shared/rig/load'
import type { PixelImage } from '../../shared/rig/image'
import { decodePng, encodePng } from '../../shared/pixel/png'

export function diskRigIO(root: string): RigLoadIO {
  return {
    readText: (path) => readFile(join(root, path), 'utf8'),
    readImage: async (path) => decodePng(new Uint8Array(await readFile(join(root, path)))),
  }
}

export const pngBytes = (image: PixelImage): Uint8Array => encodePng(image)
export const readPng = async (file: string): Promise<PixelImage> => decodePng(new Uint8Array(await readFile(file)))
