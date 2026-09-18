/// <reference lib="webworker" />
// Service worker escrito à mão (plano §6). Bundlado por esbuild e com o manifesto de
// precache injetado por workbox-build em scripts/build-sw.mjs — sem @vite-pwa/astro.
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute, setCatchHandler } from 'workbox-routing';
import { NetworkOnly } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

cleanupOutdatedCaches();

// Precache: SÓ assets imutáveis com hash + a /offline genérica. Nenhum HTML de tenant.
precacheAndRoute(self.__WB_MANIFEST);

// Navegação: NetworkOnly. O tenant vem da sessão; HTML cacheado vazaria entre parceiros,
// congelaria o bucketing e impediria o kill-switch de chegar.
registerRoute(new NavigationRoute(new NetworkOnly()));

// Sem rede na navegação: /offline prerenderizada, sem marca nem dado de ninguém.
setCatchHandler(async ({ request }) => {
  if (request.mode === 'navigate') {
    return (await matchPrecache('/offline/')) ?? Response.error();
  }
  return Response.error();
});

// Atualização só quando a página PEDE (depois do clique do usuário). Nunca skipWaiting solto:
// ele troca o SW com abas abertas referenciando chunks que o novo precache já removeu.
self.addEventListener('message', (evento) => {
  if (evento.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});
