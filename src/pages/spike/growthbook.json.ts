import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { obterSnapshot } from '../../lib/snapshot';
import { clienteGrowthBook } from '../../lib/growthbook';

// DIAGNÓSTICO DO SPIKE (passo 8). Só responde com SPIKE_DIAGNOSTICO=1 no ambiente.
export const GET: APIRoute = async ({ url, locals }) => {
  if (env.SPIKE_DIAGNOSTICO !== '1') return new Response('Not found', { status: 404 });

  const n = Math.min(Number(url.searchParams.get('n') ?? '2000'), 20000);
  const snap = await obterSnapshot(locals.cfContext);
  const t0 = performance.now();
  const gb = clienteGrowthBook(snap);

  const tenants = ['acme', 'globo', 'zeta'];
  const atribuicoes: Record<string, { exp: string; rel: boolean }> = {};
  const exposicoes: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = `u-${i}`;
    const tenantId = tenants[i % tenants.length];
    const scoped = gb.createScopedInstance({
      attributes: { id, tenantId },
      trackingCallback: (exp, res) => { if (i < 3) exposicoes.push(`${exp.key}:${id}:${res.key}`); },
    });
    atribuicoes[id] = {
      exp: scoped.getFeatureValue('exp.checkout_wizard', 'controle'),
      rel: scoped.isOn('ops.rel_novo_extrato'),
    };
  }
  // Determinismo: o mesmo usuário 50 vezes seguidas, instâncias novas a cada vez.
  const repetidas = new Set(
    Array.from({ length: 50 }, () =>
      gb.createScopedInstance({ attributes: { id: 'u-42', tenantId: 'acme' } }).getFeatureValue('exp.checkout_wizard', '?'),
    ),
  );

  return Response.json({
    runtime: typeof navigator !== 'undefined' ? navigator.userAgent : 'desconhecido',
    snapshot: snap.version,
    ms: Math.round((performance.now() - t0) * 100) / 100,
    n,
    determinismo_u42: [...repetidas],
    exposicoes_amostra: exposicoes,
    atribuicoes,
  });
};
