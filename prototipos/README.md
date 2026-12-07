# Protótipos descartáveis (spikes)

> ⚠ **Código descartável.** Serve só para testar riscos técnicos antes do projeto real.
> **Não** é a base do sistema, **não** deve ir para produção e **não** reflete requisitos aprovados.
> Autorizado pelo desenvolvedor em 28/10/2026.

| Spike | Risco testado | Refs. na análise |
|---|---|---|
| [spike-01-caixa-offline](spike-01-caixa-offline/) | Leitor USB (HID) numa página web; caixa funcionando sem internet; fila de sincronização sem perda nem duplicidade; estoque negativo por venda offline + pedido online; leitura de etiqueta de balança | R-01, R-04, R-05, R-10; docs 10 e 11 |
| [spike-02-pix-webhook](spike-02-pix-webhook/) | Criação de cobrança Pix, confirmação por webhook com validação de assinatura, deduplicação de eventos, reserva de estoque com expiração | R-03; F.6; RN-PAG, RN-RES |

Os dois rodam com **Node.js 24, sem instalar dependências** (`npm test` / `npm start` dentro de cada pasta).
Foram escritos em JavaScript (ESM) para rodar direto no navegador sem etapa de build. O projeto real usará **React + TypeScript** (D-08).
