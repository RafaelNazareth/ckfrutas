import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ErroValorInvalido, type Perfil } from '@frutas/dominio';
import type { Banco } from './banco.ts';
import { ErroHttp } from './http.ts';
import { classificarErroBanco, codigoPg as codigoPgDe, ehCommitIncerto } from './errosBanco.ts';
import { hashToken } from './util.ts';
import { rotasAuth } from './rotas/auth.ts';
import { rotasUsuarios } from './rotas/usuarios.ts';
import { rotasProdutos } from './rotas/produtos.ts';
import { rotasClientes } from './rotas/clientes.ts';
import { rotasFiado } from './rotas/fiado.ts';
import { rotasEstoque } from './rotas/estoque.ts';
import { rotasVendas } from './rotas/vendas.ts';
import { rotasLoja } from './rotas/loja.ts';
import { rotasPedidos } from './rotas/pedidos.ts';
import { rotasRelatorios } from './rotas/relatorios.ts';
import { rotasCaixa } from './rotas/caixa.ts';
import { rotasConfigLoja } from './rotas/configLoja.ts';
import { rotasPermissoes } from './rotas/permissoes.ts';
import { rotasCupons } from './rotas/cupons.ts';
import { Permissoes } from './permissoes.ts';
import { gatewayPorNome, type GatewayPagamento } from './pagamento/gateway.ts';
import { rotasAviseMe } from './rotas/aviseMe.ts';
import { rotasDespesas } from './rotas/despesas.ts';
import { rotasFiscal } from './rotas/fiscal.ts';
import { emissorPorNome, type EmissorFiscal } from './fiscal/emissor.ts';

export interface OpcoesApp {
  banco: Banco;
  logger?: FastifyServerOptions['logger'];
  /** Gateway de pagamento; ausente = escolhido por PAGAMENTO_GATEWAY (padrão 'simulado'; desconhecido = erro). */
  gateway?: GatewayPagamento;
  /** Emissor de NFC-e; ausente = escolhido por FISCAL_EMISSOR (padrão 'teste' = nota simulada; desconhecido = erro). */
  emissorFiscal?: EmissorFiscal;
}

