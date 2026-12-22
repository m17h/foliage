/**
 * The pictures of picture transitions (`kind: 'picture'`): a project image whose dark parts are covered first.
 * Loaded once and kept, as something a canvas can draw. Used by the game and by the editor's previews.
 */
export class TransitionMasks {
  private readonly entries = new Map<string, { image: ImageBitmap | null; loading: Promise<ImageBitmap | null> }>()

  constructor(
    private readonly url: (path: string) => string,
    private readonly warn: (message: string) => void,
  ) {}

  /** The picture when it is loaded, else null (and it starts loading). */
  get(path: string): ImageBitmap | null {
    const entry = this.entries.get(path)
    if (entry) return entry.image
    void this.load(path)
    return null
  }

  /** Loads the picture (once). Null when it can't be read; the transition is then a fade. */
  load(path: string): Promise<ImageBitmap | null> {
    const known = this.entries.get(path)
    if (known) return known.loading
    const entry = { image: null as ImageBitmap | null, loading: Promise.resolve(null) as Promise<ImageBitmap | null> }
    entry.loading = (async () => {
      try {
        const response = await fetch(this.url(path), { cache: 'no-store' })
        if (!response.ok) throw new Error(`there is no file at that path (${response.status})`)
        entry.image = await createImageBitmap(await response.blob())
      } catch (error) {
        this.warn(`The transition picture "${path}" could not be read, so it fades: ${error instanceof Error ? error.message : String(error)}`)
      }
      return entry.image
    })()
    this.entries.set(path, entry)
    return entry.loading
  }

  /** The file may have changed: the next use reads it again. */
  forget(path: string): void {
    this.entries.delete(path)
  }
}
