/** Types of scripts/test-models.mjs (procedural glTF test models). */
export function quatFromEuler(x: number, y: number, z: number): [number, number, number, number]
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array
/** Rigged two-legged character: clips Idle, Walk, Run, Jump, Wave. */
export function buildHero(): Uint8Array
/** Rigged four-legged creature: clips Idle, Walk, Run. */
export function buildCritter(): Uint8Array
/** Prop without a skeleton: node animation Spin, two materials. */
export function buildWindmill(): Uint8Array
export function buildYard(options?: { joined?: boolean }): Uint8Array
/** Textured crate as a .gltf with an external buffer and texture. */
export function buildCrate(): { 'crate.gltf': string; 'crate.bin': Uint8Array; 'crate.png': Uint8Array }
export function buildAll(): Record<string, string | Uint8Array>
/** The hero with meshopt-compressed buffers (EXT_meshopt_compression, required); null without the meshoptimizer package. */
export function buildHeroMeshopt(): Promise<Uint8Array | null>
/** The crate with a KTX2 texture (KHR_texture_basisu, required; plain RGBA8 inside). */
export function buildCrateKtx2(): Promise<Uint8Array>
/** A small animation library on the engine's humanoid convention (clips: Idle_Loop, Walk_Loop, Run_Loop, Strafe_Left_Loop, Jump, Attack_Heavy_TwoHanded, Punch_Jab, Wave). */
export function buildMotionLibrary(): Uint8Array
/** A short broad character on the convention bone names, no clips. */
export function buildStocky(): Uint8Array
/** A tall character with Mixamo bone names in an A-pose, no clips. */
export function buildLanky(): Uint8Array
