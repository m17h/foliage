/** Vite `?raw` imports: the file's text content (used to ship template scenes and demo sources). */
declare module '*?raw' {
  const content: string
  export default content
}

/** Vite `?inline` imports: the file as a base64 data URL (used to ship demo images). */
declare module '*?inline' {
  const url: string
  export default url
}

/** Vite's `import.meta.glob` (eager form), used to ship demo folders. */
interface ImportMeta {
  glob<T = unknown>(patterns: string | string[], options: { query?: string; import?: string; eager: true }): Record<string, T>
}
