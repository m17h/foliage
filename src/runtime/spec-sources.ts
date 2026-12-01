/**
 * Original ids of spawned specs (a clone's source, a reusable object's part):
 * joints inside what is spawned together connect to the new copies of each
 * other, not to the originals (world.ts flatten, physics/joints.ts).
 */
export const specSourceIds = new WeakMap<object, string>()
