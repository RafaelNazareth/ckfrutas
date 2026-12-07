# Spike 02 — Pix + reserva de estoque + webhook assinado

> ⚠ Protótipo **descartável**. O Mercado Pago foi usado **só como alvo do teste**; o gateway ainda não foi escolhido (D-04).

## O que ele testa
| Regra/risco | Teste |
|---|---|
| Reserva impede venda dupla entre clientes online | `loja.test.mjs` |
| Preço e estoque validados no servidor, não no navegador | `loja.test.mjs` |
| Webhook só é "aviso": status real consultado no gateway | `loja.test.mjs` |
| Webhook repetido não baixa estoque duas vezes | `loja.test.mjs` |
| Assinatura `x-signature` (HMAC-SHA256) + proteção contra replay | `assinatura.test.mjs`, `integracao.test.mjs` |
| Reserva expira e devolve estoque | `loja.test.mjs` |
| **Pix pago depois da reserva expirar** (re-reserva ou conflito `PAGO_SEM_ESTOQUE`) | `loja.test.mjs` |
| Webhook perdido → reconciliação consulta o gateway | `loja.test.mjs` |

## Rodar (Node 24, sem instalar nada)
```bash
cd prototipos/spike-02-pix-webhook
npm test     # 18 testes
npm start    # http://localhost:5174, com gateway SIMULADO
```
Na página: escolha quantidades → **Gerar Pix** → **Simular pagamento aprovado**. O gateway simulado envia um webhook assinado ao servidor e o pedido vira `PAGO`.

## Teste real no sandbox do Mercado Pago (opcional; precisa de conta)
Não foi executado: depende de credenciais. Passos:
1. Criar uma aplicação em *Mercado Pago Developers → Suas integrações* e copiar o **Access Token de teste** e a **assinatura secreta** do webhook.
2. Expor o servidor local com um túnel (ex.: `cloudflared tunnel --url http://localhost:5174`) e cadastrar `https://<túnel>/webhooks/mercadopago` como URL de notificação, tópico **Order**.
3. Rodar:
   ```bash
   MP_ACCESS_TOKEN=TEST-... MP_WEBHOOK_SECRET=... npm start
   ```
4. Gerar um Pix na página. Pela pesquisa de 28/10/2026, com pagador de nome **"APRO"** o sandbox aprova automaticamente.
5. **Conferir na documentação atual** os campos da Orders API usados em `src/gateway-mercadopago.mjs` (`/v1/orders`, `expiration_time`, `status`/`status_detail`). Esse adaptador foi escrito pela documentação e **não foi executado**.

## Decisões que este spike sugere (não aprovadas)
- Reserva = expiração do Pix + 5 min de folga. Expirou: o estoque volta, mas o pagamento tardio ainda é aceito se houver estoque.
- O webhook responde rápido. Em produção, o processamento vai para uma fila (aqui é síncrono).
- Uma rotina de **reconciliação** periódica é obrigatória, porque webhooks se perdem.
- `PAGO_SEM_ESTOQUE` exige ação humana: estorno ou contato (RN-PED-07, Q-010).
