import { GrowthBookClient, type FeatureApiResponse, type UserScopedGrowthBook } from '@growthbook/growthbook';
import type { Snapshot } from './snapshot';

// Um cliente por versão de snapshot. initSync é síncrono e sem I/O: o payload NATIVO já
// veio no envelope do R2. O portal nunca fala com o GrowthBook em runtime.
const clientes = new Map<number, GrowthBookClient>();

export function clienteGrowthBook(snap: Snapshot): GrowthBookClient {
  let c = clientes.get(snap.version);
  if (!c) {
    c = new GrowthBookClient().initSync({ payload: snap.growthbook as FeatureApiResponse });
    clientes.set(snap.version, c);
    for (const v of clientes.keys()) if (v !== snap.version) clientes.delete(v);
  }
  return c;
}

/** Instância por request. `id` = usuário (unidade USER); tenantId disponível para condições. */
export function growthBookDoUsuario(snap: Snapshot, userId: string, tenantId: string): UserScopedGrowthBook {
  return clienteGrowthBook(snap).createScopedInstance({ attributes: { id: userId, tenantId } });
}
