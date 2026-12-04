import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const output = process.argv[2];
if (!output || !isAbsolute(output)) throw new Error('Supply the absolute path of a new staging directory.');
await mkdir(output, { recursive: false });
const automation = resolve(output, 'automation');
const helper = resolve(output, 'helper');
await Promise.all([mkdir(automation), mkdir(helper)]);
const rootPackage = JSON.parse(await readFile(resolve(repository, 'package.json'), 'utf8'));
const automationFiles = [
  'start-cdp-browser.js', 'pw-close-browser.js', 'pw-open-url.js', 'pw-list-tabs.js',
  'pw-cdp-check.js', 'pw-detect.js', 'pw-tab-inspect.js', 'pw-learn-capture.js', 'pw-learn-quiz.js',
  'pw-quick-scrape.js', 'pw-course-pdf.js', 'pw-cert-status.js', 'pw-fit-tab.js', 'lib',
];
await Promise.all([
  ...automationFiles.map(name => cp(resolve(repository, name), resolve(automation, name), { recursive: true, errorOnExist: true, force: false })),
  cp(resolve(repository, 'apps/helper/dist/index.js'), resolve(helper, 'index.mjs')),
  cp(fileURLToPath(new URL('./vitriol-linux-pilot.service', import.meta.url)), resolve(output, 'vitriol-linux-pilot.service')),
  writeFile(resolve(automation, 'package.json'), `${JSON.stringify({
    name: 'vitriol-linux-pilot-automation', version: '1.0.0', private: true,
    dependencies: { playwright: rootPackage.dependencies.playwright.replace(/^\^/, ''), sharp: rootPackage.overrides.sharp },
  }, null, 2)}\n`),
]);
