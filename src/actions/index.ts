import { defineAction, ActionError } from 'astro:actions';
import { z } from 'astro/zod'; // astro:schema está deprecado desde o Astro 6
import { assertMember } from '../lib/autorizacao';
import { obterSnapshot, membershipsDoUsuario } from '../lib/snapshot';
import { emitirCookieTenant, limparCookieTenant } from '../lib/tenant-cookie';

export const server = {
  /** SPIKE: login falso para exercitar o fluxo. Produção: credencial ou IdP. */
  entrar: defineAction({
    accept: 'form',
    input: z.object({ userId: z.string().min(1) }),
    handler: async ({ userId }, ctx) => {
      const snap = await obterSnapshot(ctx.locals.cfContext);
      const orgs = membershipsDoUsuario(snap, userId);
      if (orgs.length === 0) throw new ActionError({ code: 'UNAUTHORIZED', message: 'usuário sem organização ativa' });

      await ctx.session?.regenerate(); // anti session-fixation
      ctx.session?.set('ultimoLogin', new Date().toISOString()); // dado NÃO crítico no KV
      const primeira = orgs[0];
      await emitirCookieTenant(ctx.cookies, { userId, orgId: primeira.tenantId, tv: primeira.tokenVersion });
      return { redirecionar: orgs.length > 1 ? '/organizacoes' : '/' };
    },
  }),

  trocarOrg: defineAction({
    accept: 'form',
    input: z.object({ tenantId: z.string().min(1) }),
    handler: async ({ tenantId }, ctx) => {
      const membership = await assertMember(ctx, tenantId); // PRIMEIRA linha, sempre

      await ctx.session?.regenerate();
      await emitirCookieTenant(ctx.cookies, {
        userId: membership.userId,
        orgId: tenantId,
        tv: membership.tokenVersion,
      });
      return { redirecionar: '/' };
    },
  }),

  sair: defineAction({
    accept: 'form',
    handler: async (_input, ctx) => {
      limparCookieTenant(ctx.cookies);
      ctx.session?.destroy();
      return { redirecionar: '/login' };
    },
  }),
};
