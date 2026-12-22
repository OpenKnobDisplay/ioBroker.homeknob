# Development

How to build, test and change this adapter. Rules for the code are in [AGENTS.md](AGENTS.md), the protocol between
adapter and knob is described in [doc/protocol.md](doc/protocol.md).

## Build and test

Node.js 22 or newer.

```bash
npm ci
npm run build              # TypeScript to build/
npm run check              # types only
npm run lint
npm run test:unit          # src/**/*.test.ts
npm run test:package       # package.json, io-package.json, admin component
npm run test:integration   # starts the adapter in a real js-controller
```

A test installation of ioBroker with admin runs with `npm run dev-server -- setup` (once) and
`npm run dev-server -- watch --noBrowserSync`, then open http://127.0.0.1:8081. Without that option it loads the page
reloader `bs-html-injector`, which has known vulnerabilities and no fix.

## Settings page

`admin/jsonConfig.json`, `admin/i18n` and `admin/custom/i18n` are generated. Do not edit them, change
`tools/build-admin.mjs` and run:

```bash
node tools/build-admin.mjs
```

- English and German texts are in that script, the other nine languages in `tools/translations/<lang>.json`.
- `tools/translations/source.json` holds the English texts the translations were made from. The script stops when a
  text is missing or its English text has changed: update the nine languages, then `source.json`.

The device list and the room table are React components in `src-admin`:

```bash
cd src-admin
npm ci
npm run build              # writes admin/custom
```

Their file and name contain the version of the adapter (`tools/component-name.mjs`). Without it, an open admin page
would keep using the old component after an update. After a new version number, build `src-admin` first, then run
`tools/build-admin.mjs`; the package test checks that they fit.

## Release

Every tag `v<major>.<minor>.<patch>` runs `.github/workflows/test-and-release.yml`, which tests the adapter, creates
the GitHub release and publishes the version on npm (trusted publishing, no token stored). Before the tag: version in `package.json`, `package-lock.json` and `io-package.json`, news in all
languages in `io-package.json` (at most seven), changelog in `README.md`, components and settings page as above.

Check the repository with `npx @iobroker/repochecker https://github.com/OpenKnobDisplay/ioBroker.homeknob --local`.
