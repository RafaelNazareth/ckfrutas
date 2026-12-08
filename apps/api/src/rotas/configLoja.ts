import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { tipoChavePix } from '@frutas/dominio';
import { exigir, validar } from '../http.ts';
import { lerConfigLoja, salvarConfigLoja } from '../configLoja.ts';
import { formasAceitas } from '../pagamento/gateway.ts';

/**
 * Configuração da loja pela tela (doc 32, item A): dados que aparecem no site, chave Pix e regras de entrega.
 * Só ADMIN altera (`loja.configurar`); qualquer logado lê (o caixa e o painel usam nome/WhatsApp).
 */
const textoOpcional = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v ?? null);

const schemaConfig = z.object({
  nome: z.string().trim().min(1, 'informe o nome da loja').max(80),
  descricao: textoOpcional(200),
  whatsapp: textoOpcional(30).refine((v) => !v || /^\d{10,11}$/.test(v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')), {
    message: 'WhatsApp: informe DDD + número (10 ou 11 dígitos)',
  }).transform((v) => (v ? v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '') : null)),
  endereco: textoOpcional(300),
  cidade: textoOpcional(60),
  horario: textoOpcional(200),
  cnpj: textoOpcional(30),
  politicaTroca: textoOpcional(2000),
  pixChave: textoOpcional(100).refine((v) => !v || tipoChavePix(v) !== null, {
    message: 'chave Pix inválida: use CPF, CNPJ, telefone, e-mail ou chave aleatória',
  }),
  pixNomeRecebedor: textoOpcional(80),
  retiradaAtiva: z.boolean(),
  entregaAtiva: z.boolean(),
  taxaEntregaFixaCentavos: z.number().int().min(0).max(100_000).nullable(),
  pedidoMinimoCentavos: z.number().int().min(0).max(10_000_000),
  entregaObservacao: textoOpcional(500),
});

export async function rotasConfigLoja(app: FastifyInstance): Promise<void> {
  const { banco, gateway } = app;

  app.get('/api/config/loja', async (req) => {
    exigir(req, 'consulta.catalogo');
    return { ...(await lerConfigLoja(banco)), gateway: gateway.nome, pagamentos: formasAceitas(gateway) };
  });

  app.put('/api/config/loja', async (req) => {
    const usuario = exigir(req, 'loja.configurar');
    const dados = validar(schemaConfig, req.body);
    const salvo = await salvarConfigLoja(banco, dados, usuario.id);
    return { ...salvo, gateway: gateway.nome, pagamentos: formasAceitas(gateway) };
  });
}
