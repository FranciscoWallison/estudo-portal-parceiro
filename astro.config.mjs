// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';

export default defineConfig({
  output: 'server',
  adapter: cloudflare(),
  integrations: [react()],
  session: {
    // O adapter provisiona o KV (binding SESSION) sozinho. A sessão guarda só
    // dado NÃO crítico: o tenant ativo vive no cookie assinado (src/lib/tenant-cookie.ts),
    // porque o KV é eventualmente consistente e um MISS faz o Astro gerar sessão nova.
    cookie: { name: '__Host-astro-session', secure: true, sameSite: 'lax', path: '/' },
  },
});
