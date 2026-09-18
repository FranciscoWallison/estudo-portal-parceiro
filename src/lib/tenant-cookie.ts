import { env } from 'cloudflare:workers';
import type { AstroCookies } from 'astro';
import { assinar, verificar } from './assinatura';

// Fonte SÍNCRONA de verdade do tenant ativo. Não depende da propagação do KV:
// o valor chega no próprio request, e a troca de org vale já no request seguinte.
export const NOME_COOKIE_TENANT = '__Host-pp-org';
const VIDA_S = 15 * 60; // exp curto
const RENOVAR_ANTES_S = 5 * 60; // renovação deslizante

export interface TokenTenant {
  userId: string;
  orgId: string;
  /** Tem que bater com Membership.tokenVersion; incrementar revoga. */
  tv: number;
  exp: number; // epoch em segundos
}

function segredo(): string {
  const s = env.TENANT_COOKIE_SECRET;
  // fail-CLOSED: sem segredo não há como confiar em cookie nenhum.
  if (!s || s.length < 32) throw new Error('TENANT_COOKIE_SECRET ausente ou curto demais (mín. 32)');
  return s;
}

const agoraS = () => Math.floor(Date.now() / 1000);

export async function emitirCookieTenant(cookies: AstroCookies, dados: Omit<TokenTenant, 'exp'>): Promise<void> {
  const token = await assinar({ ...dados, exp: agoraS() + VIDA_S } satisfies TokenTenant, segredo());
  cookies.set(NOME_COOKIE_TENANT, token, {
    httpOnly: true,
    secure: true, // obrigatório para o prefixo __Host-, inclusive em dev
    sameSite: 'lax',
    path: '/', // __Host-: path "/" e SEM domain
    maxAge: VIDA_S,
  });
}

export async function lerCookieTenant(cookies: AstroCookies): Promise<TokenTenant | null> {
  const bruto = cookies.get(NOME_COOKIE_TENANT)?.value;
  if (!bruto) return null;
  const tk = await verificar<TokenTenant>(bruto, segredo());
  if (!tk || typeof tk.exp !== 'number' || tk.exp <= agoraS()) return null;
  return tk;
}

export function precisaRenovar(tk: TokenTenant): boolean {
  return tk.exp - agoraS() < RENOVAR_ANTES_S;
}

export function limparCookieTenant(cookies: AstroCookies): void {
  cookies.delete(NOME_COOKIE_TENANT, { path: '/', secure: true, httpOnly: true, sameSite: 'lax' });
}
