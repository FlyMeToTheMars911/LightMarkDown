import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const output = new URL('../web/vendor/live-editor.min.js', import.meta.url);
const result = await build({
  absWorkingDir: root, entryPoints: ['main.js'], outfile: fileURLToPath(output),
  bundle: true, platform: 'browser', format: 'iife', globalName: 'LiveMarkdown',
  minify: true, target: 'es2022', metafile: true, charset: 'utf8', legalComments: 'inline'
});
const packages = new Set();
for (const [file, info] of Object.entries(Object.values(result.metafile.outputs)[0].inputs)) {
  const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1];
  if (name && info.bytesInOutput) packages.add(name);
}
const licenses = [];
for (const name of [...packages].sort()) {
  const dir = new URL('node_modules/' + name + '/', import.meta.url);
  const { version } = JSON.parse(await readFile(new URL('package.json', dir), 'utf8'));
  const text = await readFile(new URL('LICENSE', dir), 'utf8');
  licenses.push(name + ' ' + version + '\n\n' + text.trim());
}
await writeFile(new URL('live-editor.LICENSE.txt', output), licenses.join('\n\n---\n\n') + '\n');
