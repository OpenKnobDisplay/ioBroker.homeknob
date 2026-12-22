/**
 * Names of the admin component, different for every version of the adapter.
 *
 * Admin keeps a loaded component by its address and its name until the browser page is loaded again. With fixed
 * names a page that was open during an update would combine the new settings with the old component.
 * After changing the version: `npm run build` in src-admin, then `node tools/build-admin.mjs`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

export const componentFile = `customComponents-${version}.js`;
export const componentSet = `ConfigCustomHomeKnobSet_${version.replace(/[^0-9a-zA-Z]/g, '_')}`;
