// Pós-build: bundla src/sw.ts, injeta o manifesto de precache e VERIFICA o resultado.
// Falha o build se o precache contiver HTML de tenant ou qualquer arquivo do worker.
import { build } from 'esbuild';
import { getManifest, injectManifest } from 'workbox-build';
import { createHash } from 'node:crypto';
import { readFileSync, appendFileSync, existsSync } from 'node:fs';

const CLIENT = 'dist/client';
const SW = `${CLIENT}/sw.js`;

await build({
  entryPoints: ['sw/sw.ts'],
  outfile: SW,
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const offlineHtml = readFileSync(`${CLIENT}/offline/index.html`);
// SW_PROVA_NEGATIVA=1 deixa HTML entrar de propósito, para provar que a guarda abaixo dispara.
const provaNegativa = process.env.SW_PROVA_NEGATIVA === '1';
const opcoes = {
  globDirectory: CLIENT,
  globPatterns: [provaNegativa ? '**/*.{js,css,html}' : '**/*.{js,css,woff2,svg,png,ico,webmanifest}'],
  globIgnores: provaNegativa ? ['sw.js'] : ['**/_worker.js/**/*', '**/*.html', 'sw.js'],
  // A única página no precache: genérica, prerenderizada, sem dado de tenant.
  additionalManifestEntries: [
    { url: '/offline/', revision: createHash('sha256').update(offlineHtml).digest('hex').slice(0, 16) },
  ],
};

// Invariantes que são arquitetura, não gosto — verificadas ANTES de injetar:
const { manifestEntries = [], warnings: avisosManifesto } = await getManifest(opcoes);
const urls = manifestEntries.map((e) => (typeof e === 'string' ? e : e.url));
const html = urls.filter((u) => u.endsWith('.html') || u.endsWith('/'));
const worker = urls.filter((u) => u.includes('_worker.js') || u.startsWith('server/'));
if (worker.length) throw new Error(`[sw] precache contém código do worker: ${worker.join(', ')}`);
if (html.length !== 1 || html[0] !== '/offline/') {
  throw new Error(`[sw] precache só pode conter a /offline/ como HTML; encontrou: ${html.join(', ') || 'nenhuma'}`);
}

const { count, size, warnings } = await injectManifest({ ...opcoes, swSrc: SW, swDest: SW });
for (const w of [...avisosManifesto, ...warnings]) console.warn('[sw] aviso:', w);

// sw.js nunca pode ficar preso em cache HTTP: é por ele que chegam as correções.
const headers = `${CLIENT}/_headers`;
const regra = '\n/sw.js\n  Cache-Control: no-cache\n';
if (!existsSync(headers) || !readFileSync(headers, 'utf8').includes('/sw.js')) appendFileSync(headers, regra);

console.log(`[sw] ${count} entradas no precache (${(size / 1024).toFixed(1)} KiB): ${urls.join(', ')}`);
