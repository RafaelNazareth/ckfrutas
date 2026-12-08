import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { podeComAjustes, type Acao, type AjustesPermissao, type Perfil } from '@frutas/dominio';
import type { Permissoes } from './permissoes.ts';
import type { Banco } from './banco.ts';
import type { GatewayPagamento } from './pagamento/gateway.ts';

export interface UsuarioSessao {
  id: string;
  nome: string;
  login: string;
  perfil: Perfil;
}

declare module 'fastify' {
  interface FastifyRequest {
    usuario: UsuarioSessao | null;
    /** Ajustes de permissão da ADMIN, postos pelo onRequest (app.ts). Sem `req.server` de propósito: a API de
     * bolso do navegador (packages/api-navegador) não tem. */
    ajustesPermissao: AjustesPermissao | null;
  }
  interface FastifyInstance {
    banco: Banco;
    /** Gateway de pagamento da loja online (PAGAMENTO_GATEWAY; padrão simulado). */
    gateway: GatewayPagamento;
    /** Ajustes de permissão da ADMIN (doc 32 item G). */
    permissoes: Permissoes;
  }
  interface FastifyContextConfig {
    /** Rota segura para reenviar (ex.: sincronização de vendas): falha no COMMIT responde 503 "reenvie". */
    idempotente?: boolean;
    /** Rota pública da loja (/api/loja/*): métodos liberados no CORS para qualquer origem (rotas/loja.ts). */
    corsLoja?: string;
  }
}

export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    mensagem: string,
    readonly detalhes?: unknown,
  ) {
    super(mensagem);
    this.name = 'ErroHttp';
  }
}

/**
 * Estado do servidor que não deveria existir (cadastro corrompido, operação sem venda…): não é culpa do pedido.
 * O handler global responde 500 "erro interno" e loga como erro; na sincronização do caixa a venda fica sem
 * resposta e é reenviada depois.
 */
export class ErroIntegridade extends Error {
  constructor(mensagem: string, options?: { cause?: unknown }) {
    super(mensagem, options);
    this.name = 'ErroIntegridade';
  }
}

export function validar<S extends z.ZodType>(schema: S, dado: unknown): z.infer<S> {
  const r = schema.safeParse(dado);
  if (!r.success) {
    throw new ErroHttp(
      400,
      'dados inválidos',
      r.error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
    );
  }
  return r.data;
}

/** Garante login e permissão para a ação (dominio/permissoes.ts; matriz provisória em doc 16 §16.8). */
export function exigir(req: FastifyRequest, acao: Acao): UsuarioSessao {
  if (!req.usuario) throw new ErroHttp(401, 'faça login');
  if (!podeComAjustes(req.ajustesPermissao ?? {}, req.usuario.perfil, acao)) throw new ErroHttp(403, 'seu perfil não tem permissão para esta ação');
  return req.usuario;
}

export const parametroId = z.object({ id: z.uuid() });

/** Instante informado pelo cliente: aceita passado (lançar histórico do caderno), recusa futuro (> 5 min). */
export const instanteOpcional = z.iso
  .datetime({ offset: true })
  .optional()
  .refine((v) => v === undefined || Date.parse(v) <= Date.now() + 5 * 60_000, 'data no futuro não é permitida');
