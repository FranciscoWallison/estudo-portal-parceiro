import { lerObjetoJson } from './config-store';

export interface Tenant {
  id: string;
  nome: string;
  status: 'ATIVO' | 'SUSPENSO';
  corPrimaria: string;
}

export interface Membership {
  userId: string;
  tenantId: string;
  papeis: string[];
  /** Incrementar revoga todo cookie emitido para esta membership. */
  tokenVersion: number;
}

export interface Snapshot {
  version: number;
  publishedAt: string;
  config: {
    tenants: Record<string, Tenant>;
    memberships: Membership[];
  };
  /** Payload NATIVO do GrowthBook, sem tradução (ver plano §2). */
  growthbook: unknown;
}

// "Workers do not allow I/O from outside a request context": nenhuma leitura de
// armazenamento pode rodar no escopo do módulo. O memo é preenchido no primeiro
// request e reaproveitado pelo isolate.
const PONTEIRO_TTL_MS = 5_000;
const porVersao = new Map<number, Snapshot>(); // config/v{n}.json é imutável: nunca invalida
let atual: { version: number; conferidoEm: number } | null = null;
let revalidando: Promise<void> | null = null;

async function lerJson<T>(chave: string): Promise<T> {
  const obj = await lerObjetoJson<T>(chave);
  if (!obj) throw new Error(`snapshot: objeto ausente no armazenamento: ${chave}`);
  return obj;
}

async function carregarVersao(version: number): Promise<Snapshot> {
  const cached = porVersao.get(version);
  if (cached) return cached;
  const snap = await lerJson<Snapshot>(`config/v${version}.json`);
  if (snap.version !== version) {
    throw new Error(`snapshot: config/v${version}.json declara version ${snap.version}`);
  }
  porVersao.set(version, snap);
  return snap;
}

async function conferirPonteiro(): Promise<void> {
  const { version } = await lerJson<{ version: number }>('_ptr.json');
  await carregarVersao(version); // aquece antes de trocar o ponteiro em memória
  atual = { version, conferidoEm: Date.now() };
}

/**
 * Snapshot vigente. O primeiro request do isolate espera a leitura; os seguintes
 * recebem a versão em memória na hora e, se o ponteiro passou do TTL, a conferência
 * roda em background via waitUntil. Falha na revalidação mantém a última versão boa.
 */
export async function obterSnapshot(cf: ExecutionContext): Promise<Snapshot> {
  if (!atual) {
    await conferirPonteiro();
  } else if (Date.now() - atual.conferidoEm > PONTEIRO_TTL_MS && !revalidando) {
    revalidando = conferirPonteiro()
      .catch((e) => console.error('snapshot: revalidação falhou, mantendo última versão boa', e))
      .finally(() => {
        revalidando = null;
      });
    cf.waitUntil(revalidando);
  }
  return porVersao.get(atual!.version)!;
}

export function membershipValida(
  snap: Snapshot,
  userId: string,
  tenantId: string,
  tokenVersion: number,
): { membership: Membership; tenant: Tenant } | null {
  const membership = snap.config.memberships.find((m) => m.userId === userId && m.tenantId === tenantId);
  if (!membership || membership.tokenVersion !== tokenVersion) return null;
  const tenant = snap.config.tenants[tenantId];
  if (!tenant || tenant.status !== 'ATIVO') return null;
  return { membership, tenant };
}

export function membershipsDoUsuario(snap: Snapshot, userId: string) {
  return snap.config.memberships
    .filter((m) => m.userId === userId)
    .map((m) => ({ ...m, tenant: snap.config.tenants[m.tenantId] }))
    .filter((m) => m.tenant?.status === 'ATIVO');
}
