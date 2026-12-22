const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { tests } = require('@iobroker/testing');

// Validate the package files
tests.packageFiles(path.join(__dirname, '..'));

// The admin component is named after the version (tools/component-name.mjs): it must have been built for this one
describe('Admin component', () => {
	it('belongs to this version', () => {
		const root = path.join(__dirname, '..');
		const { version } = require('../package.json');
		const config = fs.readFileSync(path.join(root, 'admin/jsonConfig.json'), 'utf8');
		const urls = [...new Set([...config.matchAll(/"url": "(custom\/[^"]+)"/g)].map(m => m[1]))];
		assert.deepStrictEqual(urls, [`custom/customComponents-${version}.js`]);
		assert.ok(fs.existsSync(path.join(root, 'admin', urls[0])));
	});
});
