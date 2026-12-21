// Copies the built admin component (src-admin/build) to admin/custom, where admin loads it from.
// The translations (admin/custom/i18n) are written by tools/build-admin.mjs and kept.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const from = path.join(root, 'src-admin', 'build');
const to = path.join(root, 'admin', 'custom');
for (const entry of fs.existsSync(to) ? fs.readdirSync(to) : []) {
	if (entry !== 'i18n') {
		fs.rmSync(path.join(to, entry), { recursive: true, force: true });
	}
}
fs.mkdirSync(to, { recursive: true });
fs.cpSync(from, to, { recursive: true, filter: f => path.basename(f) !== 'index.html' });
console.log(`admin component copied to ${path.relative(root, to)}`);
