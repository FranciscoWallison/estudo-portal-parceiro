// Spike Zero — passos 2, 4, 5a e 7 num Chrome real (playwright-core + Chrome instalado).
// Pré-requisito: worker local em BASE (npm run preview, ou wrangler dev na porta 8788).
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8788';
let ok = 0, falha = 0;
const checa = (nome, cond, detalhe) => {
  if (cond) { ok++; console.log(`  PASSOU  ${nome}`); }
  else { falha++; console.log(`  FALHOU  ${nome}  -> ${JSON.stringify(detalhe)}`); }
};

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext();
const page = await ctx.newPage();

try {
  console.log('== Passo 4: cookie __Host- em navegador real ==');
  await page.goto(`${BASE}/login`);
  await page.getByTestId('entrar-u-contador').click();
  await page.waitForURL(`${BASE}/organizacoes`);
  await page.getByTestId('org-acme').click();
  await page.waitForURL(`${BASE}/`);
  const jar = (await ctx.cookies()).filter((c) => c.name.startsWith('__Host-'));
  const tenantCk = jar.find((c) => c.name === '__Host-pp-org');
  const sessCk = jar.find((c) => c.name === '__Host-astro-session');
  checa('cookie do tenant gruda (Secure, HttpOnly, Path=/, sem Domain)',
    tenantCk?.secure && tenantCk.httpOnly && tenantCk.path === '/' && !tenantCk.domain.startsWith('.'), tenantCk);
  checa('cookie de sessão do Astro gruda com __Host-', sessCk?.secure && sessCk.httpOnly, sessCk);
  checa('navegação autenticada vê a ACME', (await page.getByTestId('tenant').textContent()) === 'ACME Distribuidora');

  console.log('== Passo 5a: POST/Redirect/GET ==');
  const docs = [];
  const ouvir = (q) => { if (q.resourceType() === 'document') docs.push(q.method()); };
  page.on('request', ouvir);
  await page.reload();
  page.off('request', ouvir);
  checa('reload depois da troca é um GET só (sem reenviar formulário)', docs.length === 1 && docs[0] === 'GET', docs);
  checa('URL no histórico não carrega ?_action', !page.url().includes('_action'), page.url());

  console.log('== Passo 2: ilha React ==');
  await page.getByTestId('contador').click();
  await page.getByTestId('contador').click();
  checa('ilha hidratada responde a clique', (await page.getByTestId('contador').textContent()) === 'cliques: 2');

  console.log('== Passo 7: service worker ==');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  const sw = await page.evaluate(async () => {
    const urls = [];
    for (const nome of await caches.keys()) {
      for (const q of await (await caches.open(nome)).keys()) urls.push(new URL(q.url).pathname);
    }
    return { controlando: !!navigator.serviceWorker.controller, urls };
  });
  checa('SW controla a página', sw.controlando, sw);
  const html = sw.urls.filter((u) => !u.startsWith('/_astro/') && u !== '/manifest.webmanifest');
  checa('Cache Storage só tem assets + /offline/ (nenhum HTML de tenant)', html.length === 1 && html[0] === '/offline/', sw.urls);

  // Formulário preenchido + versão nova do SW chegando: a aba NÃO pode recarregar sozinha.
  await page.evaluate(() => {
    const i = document.createElement('input');
    i.id = 'rascunho';
    i.value = 'pedido de 40 linhas digitado à mão';
    document.body.prepend(i);
    window.__semReload = 'vivo';
  });
  // Publica uma versão nova do sw.js com a aba aberta (o wrangler dev serve dist/client do disco).
  // Contra o deploy remoto não há como trocar o arquivo servido no meio do teste: pula.
  const local = /^http:\/\/(127\.0\.0\.1|localhost)/.test(BASE);
  if (!local) console.log('  (fluxo de versão nova do SW: só roda contra o worker local)');
  const SW = 'dist/client/sw.js';
  const swOriginal = local ? readFileSync(SW, 'utf8') : '';
  if (local) try {
    writeFileSync(SW, `${swOriginal}
// versão nova publicada durante o teste: ${new Date().toISOString()}
`);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    const chegou = await page
      .waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting, null, { timeout: 15000 })
      .then(() => true, () => false);
    checa('pré-condição: a versão nova do SW chegou e está ESPERANDO', chegou, 'sem worker em waiting — teste abaixo seria vazio');
    if (chegou) {
      // O evento `waiting` do Workbox chega à página um pouco depois de registration.waiting existir.
      const avisoVisivel = await page.getByTestId('atualizar').waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
      await page.waitForTimeout(2000); // janela para um autoUpdate/skipWaiting indevido se manifestar
      const vivo = await page.evaluate(() => ({ marcador: window.__semReload, rascunho: document.getElementById('rascunho')?.value }));
      checa('aviso "Nova versão" aparece', avisoVisivel);
      checa('com versão nova esperando, a aba NÃO recarregou e o rascunho continua lá', vivo.marcador === 'vivo' && !!vivo.rascunho, vivo);
      await Promise.all([page.waitForEvent('load', { timeout: 15000 }), page.getByTestId('atualizar').click()]);
      const depois = await page.evaluate(async () => ({
        marcador: window.__semReload ?? null,
        waiting: !!(await navigator.serviceWorker.getRegistration())?.waiting,
      }));
      checa('só depois do clique: recarrega e o SW novo assume (nada mais esperando)', depois.marcador === null && !depois.waiting, depois);
    }
  } finally {
    writeFileSync(SW, swOriginal);
  }


  console.log('== Passo 4 (prova negativa): __Host- sem Secure ==');
  // Contexto separado SEM service worker: com SW ativo, a navegação passa por ele e o
  // page.route não intercepta — o controle falharia e a prova negativa seria vazia.
  const ctxLimpo = await browser.newContext({ serviceWorkers: 'block' });
  const p2 = await ctxLimpo.newPage();
  await p2.route(`${BASE}/__teste-host-*`, (rota) => {
    const seguro = rota.request().url().endsWith('com-secure');
    rota.fulfill({
      status: 200,
      headers: { 'set-cookie': `__Host-${seguro ? 'com' : 'sem'}-secure=1; Path=/; HttpOnly${seguro ? '; Secure' : ''}` },
      body: 'ok',
    });
  });
  await p2.goto(`${BASE}/__teste-host-sem-secure`);
  await p2.goto(`${BASE}/__teste-host-com-secure`);
  const nomes = (await ctxLimpo.cookies()).map((c) => c.name);
  checa('controle: __Host- COM Secure é aceito', nomes.includes('__Host-com-secure'), nomes);
  checa('__Host- SEM Secure é descartado em silêncio pelo navegador', nomes.includes('__Host-com-secure') && !nomes.includes('__Host-sem-secure'), nomes);
  await ctxLimpo.close();

  console.log('== Passo 7: offline ==');
  await ctx.setOffline(true);
  await page.goto(`${BASE}/`).catch(() => {});
  const conteudo = await page.content();
  checa('sem rede, navegação cai na /offline genérica', conteudo.includes('Você está sem conexão'), await page.title());
  checa('página offline não vaza marca de parceiro', !/ACME|Globo|Zeta/.test(conteudo));
  await ctx.setOffline(false);
} finally {
  await browser.close();
}

console.log(`\nRESULTADO: ${ok} passaram, ${falha} falharam`);
process.exit(falha ? 1 : 0);
