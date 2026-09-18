import { env } from 'cloudflare:workers';

// Costura de armazenamento do snapshot de config. O middleware e o loader não sabem onde
// os objetos moram. R2 é o destino do plano; Workers KV é a alternativa gratuita que não
// exige ativar o R2 na conta.
//
// ATENÇÃO ao trocar para KV: escritas levam "até 60 segundos ou mais" para aparecer em
// outras localidades, e buscas por chave INEXISTENTE também ficam em cache. Por isso o
// objeto imutável config/v{n}.json é sempre publicado ANTES do ponteiro.
type Bindings = { CONFIG_R2?: R2Bucket; CONFIG_KV?: KVNamespace };

export function backendConfig(): 'r2' | 'kv' {
  const e = env as unknown as Bindings;
  if (e.CONFIG_R2) return 'r2';
  if (e.CONFIG_KV) return 'kv';
  throw new Error('config: nenhum binding de armazenamento (CONFIG_R2 ou CONFIG_KV) no wrangler.jsonc');
}

/** Lê um objeto JSON; null quando a chave não existe (ou ainda não propagou, no KV). */
export async function lerObjetoJson<T>(chave: string): Promise<T | null> {
  const e = env as unknown as Bindings;
  if (backendConfig() === 'r2') {
    const obj = await e.CONFIG_R2!.get(chave);
    return obj ? obj.json<T>() : null;
  }
  return e.CONFIG_KV!.get<T>(chave, { type: 'json' });
}
