<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\FiadoExtrato;
use Frutas\Dominio\RelatoriosDominio;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Banco;
use Frutas\Nucleo\ErroHttp;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\Resposta;
use Frutas\Nucleo\Util;
use Frutas\Nucleo\V;

/** Fiado do atacado (apps/api/src/rotas/fiado.ts). */
final class Fiado
{
    /** Saldo devedor do cliente (débitos − pagamentos), alias `l` = lancamento_fiado. Também usado em Relatorios. */
    public const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO_DEBITO', 'CARTAO_CREDITO', 'TRANSFERENCIA'];
    public const SQL_SALDO = "SUM(CASE WHEN l.tipo IN ('PAGAMENTO','ESTORNO_DEBITO') THEN -l.valor_centavos ELSE l.valor_centavos END)";

    /** Permissão necessária por tipo de lançamento. */
    private const PERMISSAO_POR_TIPO = [
        'SALDO_INICIAL' => 'fiado.saldo_inicial',
        'DEBITO' => 'atacado.lancar_entrega',
        'PAGAMENTO' => 'fiado.receber_pagamento',
        'ESTORNO_PAGAMENTO' => 'fiado.estornar',
        'ESTORNO_DEBITO' => 'fiado.estornar',
    ];

    /** O que cada estorno pode estornar. */
    private const ESTORNAVEL = [
        'ESTORNO_PAGAMENTO' => ['PAGAMENTO'],
        'ESTORNO_DEBITO' => ['DEBITO', 'SALDO_INICIAL'],
    ];

    /** instanteOpcional do http.ts: ISO com fuso, sem futuro (> 5 min) e sem data absurda no passado (Util::instanteLancamento). */
    private static function instanteOpcional(): V
    {
        return Util::instanteLancamento()->optional();
    }

    private static function paraDominio(array $l): array
    {
        $r = [
            'id' => $l['id'],
            'clienteId' => $l['cliente_id'],
            'tipo' => $l['tipo'],
            'valor' => RelatoriosDominio::limitar($l['valor_centavos']), // saturado: gigante gravado não vira float
        ];
        if ($l['descricao'] !== null) {
            $r['descricao'] = $l['descricao']; // undefined no TS: a chave some do JSON
        }
        $r['formaPagamento'] = $l['forma_pagamento'];
        $r['estornaId'] = $l['estorna_id'];
        $r['usuarioNome'] = $l['usuario_nome'];
        $r['ocorridoEm'] = $l['ocorrido_em'];
        return $r;
    }

    private static function lancamentosDoCliente(Banco $db, string $clienteId): array
    {
        $linhas = $db->query(
            'SELECT l.id, l.cliente_id, l.tipo, l.valor_centavos, l.descricao, l.forma_pagamento, l.estorna_id, l.ocorrido_em,
                    u.nome AS usuario_nome
               FROM lancamento_fiado l JOIN usuario u ON u.id = l.usuario_id
              WHERE l.cliente_id = ? ORDER BY l.ocorrido_em, l.id',
            [$clienteId],
        );
        return array_map([self::class, 'paraDominio'], $linhas);
    }

    private static function exigirCliente(Banco $db, string $id): array
    {
        $c = $db->uma('SELECT id, nome, tipo FROM cliente WHERE id = ?', [$id]);
        if ($c === null) {
            throw new ErroHttp(404, 'cliente não encontrado');
        }
        return $c;
    }

