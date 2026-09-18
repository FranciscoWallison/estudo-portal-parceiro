// Publica um snapshot de config: primeiro o objeto imutável, depois o ponteiro.
// Uso: node scripts/publicar-config.mjs <versao> [--remote]
//   sem --remote: KV local do miniflare (.wrangler/state), usado pelo wrangler dev
//   com --remote: KV de produção do binding CONFIG_KV
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const versao = Number(process.argv[2]);
const remoto = process.argv.includes('--remote');
if (!Number.isInteger(versao) || versao < 1) throw new Error('uso: publicar-config.mjs <versao> [--remote]');

// Chama o JS do wrangler direto com o node atual: sem shell, argumentos não são concatenados.
const WRANGLER = 'node_modules/wrangler/bin/wrangler.js';
const alvo = remoto ? ['--remote'] : ['--local', '--persist-to', '.wrangler/state'];
const put = (chave, arquivo) =>
  execFileSync(process.execPath, [WRANGLER, 'kv', 'key', 'put', chave, '--path', arquivo, '--binding', 'CONFIG_KV', ...alvo],
    { stdio: ['ignore', 'ignore', 'inherit'] });

put(`config/v${versao}.json`, `config-fixtures/v${versao}.json`); // 1. imutável
const ptr = join(mkdtempSync(join(tmpdir(), 'ptr-')), '_ptr.json');
writeFileSync(ptr, JSON.stringify({ version: versao }));
put('_ptr.json', ptr); // 2. ponteiro por último
console.log(`publicado: v${versao} (${remoto ? 'KV remoto' : 'KV local'})`);
