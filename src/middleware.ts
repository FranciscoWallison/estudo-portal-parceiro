import { defineMiddleware, sequence } from 'astro:middleware';
import { getActionContext } from 'astro:actions';
import { obterSnapshot, membershipValida } from './lib/snapshot';
import { lerCookieTenant, emitirCookieTenant, precisaRenovar } from './lib/tenant-cookie';

// REGRA DURA: nenhum estágio chama next('/outra-rota'). Rewrite no middleware cria
// um Request novo e quebra a leitura do body dos forms de Action.

/** 1. Todo HTML renderizado sob demanda é privado. O tenant vem da sessão: cachear vaza. */
const semCache = defineMiddleware(async (ctx, next) => {
  const res = await next();
  if (!ctx.isPrerendered && res.headers.get('content-type')?.startsWith('text/html')) {
    res.headers.set('Cache-Control', 'private, no-store');
  }
  return res;
});

/** 2. Snapshot de config: memo preguiçoso DENTRO do request. */
const config = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();
  const snap = await obterSnapshot(ctx.locals.cfContext);
  ctx.locals.snapshotVersion = snap.version;
  return next();
});

/** 3. Tenant: cookie assinado (síncrono) + revalidação da membership a cada request. */
const tenant = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();
  const tk = await lerCookieTenant(ctx.cookies);
  if (!tk) return next();

  ctx.locals.user = { id: tk.userId };
  const snap = await obterSnapshot(ctx.locals.cfContext);
  const valido = membershipValida(snap, tk.userId, tk.orgId, tk.tv);
  if (!valido) {
    // Membership revogada, tenant suspenso ou tokenVersion antigo: perde ESTE tenant
    // agora, não no próximo login. A identidade (assinada, com exp curto) segue válida
    // para o seletor escolher outra org onde ainda há acesso.
    return next();
  }
  ctx.locals.tenant = valido.tenant;
  ctx.locals.papeis = valido.membership.papeis;
  if (precisaRenovar(tk)) {
    await emitirCookieTenant(ctx.cookies, { userId: tk.userId, orgId: tk.orgId, tv: tk.tv });
  }
  return next();
});

/** 4. POST/Redirect/GET: a Action não pode redirecionar; o middleware faz isso por ela. */
const actionsPRG = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();
  const { action, setActionResult, serializeActionResult } = getActionContext(ctx);
  if (action?.calledFrom !== 'form') return next();

  const resultado = await action.handler();
  if (resultado.error) {
    setActionResult(action.name, serializeActionResult(resultado));
    return next(); // re-renderiza a página com o erro visível via Astro.getActionResult
  }
  const destino = (resultado.data as { redirecionar?: string } | undefined)?.redirecionar ?? ctx.url.pathname;
  return ctx.redirect(destino, 303); // documento novo por GET: descarta estado das ilhas
});

const PUBLICAS = ['/login', '/offline', '/spike/growthbook.json'];

/** 5. Guarda de rota. /_actions/* passa: cada Action se protege com assertMember. */
const guarda = defineMiddleware(async (ctx, next) => {
  if (ctx.isPrerendered) return next();
  const { pathname } = ctx.url;
  if (pathname.startsWith('/_actions/') || PUBLICAS.some((p) => pathname === p || pathname === `${p}/`)) {
    return next();
  }
  if (!ctx.locals.user) return ctx.redirect('/login', 302);
  if (pathname === '/organizacoes' || pathname === '/organizacoes/') return next();
  if (!ctx.locals.tenant) return ctx.redirect('/organizacoes?motivo=sem_acesso', 302);
  return next();
});

export const onRequest = sequence(semCache, config, tenant, actionsPRG, guarda);
