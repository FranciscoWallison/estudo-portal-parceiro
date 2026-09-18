// Token assinado com HMAC-SHA256: base64url(payload JSON) + "." + base64url(assinatura).
// A verificação usa crypto.subtle.verify, que compara em tempo constante.
const encoder = new TextEncoder();
const chaves = new Map<string, Promise<CryptoKey>>(); // importKey não é I/O: pode ficar em memória

function chave(segredo: string): Promise<CryptoKey> {
  let k = chaves.get(segredo);
  if (!k) {
    k = crypto.subtle.importKey('raw', encoder.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, [
      'sign',
      'verify',
    ]);
    chaves.set(segredo, k);
  }
  return k;
}

function paraBase64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deBase64url(texto: string): Uint8Array<ArrayBuffer> {
  const b64 = texto.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(texto.length / 4) * 4, '=');
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function assinar(payload: object, segredo: string): Promise<string> {
  const corpo = paraBase64url(encoder.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('HMAC', await chave(segredo), encoder.encode(corpo));
  return `${corpo}.${paraBase64url(new Uint8Array(sig))}`;
}

/** Devolve o payload só se a assinatura confere; qualquer malformação vira null. */
export async function verificar<T>(token: string, segredo: string): Promise<T | null> {
  const partes = token.split('.');
  if (partes.length !== 2 || !partes[0] || !partes[1]) return null;
  const [corpo, sig] = partes;
  try {
    const ok = await crypto.subtle.verify('HMAC', await chave(segredo), deBase64url(sig), encoder.encode(corpo));
    if (!ok) return null;
    return JSON.parse(new TextDecoder().decode(deBase64url(corpo))) as T;
  } catch {
    return null;
  }
}
