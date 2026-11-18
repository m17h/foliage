/** Every file a restore point would list, by project-relative path: sha256 of its content. */
export function projectHashes(root: string): Map<string, string>
/** The checkpoint store of a project in the app's user data, or null. */
export function checkpointStoreOf(userData: string, project: string): string | null
/** A restore point's files: path -> sha256. */
export function checkpointHashes(store: string, id: string): Map<string, string>
/** The last restore point taken before a reply, or null. */
export function lastBeforeReply(store: string): string | null
/** What differs between the project now and the restore point before the follow-up. */
export function foliageUndoLeftovers(userData: string, project: string, checkpointId: string | null): { leftovers: string[]; checkpoint: string; error?: undefined } | { leftovers: null; error: string; checkpoint?: undefined }
