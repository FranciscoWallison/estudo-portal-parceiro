import { ActionError, type ActionAPIContext } from 'astro:actions';
import { lerCookieTenant } from './tenant-cookie';
import { obterSnapshot, type Membership } from './snapshot';

/**
 * OBRIGATÓRIO na primeira linha de todo handler de Action que muta ou lê dado de tenant.
 * /_actions/* é rota pública: o middleware resolve o tenant, mas não protege a Action.
 * A identidade vem SEMPRE do cookie verificado, nunca do input. O acesso é checado
 * contra a organização ALVO: revogar a membership de uma org não tranca as outras.
 */
export async function assertMember(ctx: ActionAPIContext, orgId: string): Promise<Membership> {
  const tk = await lerCookieTenant(ctx.cookies);
  if (!tk) throw new ActionError({ code: 'UNAUTHORIZED', message: 'sessão ausente ou inválida' });

  const snap = await obterSnapshot(ctx.locals.cfContext);
  const membership = snap.config.memberships.find((m) => m.userId === tk.userId && m.tenantId === orgId);
  const tenant = snap.config.tenants[orgId];
  if (!membership || tenant?.status !== 'ATIVO') {
    throw new ActionError({ code: 'FORBIDDEN', message: 'sem acesso a esta organização' });
  }
  return membership;
}
