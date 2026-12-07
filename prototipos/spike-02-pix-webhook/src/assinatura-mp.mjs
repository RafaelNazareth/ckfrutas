// Validação do header x-signature dos webhooks do Mercado Pago.
// Formato: "ts=<epoch>,v1=<hmac hex>"; manifesto: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
// HMAC-SHA256 com a "assinatura secreta" da aplicação. Conferir na documentação oficial antes de produção.
import { createHmac, timingSafeEqual } from 'node:crypto';

export function montarManifesto({ dataId, requestId, ts }) {
  // A documentação pede data.id em minúsculas quando alfanumérico.
  const id = /^[a-z0-9]+$/i.test(dataId ?? '') ? dataId.toLowerCase() : dataId;
  let manifesto = '';
  if (id) manifesto += `id:${id};`;
  if (requestId) manifesto += `request-id:${requestId};`;
  if (ts) manifesto += `ts:${ts};`;
  return manifesto;
}

export function lerHeaderAssinatura(header) {
  const partes = Object.fromEntries(String(header ?? '').split(',').map((p) => p.trim().split('=')).filter((p) => p.length === 2));
  return { ts: partes.ts, v1: partes.v1 };
}

export function validarAssinatura({ header, requestId, dataId, segredo, agoraMs = Date.now(), toleranciaMs = 10 * 60 * 1000 }) {
  const { ts, v1 } = lerHeaderAssinatura(header);
  if (!ts || !v1 || !segredo) return { valida: false, motivo: 'header ausente ou incompleto' };
  const esperado = createHmac('sha256', segredo).update(montarManifesto({ dataId, requestId, ts })).digest('hex');
  const a = Buffer.from(esperado, 'hex');
  const b = Buffer.from(v1, 'hex');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { valida: false, motivo: 'assinatura não confere' };
  // ts em segundos ou milissegundos, conforme a fonte: normaliza para ms.
  const tsMs = ts.length > 11 ? Number(ts) : Number(ts) * 1000;
  if (Math.abs(agoraMs - tsMs) > toleranciaMs) return { valida: false, motivo: 'timestamp fora da tolerância (possível replay)' };
  return { valida: true };
}

export function assinar({ dataId, requestId, segredo, ts = String(Math.floor(Date.now() / 1000)) }) {
  const v1 = createHmac('sha256', segredo).update(montarManifesto({ dataId, requestId, ts })).digest('hex');
  return `ts=${ts},v1=${v1}`;
}
