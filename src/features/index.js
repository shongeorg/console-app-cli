import { todosFeature } from './todos/index.js';

/**
 * Feature registry. Adding a new module is one import plus one array entry;
 * the core command registry, REPL and input handling stay untouched.
 */
export const features = [todosFeature];