    public static function registrar(App $app): void
    {
        /** Lançar no fiado: saldo inicial (caderno), entrega (débito), pagamento, estornos. */
        $app->post('/api/clientes/:id/lancamentos', static function (Req $req) {
            // Login antes de validar o corpo: anônimo recebe 401, não a lista de campos (injecao-04).
            // A permissão depende do tipo, então o exigir() específico continua logo depois da validação.
            if ($req->usuario === null) {
                throw new ErroHttp(401, 'faça login');
            }
            $clienteId = strtolower($req->id());
            $d = V::validar(V::object([
                'tipo' => V::enum(FiadoExtrato::TIPOS),
                'valorCentavos' => V::number()->int()->positive()->max(10_000_000_000),
                'descricao' => V::string()->limpo()->trim()->max(500)->optional(),
                // Só as formas que a tela oferece (apps/web fiado/logica.ts FORMAS_PAGAMENTO_FIADO); antes era texto livre
                // sem limpeza (achado injecao-06-residual-2). PROVISÓRIO: lista final com a cliente (Q-006/Q-018).
                'formaPagamento' => V::enum(self::FORMAS_PAGAMENTO)->optional(),
                'ocorridoEm' => self::instanteOpcional(),
                'estornaId' => V::string()->uuid()->optional(),
            ]), $req->corpo);
            $usuario = $req->exigir(self::PERMISSAO_POR_TIPO[$d['tipo']]);
            $estornaId = isset($d['estornaId']) ? strtolower($d['estornaId']) : null;
            $id = Util::uuidv7();
            $req->banco->transacao(static function (Banco $tx) use ($clienteId, $d, $usuario, $id, $estornaId) {
                self::exigirCliente($tx, $clienteId);
                if ($d['tipo'] === 'SALDO_INICIAL') {
                    // Um saldo inicial (dívida do caderno) por cliente: importar a planilha duas vezes não pode dobrar a dívida.
                    $tx->query('SELECT id FROM cliente WHERE id = ? FOR UPDATE', [$clienteId]);
                    $v = $tx->uma(
                        "SELECT COALESCE(SUM(s.valor_centavos - COALESCE((SELECT SUM(e.valor_centavos) FROM lancamento_fiado e WHERE e.estorna_id = s.id), 0)), 0) AS vivo
                           FROM lancamento_fiado s WHERE s.cliente_id = ? AND s.tipo = 'SALDO_INICIAL'",
                        [$clienteId],
                    );
                    if (Util::num($v['vivo'] ?? 0) > 0) {
                        throw new ErroHttp(400, 'este cliente já tem saldo inicial; para corrigir, estorne o saldo inicial antigo e lance o valor certo');
                    }
                }
                $estornaveis = self::ESTORNAVEL[$d['tipo']] ?? null;
                if ($estornaveis !== null) {
                    if ($estornaId === null) {
                        throw new ErroHttp(400, 'informe qual lançamento está sendo estornado (estornaId)');
                    }
                    $original = $tx->uma('SELECT tipo, valor_centavos, cliente_id FROM lancamento_fiado WHERE id = ? FOR UPDATE', [$estornaId]);
                    if ($original === null || strtolower($original['cliente_id']) !== $clienteId) {
                        throw new ErroHttp(404, 'lançamento original não encontrado');
                    }
                    if (!in_array($original['tipo'], $estornaveis, true)) {
                        throw new ErroHttp(400, "{$d['tipo']} não pode estornar um lançamento do tipo {$original['tipo']}");
                    }
                    $ja = $tx->uma('SELECT COALESCE(SUM(valor_centavos), 0) AS ja FROM lancamento_fiado WHERE estorna_id = ?', [$estornaId]);
                    if (Util::num($ja['ja'] ?? 0) + $d['valorCentavos'] > Util::num($original['valor_centavos'])) {
                        throw new ErroHttp(400, 'o estorno ultrapassa o valor do lançamento original');
                    }
                } elseif ($estornaId !== null) {
                    throw new ErroHttp(400, 'estornaId só vale para estornos');
                }
                $tx->executar(
                    'INSERT INTO lancamento_fiado (id, cliente_id, tipo, valor_centavos, descricao, forma_pagamento, estorna_id, usuario_id, ocorrido_em)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, NOW(3)))',
                    [
                        $id, $clienteId, $d['tipo'], $d['valorCentavos'], $d['descricao'] ?? null, $d['formaPagamento'] ?? null,
                        $estornaId, $usuario['id'], isset($d['ocorridoEm']) ? Util::instante($d['ocorridoEm']) : null,
                    ],
                );
            });
            return Resposta::json(['id' => $id], 201);
        });

        $app->get('/api/clientes/:id/lancamentos', static function (Req $req) {
            $req->exigir('consulta.fiado');
            $id = strtolower($req->id());
            self::exigirCliente($req->banco, $id);
            return self::lancamentosDoCliente($req->banco, $id);
        });

        /** Extrato semanal (ter–dom, fechado na segunda) que contém a data informada (padrão: hoje). */
        $app->get('/api/clientes/:id/extrato', static function (Req $req) {
            $req->exigir('consulta.fiado');
            $id = strtolower($req->id());
            $q = V::validar(V::object(['data' => V::string()->date()->optional()]), $req->query);
            $cliente = self::exigirCliente($req->banco, $id);
            $lancamentos = self::lancamentosDoCliente($req->banco, $id);
            $extrato = FiadoExtrato::gerar($id, $lancamentos, $q['data'] ?? Util::dataLocal(Util::agora()));
            return ['cliente' => $cliente] + $extrato;
        });

        /** Quem deve quanto (saldo atual de todos os clientes com saldo ≠ 0). */
        $app->get('/api/fiado/saldos', static function (Req $req) {
            $req->exigir('consulta.fiado');
            $linhas = $req->banco->query(
                'SELECT c.id, c.nome, c.tipo, ' . self::SQL_SALDO . ' AS saldo, MAX(l.ocorrido_em) AS ultimo
                   FROM cliente c JOIN lancamento_fiado l ON l.cliente_id = c.id
                  GROUP BY c.id, c.nome, c.tipo
                 HAVING ' . self::SQL_SALDO . ' <> 0
                  ORDER BY saldo DESC',
            );
            return array_map(static fn ($l) => [
                'clienteId' => $l['id'],
                'nome' => $l['nome'],
                'tipo' => $l['tipo'],
                'saldoCentavos' => Util::num($l['saldo']),
                'ultimoLancamentoEm' => $l['ultimo'],
            ], $linhas);
        });
    }
}
