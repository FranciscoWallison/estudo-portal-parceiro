#!/usr/bin/env bash
# Spike Zero — passos 3, 5 e 6 contra o worker local (wrangler dev na porta 8788).
set -u
BASE="${BASE:-http://127.0.0.1:8788}"
ORIGIN="-H Origin:${BASE}"
JAR="$(mktemp)"; H="$(mktemp)"; B="$(mktemp)"
ok=0; falha=0
passa() { echo "  PASSOU  $1"; ok=$((ok+1)); }
falhou() { echo "  FALHOU  $1  -> $2"; falha=$((falha+1)); }
checa() { if eval "$2"; then passa "$1"; else falhou "$1" "$3"; fi; }
req() { curl -s -D "$H" -o "$B" -b "$JAR" -c "$JAR" "$@"; }
status() { head -1 "$H" | awk '{print $2}'; }
header() { grep -i "^$1:" "$H" | head -1 | cut -d' ' -f2- | tr -d '\r'; }

echo "== Guarda e cache =="
req "$BASE/"
checa "GET / sem cookie redireciona para /login" '[ "$(status)" = 302 ] && [ "$(header location)" = /login ]' "$(status) $(header location)"
req "$BASE/login"
checa "GET /login é private, no-store" '[ "$(header cache-control)" = "private, no-store" ]' "$(header cache-control)"
checa "form de Action posta para a PRÓPRIA URL (?_action=), não para /_actions/*" 'grep -q "action=\"?_action=entrar\"" "$B"' "$(grep -o 'action="[^"]*"' "$B" | head -1)"

echo "== Login e troca de organização (PRG) =="
req -X POST $ORIGIN -F userId=u-contador "$BASE/login?_action=entrar"
checa "login responde 303 (POST/Redirect/GET)" '[ "$(status)" = 303 ]' "$(status)"
checa "login emite __Host-pp-org" 'grep -qi "set-cookie: __Host-pp-org=" "$H"' "sem cookie"
checa "cookie do tenant tem Secure, HttpOnly, Path=/ e nenhum Domain" \
  'c=$(grep -i "set-cookie: __Host-pp-org=" "$H"); echo "$c" | grep -qi secure && echo "$c" | grep -qi httponly && echo "$c" | grep -qi "path=/" && ! echo "$c" | grep -qi domain' "$(grep -i 'set-cookie: __Host-pp-org' "$H")"
req "$BASE/"
checa "GET / mostra ACME com snapshot v1" 'grep -q "ACME Distribuidora" "$B" && grep -q ">v1<" "$B"' "$(grep -o 'data-testid="tenant">[^<]*' "$B")"

deterministico=1
for i in $(seq 1 20); do
  alvo=globo; nome="Globo Peças"; [ $((i % 2)) -eq 0 ] && { alvo=acme; nome="ACME Distribuidora"; }
  req -X POST $ORIGIN -F tenantId=$alvo "$BASE/?_action=trocarOrg"
  [ "$(status)" = 303 ] || { deterministico=0; echo "    troca $i: status $(status)"; break; }
  req "$BASE/"   # navegação IMEDIATA após a troca
  grep -q "$nome" "$B" || { deterministico=0; echo "    troca $i: esperava $nome, veio $(grep -o 'data-testid="tenant">[^<]*' "$B")"; break; }
done
checa "20 trocas seguidas: request imediato SEMPRE vê a org nova (passo 6)" '[ $deterministico = 1 ]' "não determinístico"

echo "== Ataques =="
# Estado agora: u-contador na ACME (troca 20 foi para acme).
req -X POST $ORIGIN -F tenantId=zeta "$BASE/_actions/trocarOrg"
checa "RPC direto em /_actions/trocarOrg para org de OUTRO parceiro -> 403 FORBIDDEN" \
  '[ "$(status)" = 403 ] && grep -q FORBIDDEN "$B"' "$(status) $(head -c 200 "$B")"
req -X POST $ORIGIN -F tenantId=globo "$BASE/_actions/trocarOrg"
checa "controle: RPC para org onde ele É membro -> 200" '[ "$(status)" = 200 ]' "$(status) $(head -c 200 "$B")"
req -X POST -F tenantId=acme "$BASE/?_action=trocarOrg"
checa "POST de form sem Origin (CSRF) é recusado" '[ "$(status)" = 403 ]' "$(status)"

token=$(awk -F'	' '$6=="__Host-pp-org"{print $7}' "$JAR")
checa "pré-condição: token extraído do cookie jar" '[ -n "$token" ] && [ "${token#*.}" != "$token" ]' "token vazio: o teste abaixo passaria por ausência de caso"
curl -s -D "$H" -o "$B" -H "Cookie: __Host-pp-org=${token}" "$BASE/"
checa "controle: token ORIGINAL enviado pelo mesmo caminho -> 200 com tenant"   '[ "$(status)" = 200 ] && grep -q "data-testid=\"tenant\"" "$B"' "$(status) $(header location)"
corpo=${token%%.*}; sig=${token#*.}
adulterado=$(printf '%s' "$corpo" | tr '_-' '/+' | awk '{n=length($0)%4; if(n==2)$0=$0"=="; else if(n==3)$0=$0"="; print}'   | base64 -d 2>/dev/null | sed 's/"orgId":"[a-z]*"/"orgId":"zeta"/' | base64 -w0 | tr '/+' '_-' | tr -d '=')
checa "pré-condição: payload adulterado é não-vazio e diferente do original"   '[ -n "$adulterado" ] && [ "$adulterado" != "$corpo" ] && printf "%s" "$adulterado" | tr "_-" "/+" | base64 -d 2>/dev/null | grep -q zeta' "adulteração não aconteceu"
curl -s -D "$H" -o "$B" -H "Cookie: __Host-pp-org=${adulterado}.${sig}" "$BASE/"
checa "cookie com orgId adulterado (assinatura original) é rejeitado -> /login"   '[ "$(status)" = 302 ] && [ "$(header location)" = /login ]' "$(status) $(header location)"

echo "== Revogação via snapshot versionado (v2 remove u-contador da ACME) =="
req -X POST $ORIGIN -F tenantId=acme "$BASE/?_action=trocarOrg"; req "$BASE/"
checa "pré-condição: está na ACME" 'grep -q "ACME Distribuidora" "$B"' "$(grep -o 'data-testid="tenant">[^<]*' "$B")"
node scripts/publicar-config.mjs 2 ${PUBLICAR_FLAGS:-} >/dev/null 2>&1
# REVOGA_TIMEOUT_S: 15 s basta no local; no KV de produção a propagação pode passar de 60 s.
TIMEOUT_S="${REVOGA_TIMEOUT_S:-15}"
t0=$(date +%s%N); revogado=0; tentativas=0
while [ $(( ($(date +%s%N) - t0) / 1000000000 )) -lt "$TIMEOUT_S" ]; do
  tentativas=$((tentativas+1))
  req "$BASE/"
  if [ "$(status)" = 302 ] && [ "$(header location)" = "/organizacoes?motivo=sem_acesso" ]; then revogado=1; break; fi
  sleep 1
done
ms=$(( ($(date +%s%N) - t0) / 1000000 ))
echo "    (revogação observada após ${ms} ms e ${tentativas} requests; limite ${TIMEOUT_S}s)"
checa "após publicar v2, perde a ACME sem novo login" '[ $revogado = 1 ]' "não revogou em ${TIMEOUT_S}s"
req "$BASE/organizacoes"
checa "seletor lista só Globo (a identidade segue válida)" 'grep -q "Globo Peças" "$B" && ! grep -q "ACME Distribuidora" "$B"' "$(grep -o 'data-testid="org-[a-z]*"' "$B" | tr '\n' ' ')"
req -X POST $ORIGIN -F tenantId=acme "$BASE/_actions/trocarOrg"
checa "RPC para a ACME agora é 403" '[ "$(status)" = 403 ]' "$(status)"
req -X POST $ORIGIN -F tenantId=globo "$BASE/?_action=trocarOrg"; req "$BASE/"
checa "consegue seguir para a Globo" 'grep -q "Globo Peças" "$B" && grep -q ">v2<" "$B"' "$(grep -o 'data-testid="tenant">[^<]*' "$B")"

node scripts/publicar-config.mjs 1 ${PUBLICAR_FLAGS:-} >/dev/null 2>&1   # restaura v1
rm -f "$JAR" "$H" "$B"
echo; echo "RESULTADO: $ok passaram, $falha falharam"
[ $falha -eq 0 ]
