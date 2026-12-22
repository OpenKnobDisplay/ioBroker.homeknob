// Build of the admin component "DeviceEditor" (device list on the left, its properties on the right).
// Admin loads it via module federation; React, MUI and the ioBroker GUI libraries come from admin.
import react from '@vitejs/plugin-react';
import commonjs from 'vite-plugin-commonjs';
import { federation } from '@module-federation/vite';
import { moduleFederationShared } from '@iobroker/gui-components/modulefederation.admin.config';
import pack from './package.json' with { type: 'json' };
import { componentFile, componentSet } from '../tools/component-name.mjs';

export default {
	plugins: [
		federation({
			manifest: true,
			name: componentSet,
			filename: componentFile,
			exposes: { './Components': './src/Components.tsx' },
			dts: false,
			remotes: {},
			shared: moduleFederationShared({ dependencies: {}, devDependencies: pack.devDependencies }),
		}),
		react(),
		commonjs(),
	],
	base: './',
	build: {
		target: 'chrome89',
		outDir: './build',
		rollupOptions: {
			onwarn(warning: { code: string }, warn: (warning: { code: string }) => void): void {
				if (warning.code === 'MODULE_LEVEL_DIRECTIVE') {
					return;
				}
				warn(warning);
			},
		},
	},
};
