/**
 * Stands in for `node:crypto` in the browser: the mapping of the adapter, which the preview shares, names the
 * revision of a layout with a hash. The preview does not use the revision.
 */
export function createHash(): { update: (s: string) => { digest: (format: string) => string } } {
	return { update: () => ({ digest: () => '' }) };
}