export async function criarApp({ banco, logger = false, gateway, emissorFiscal }: OpcoesApp): Promise<FastifyInstance> {
  // Antes de tudo: PAGAMENTO_GATEWAY inválido derruba a subida com mensagem clara.
  const gatewayEscolhido = gateway ?? gatewayPorNome(process.env.PAGAMENTO_GATEWAY);
  const emissorEscolhido = emissorFiscal ?? emissorPorNome(process.env.FISCAL_EMISSOR);
  // Atrás do Caddy (deploy/), o IP real do cliente vem no X-Forwarded-For: confiar em 1 salto (o proxy).
  // Sem proxy, NÃO confiar (qualquer um poderia forjar o cabeçalho e escapar do freio de senha).
  const confiarProxy = process.env.CONFIAR_PROXY === 'sim' ? (_endereco: string, salto: number) => salto < 1 : false;
  const app = Fastify({ logger, bodyLimit: 1_000_000, trustProxy: confiarProxy });
  app.decorate('banco', banco);
  gatewayEscolhido.usarBanco?.(banco);
  const permissoes = new Permissoes();
  await permissoes.carregar(banco);
  app.decorate('permissoes', permissoes);
  app.decorate('gateway', gatewayEscolhido);
  app.decorate('emissorFiscal', emissorEscolhido);
  app.decorateRequest('usuario', null);
  app.decorateRequest('ajustesPermissao', null);

  app.addHook('onRequest', async (req) => {
    req.ajustesPermissao = permissoes.ajustes;
    const cabecalho = req.headers.authorization;
    if (!cabecalho?.startsWith('Bearer ')) return;
    const token = cabecalho.slice(7).trim();
    if (!token) return;
    const [linha] = await banco.query<{ id: string; nome: string; login: string; perfil: Perfil }>(
      `SELECT u.id, u.nome, u.login, u.perfil
         FROM sessao s JOIN usuario u ON u.id = s.usuario_id
        WHERE s.hash_token = $1 AND s.expira_em > now() AND u.ativo`,
      [hashToken(token)],
    );
    req.usuario = linha ?? null;
  });

  app.setErrorHandler((erro, req, reply) => {
    if (erro instanceof ErroHttp) {
      if (erro.status >= 500) req.log.error({ err: erro }, `erro ${erro.status}: ${erro.message}`);
      return reply.status(erro.status).send({ erro: erro.message, detalhes: erro.detalhes });
    }
    if (erro instanceof ErroValorInvalido) {
      return reply.status(400).send({ erro: erro.message });
    }
    const codigoPg = codigoPgDe(erro);
    // A conexão caiu durante o COMMIT: pode ter gravado ou não. Em rota não idempotente (fiado, estoque…),
    // "reenvie" poderia duplicar um pagamento: pede para conferir antes (503 sem retry-after).
    if (ehCommitIncerto(erro) && !req.routeOptions.config?.idempotente) {
      req.log.error({ err: erro, codigoPg }, 'falha no COMMIT: não dá para saber se a transação foi gravada');
      return reply.status(503).send({
        erro: 'Não deu para confirmar se foi gravado. Confira o extrato/histórico antes de lançar de novo.',
        resultadoIncerto: true,
      });
    }
    // Banco indisponível/conflito de transação: não é culpa do pedido; o cliente (ex.: fila do caixa) reenvia depois.
    if (classificarErroBanco(erro) === 'TRANSITORIO') {
      req.log.warn({ err: erro, codigoPg }, `erro transitório do banco (código ${codigoPg}); respondido 503`);
      return reply
        .status(503)
        .header('retry-after', '5')
        .send({ erro: 'banco de dados indisponível no momento; reenvie em instantes' });
    }
    if (codigoPg === '23505') {
      req.log.warn({ err: erro, codigoPg }, 'chave repetida (23505); respondido 409');
      return reply.status(409).send({ erro: 'já existe um registro com esse valor (código, login ou nome repetido)' });
    }
    if (codigoPg === '23503') {
      req.log.warn({ err: erro, codigoPg }, 'referência inexistente (23503); respondido 400');
      return reply.status(400).send({ erro: 'referência inexistente (verifique os ids informados)' });
    }
    if ((erro as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      // Limite por rota (ex.: foto do produto = 2 MB; o resto = 1 MB): mensagem em português com o limite.
      const limite = req.routeOptions.bodyLimit ?? 1_000_000;
      const mb = Math.round((limite / (1024 * 1024)) * 10) / 10;
      return reply.status(413).send({ erro: `envio grande demais: o limite é de ${String(mb).replace('.', ',')} MB` });
    }
    const statusFastify = (erro as { statusCode?: number }).statusCode;
    if (statusFastify && statusFastify >= 400 && statusFastify < 500) {
      return reply.status(statusFastify).send({ erro: (erro as Error).message });
    }
    req.log.error(erro);
    return reply.status(500).send({ erro: 'erro interno' });
  });

  // Saúde de verdade: confere o banco (o Docker reinicia a API e o monitoramento avisa se der 503).
  app.get('/api/saude', async (req, reply) => {
    try {
      await banco.query('SELECT 1');
      return { ok: true, banco: true };
    } catch (e) {
      req.log.error({ err: e }, 'saúde: banco não respondeu');
      return reply.status(503).send({ ok: false, banco: false });
    }
  });

  await app.register(rotasAuth);
  await app.register(rotasUsuarios);
  await app.register(rotasProdutos);
  await app.register(rotasClientes);
  await app.register(rotasFiado);
  await app.register(rotasEstoque);
  await app.register(rotasVendas);
  await app.register(rotasLoja);
  await app.register(rotasPedidos);
  await app.register(rotasRelatorios);
  await app.register(rotasCaixa);
  await app.register(rotasConfigLoja);
  await app.register(rotasPermissoes);
  await app.register(rotasCupons);
  await app.register(rotasAviseMe);
  await app.register(rotasDespesas);
  await app.register(rotasFiscal);

  return app;
}
