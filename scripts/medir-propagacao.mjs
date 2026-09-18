// Mede a janela de propagação do ponteiro de config em produção: depois de publicar uma
// versão nova, quanto tempo até o PRIMEIRO request ver a versão nova e até o ÚLTIMO
// request ainda ver a antiga. Se a última antiga vier depois da primeira nova, a
// propagação oscila (não é monotônica) — o que importa para revogação e kill-switch.
// Uso: BASE=https://... node scripts/medir-propagacao.mjs <versaoNova> <versaoAntiga>
import https from 'node:https';
import { execFileSync } from 'node:child_process';

const BASE = process.env.BASE;
const [nova, antiga] = process.argv.slice(2).map(Number);
const DURACAO_S = Number(process.env.DURACAO_S ?? 90);
const CONCORRENCIA = Number(process.env.CONCORRENCIA ?? 6);
if (!BASE || !nova || !antiga) throw new Error('uso: BASE=... medir-propagacao.mjs <nova> <antiga>');

// Conexão NOVA por request (agent: false): espalha pelas máquinas do data center.
function get(caminho, cookie) {
  return new Promise((resolve, reject) => {
    const u = new URL(caminho, BASE);
    const req = https.request(u, { method: 'GET', agent: false, headers: cookie ? { cookie } : {} }, (res) => {
      let corpo = '';
      res.on('data', (d) => (corpo += d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corpo }));
    });
    req.on('error', reject);
    req.end();
  });
}
function post(caminho, form, cookie) {
  return new Promise((resolve, reject) => {
    const u = new URL(caminho, BASE);
    const corpo = new URLSearchParams(form).toString();
    const req = https.request(u, {
      method: 'POST', agent: false,
      headers: { origin: BASE, 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(corpo), ...(cookie ? { cookie } : {}) },
    }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers })); });
    req.on('error', reject);
    req.end(corpo);
  });
}
const cookiesDe = (h) => (h['set-cookie'] ?? []).map((c) => c.split(';')[0]);
const versaoDe = (html) => Number(/data-testid="snapshot">v(\d+)</.exec(html)?.[1] ?? NaN);
const colo = (h) => String(h['cf-ray'] ?? '').split('-')[1] ?? '?';

// Sessão estável: u-contador na Globo (válida em v1 e v2), para a página renderizar nas duas.
let jar = cookiesDe((await post('/login?_action=entrar', { userId: 'u-contador' })).headers);
jar = [...jar.filter((c) => !c.startsWith('__Host-pp-org')), ...cookiesDe((await post('/?_action=trocarOrg', { tenantId: 'globo' }, jar.join('; '))).headers)];
const cookie = jar.join('; ');

// Espera estabilizar na versão antiga (20 respostas seguidas).
let seguidas = 0;
for (let i = 0; i < 300 && seguidas < 20; i++) {
  const v = versaoDe((await get('/', cookie)).corpo);
  seguidas = v === antiga ? seguidas + 1 : 0;
}
if (seguidas < 20) throw new Error(`não estabilizou em v${antiga} antes de começar`);
console.log(`estável em v${antiga}. publicando v${nova} no KV remoto...`);

execFileSync(process.execPath, ['scripts/publicar-config.mjs', String(nova), '--remote'], { stdio: 'ignore' });
const t0 = Date.now();
console.log(`publicado. amostrando por ${DURACAO_S}s com ${CONCORRENCIA} conexões concorrentes...`);

const amostras = [];
const ate = t0 + DURACAO_S * 1000;
await Promise.all(Array.from({ length: CONCORRENCIA }, async () => {
  while (Date.now() < ate) {
    try {
      const r = await get('/', cookie);
      amostras.push({ t: Date.now() - t0, v: versaoDe(r.corpo), colo: colo(r.headers), status: r.status });
    } catch {}
  }
}));

const novas = amostras.filter((a) => a.v === nova).map((a) => a.t);
const antigas = amostras.filter((a) => a.v === antiga).map((a) => a.t);
const primeiraNova = novas.length ? Math.min(...novas) : null;
const ultimaAntiga = antigas.length ? Math.max(...antigas) : null;
const oscilacoes = primeiraNova === null ? 0 : amostras.filter((a) => a.t > primeiraNova && a.v === antiga).length;
const porColo = [...new Set(amostras.map((a) => a.colo))].join(', ');

// Distribuição no tempo: fração de respostas antigas por janela de 10 s.
const janelas = [];
for (let s = 0; s < DURACAO_S; s += 10) {
  const js = amostras.filter((a) => a.t >= s * 1000 && a.t < (s + 10) * 1000);
  const velhas = js.filter((a) => a.v === antiga).length;
  janelas.push(`${String(s).padStart(3)}–${s + 10}s: ${String(velhas).padStart(3)}/${js.length} ainda em v${antiga}`);
}
console.log(JSON.stringify({ amostras: amostras.length, dataCenters: porColo, primeiraNova_ms: primeiraNova, ultimaAntiga_ms: ultimaAntiga,
  respostasAntigasDepoisDaPrimeiraNova: oscilacoes, monotonica: oscilacoes === 0 }, null, 2));
console.log(janelas.join('\n'));
