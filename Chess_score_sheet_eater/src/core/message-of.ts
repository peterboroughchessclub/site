/** What to tell someone about a failure. JavaScript can throw anything, not only errors. */
export const messageOf = (failure: unknown): string => (failure instanceof Error ? failure.message : String(failure));
