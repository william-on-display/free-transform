// Bundles src/ into the two files Figma loads: dist/code.js and dist/ui.html.
import { build, context } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const watch = process.argv.includes('--watch');

const inlineUi = {
  name: 'inline-ui',
  setup(b) {
    b.onEnd(async (result) => {
      if (result.errors.length) return;
      const js = result.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
      const [html, css] = await Promise.all([
        readFile('src/ui/index.html', 'utf8'),
        readFile('src/ui/style.css', 'utf8'),
      ]);
      await mkdir('dist', { recursive: true });
      await writeFile('dist/ui.html', html.replace('/*CSS*/', () => css).replace('/*JS*/', () => js));
      console.log('built dist/ui.html');
    });
  },
};

const common = { bundle: true, logLevel: 'info', legalComments: 'none' };
const configs = [
  // The plugin sandbox is not a browser, so stay conservative with syntax.
  { ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/code.js', target: 'es2017', format: 'iife' },
  // Re-run the inliner when only the HTML or CSS changes.
  { ...common, entryPoints: ['src/ui/ui.ts'], target: 'es2020', format: 'iife', write: false, minify: true, plugins: [
    { name: 'watch-static', setup(b) { b.onLoad({ filter: /ui\/ui\.ts$/ }, async (a) => ({
      contents: await readFile(a.path, 'utf8'), loader: 'ts', watchFiles: ['src/ui/index.html', 'src/ui/style.css'].map((f) => new URL(f, import.meta.url).pathname),
    })); } },
    inlineUi,
  ] },
];

if (watch) for (const c of configs) await (await context(c)).watch();
else await Promise.all(configs.map((c) => build(c)));
