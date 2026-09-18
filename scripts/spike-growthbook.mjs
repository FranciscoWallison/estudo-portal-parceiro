// Spike Zero — passo 8: o SDK do GrowthBook dentro do workerd produz EXATAMENTE as mesmas
// atribuições que o mesmo SDK no Node, com a distribuição esperada?
import { GrowthBookClient } from '@growthbook/growthbook';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8788';
const N = Number(process.env.N ?? 6000);
let ok = 0, falha = 0;
const checa = (nome, cond, detalhe) => {
  if (cond) { ok++; console.log(`  PASSOU  ${nome}`); }
  else { falha++; console.log(`  FALHOU  ${nome}  -> ${JSON.stringify(detalhe).slice(0, 400)}`); }
};

const res = await fetch(`${BASE}/spike/growthbook.json?n=${N}`);
checa('endpoint de diagnóstico responde no workerd', res.ok, res.status);
const w = await res.json();
console.log(`  (workerd: ${w.runtime} · snapshot v${w.snapshot} · ${N} usuários avaliados em ${w.ms} ms)`);

const payload = readFileSync('config-fixtures/growthbook-payload.json', 'utf8');
const gb = new GrowthBookClient().initSync({ payload: JSON.parse(payload) });
const tenants = ['acme', 'globo', 'zeta'];
let divergentes = [];
for (let i = 0; i < N; i++) {
  const id = `u-${i}`;
  const s = gb.createScopedInstance({ attributes: { id, tenantId: tenants[i % 3] } });
  const node = { exp: s.getFeatureValue('exp.checkout_wizard', 'controle'), rel: s.isOn('ops.rel_novo_extrato') };
  const wk = w.atribuicoes[id];
  if (!wk || wk.exp !== node.exp || wk.rel !== node.rel) divergentes.push({ id, workerd: wk, node });
}
checa(`workerd e Node atribuem IGUAL para os ${N} usuários`, divergentes.length === 0, divergentes.slice(0, 3));
checa('determinismo: u-42 cai sempre na mesma variante (50 instâncias)', w.determinismo_u42.length === 1, w.determinismo_u42);
checa('trackingCallback dispara no workerd (gancho de exposição existe)', w.exposicoes_amostra.length > 0, w.exposicoes_amostra);

// Distribuição do experimento 50/50: qui-quadrado com 1 g.l. (limiar de SRM p < 0,0005 => 12,12).
const vals = Object.values(w.atribuicoes);
const wizard = vals.filter((a) => a.exp === 'wizard').length;
const controle = vals.filter((a) => a.exp === 'controle').length;
const esp = N / 2;
const chi2 = ((wizard - esp) ** 2 + (controle - esp) ** 2) / esp;
console.log(`  (experimento: controle=${controle} wizard=${wizard} · χ²=${chi2.toFixed(2)})`);
checa('toda avaliação caiu num dos dois braços', wizard + controle === N, { wizard, controle });
checa('split 50/50 sem SRM (χ² < 12,12)', chi2 < 12.12, chi2);

// Rollout: 25% SOMENTE em acme/globo; zeta fica fora pela condição.
const porTenant = (t) => Object.entries(w.atribuicoes).filter(([id]) => tenants[Number(id.slice(2)) % 3] === t).map(([, a]) => a.rel);
const taxa = (arr) => arr.filter(Boolean).length / arr.length;
const [acme, globo, zeta] = ['acme', 'globo', 'zeta'].map(porTenant);
console.log(`  (rollout ops.rel_novo_extrato: acme=${(taxa(acme) * 100).toFixed(1)}% globo=${(taxa(globo) * 100).toFixed(1)}% zeta=${(taxa(zeta) * 100).toFixed(1)}%)`);
checa('rollout ~25% na ACME (21–29%)', taxa(acme) > 0.21 && taxa(acme) < 0.29, taxa(acme));
checa('rollout ~25% na Globo (21–29%)', taxa(globo) > 0.21 && taxa(globo) < 0.29, taxa(globo));
checa('condição de tenant respeitada: Zeta fica em 0%', taxa(zeta) === 0, taxa(zeta));

// O algoritmo de hash é reproduzível fora do SDK (lido de dist/esm/util.mjs, hashVersion 2).
const fnv1a = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24); } return h >>> 0; };
const hashV2 = (seed, valor) => (fnv1a(fnv1a(seed + valor) + '') % 10000) / 10000;
let hashDiverge = 0;
for (let i = 0; i < N; i++) {
  const id = `u-${i}`;
  const esperado = hashV2('exp.checkout_wizard-2026-09', id) < 0.5 ? 'controle' : 'wizard';
  if (esperado !== w.atribuicoes[id].exp) hashDiverge++;
}
checa('hash v2 reimplementado bate com o SDK no workerd (reconciliação offline possível)', hashDiverge === 0, hashDiverge);

console.log(`\nRESULTADO: ${ok} passaram, ${falha} falharam`);
process.exit(falha ? 1 : 0);
