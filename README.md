# estudo-portal-parceiro

Estudo de arquitetura para um portal de parceiros que precisa servir **várias "versões" do mesmo produto** a partir de um único código: teste A/B, marca por cliente (white-label), features por contrato e rollout gradual com kill-switch.

Este repositório é o **Spike Zero**: um protótipo executável, feito para provar (ou derrubar) as premissas da arquitetura antes de construir o produto. Ele não é o produto.

## A ideia central: quatro eixos, quatro mecanismos

Tratar os quatro como "feature flag" é o erro mais caro desse tipo de projeto.

| | White-label | Entitlement + RBAC | Rollout / kill-switch | Experimento A/B |
|---|---|---|---|---|
| O que é | Como o cliente se parece | O que a empresa comprou / o que a pessoa pode | Decisão operacional temporária | Medição |
| Natureza | Determinístico | Determinístico | Percentual | **Aleatório** |
| Como falha | Tema padrão | Fecha o acesso | Desliga a feature | Cai no controle |
| Entra em análise causal? | Nunca | Nunca | Não | Sim |

O experimento **nunca concede acesso**: se o braço B libera algo que o A não tem, você não está medindo variante, está medindo contrato.

## Decisões que moldam o código

- **Origem única, organização ativa vinda da sessão.** Um usuário pode pertencer a vários parceiros (um contador que atende cinco clientes), e cookies, IndexedDB, Cache Storage e service worker são escopados por origem. Um domínio por parceiro obrigaria a logar N vezes e instalar N PWAs.
- **Todo HTML autenticado é `private, no-store`.** Com a organização vindo da sessão, cachear significa servir a tela de um parceiro para outro.
- **A organização ativa vive num cookie assinado (HMAC)**, não na sessão em KV: é a única forma de a troca valer já no request seguinte.
- **O payload do GrowthBook é guardado nativo**, sem tradução, dentro de um envelope versionado. Traduzir significaria reimplementar a especificação inteira, e qualquer divergência coloca o usuário na variante errada em silêncio.
- **Service worker escrito à mão**, em `NetworkOnly` para navegação. HTML em cache congela o experimento, impede o kill-switch de chegar e vaza dado entre parceiros.

## Como rodar

Requer Node >= 22.12 e uma conta Cloudflare para o `wrangler` (o desenvolvimento local roda no `workerd`, o runtime real).

```bash
npm install
cp .dev.vars.example .dev.vars   # e troque o segredo
npm run build
npm run config:local 1           # publica o snapshot de config no KV local
npm run serve:local              # http://127.0.0.1:8788
```

Usuários do login de exemplo: `u-contador` (pertence a dois parceiros), `u-ana`, `u-bia`.

## Testes

```bash
npm run test:http         # guarda de rota, PRG, ataques (RPC direto, CSRF, cookie adulterado), revogação
npm run test:browser      # cookie __Host-, hidratação, service worker, offline, fluxo de atualização
npm run test:growthbook   # SDK no workerd vs Node: 6.000 usuários, distribuição e hash
```

Todo teste negativo tem um controle positivo pelo mesmo caminho. Isso não é preciosismo: duas versões anteriores desses testes passavam por ausência de caso — um enviava um cookie vazio em vez de um cookie adulterado, e outro tinha a requisição desviada pelo service worker.

`scripts/medir-propagacao.mjs` mede, contra um deploy real, quanto tempo uma mudança de configuração leva para valer em todos os requests.

## O que o spike provou

- Tempo de inicialização do Worker: **19 ms** (limite de 1.000 ms).
- CPU da página completa em produção: mediana de **2 ms**, p95 de **5 ms**.
- O SDK do GrowthBook roda no `workerd` e atribui **idêntico ao Node** para 6.000 usuários.
- Cookie `__Host-`, service worker e página offline se comportam igual em local e em produção.

## O que o spike derrubou

**Ponteiro de versão da configuração em Workers KV não serve para revogação nem kill-switch.** Medido em produção, dentro de um único data center: depois de publicar uma versão nova, a antiga continuou sendo servida **40 vezes, até 27,4 segundos depois**. O acesso some, volta e some. Na prática, um usuário recém-revogado conseguiu chamar a ação de troca de organização e recebeu 200.

Consequência: KV (ou R2) serve para os objetos imutáveis versionados; o ponteiro, o kill-switch e a revogação precisam de armazenamento fortemente consistente (D1, Durable Object ou R2), e toda ação que muda estado revalida o vínculo do usuário nessa fonte — nunca na cópia em memória.

## Limitações conhecidas

- O login é **falso**: escolhe o usuário numa lista. Não há autenticação de verdade.
- Não há banco: tenants e memberships vivem no snapshot de configuração.
- Revogar uma membership corta aquela organização; não existe revogação da identidade inteira ("sair de todos os dispositivos").
- O payload do GrowthBook foi escrito à mão no formato do SDK, não baixado de uma conta real.
