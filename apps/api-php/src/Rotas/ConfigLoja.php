<?php
declare(strict_types=1);

namespace Frutas\Rotas;

use Frutas\Dominio\Pix;
use Frutas\Nucleo\App;
use Frutas\Nucleo\Req;
use Frutas\Nucleo\V;
use Frutas\Servicos\ConfigLoja as ServicoConfigLoja;
use Frutas\Servicos\Pagamento;

/**
 * Configuração da loja pela tela (apps/api/src/rotas/configLoja.ts; doc 32, item A): dados do site, chave Pix e
 * regras de entrega. Só ADMIN altera (`loja.configurar`); qualquer logado lê (`consulta.catalogo`).
 */
final class ConfigLoja
{
    private static function textoOpcional(int $max): V
    {
        return V::string()->limpo()->trim()->max($max)->nullable()->optional();
    }

    /** WhatsApp: só dígitos, sem o 55 na frente quando sobra DDD + número (igual ao TS). */
    private static function digitosWhats(string $v): string
    {
        return (string) preg_replace('/^55(?=\d{10,11}$)/', '', (string) preg_replace('/\D/', '', $v));
    }

    private static function schema(): V
    {
        return V::object([
            'nome' => V::string()->limpo()->trim()->min(1, 'informe o nome da loja')->max(80)->regex('/[\p{L}\p{N}]/u', 'o nome precisa ter letras ou números'),
            'descricao' => self::textoOpcional(200),
            'whatsapp' => self::textoOpcional(30)
                ->refine(static fn ($v) => $v === '' || preg_match('/^\d{10,11}$/', self::digitosWhats($v)) === 1,
                    'WhatsApp: informe DDD + número (10 ou 11 dígitos)')
                ->transform(static fn ($v) => $v === '' ? null : self::digitosWhats($v)),
            'endereco' => self::textoOpcional(300),
            'cidade' => self::textoOpcional(60),
            'horario' => self::textoOpcional(200),
            'cnpj' => self::textoOpcional(30),
            'politicaTroca' => self::textoOpcional(2000),
            'pixChave' => self::textoOpcional(100)->refine(
                static fn ($v) => $v === '' || Pix::tipoChave($v) !== null,
                'chave Pix inválida: use CPF, CNPJ, telefone, e-mail ou chave aleatória',
            ),
            'pixNomeRecebedor' => self::textoOpcional(80),
            'retiradaAtiva' => V::boolean(),
            'entregaAtiva' => V::boolean(),
            'taxaEntregaFixaCentavos' => V::number()->int()->min(0)->max(100_000)->nullable(),
            'pedidoMinimoCentavos' => V::number()->int()->min(0)->max(10_000_000),
            'entregaObservacao' => self::textoOpcional(500),
        ]);
    }

    private static function comGateway(array $config, array $c): array
    {
        return $c + ['gateway' => Pagamento::nome($config), 'pagamentos' => Pagamento::formasAceitas($config)];
    }

    public static function registrar(App $app): void
    {
        $app->get('/api/config/loja', static function (Req $req) {
            $req->exigir('consulta.catalogo');
            return self::comGateway($req->config, ServicoConfigLoja::ler($req->banco));
        });

        $app->put('/api/config/loja', static function (Req $req) {
            $usuario = $req->exigir('loja.configurar');
            $d = V::validar(self::schema(), $req->corpo);
            $salvo = ServicoConfigLoja::salvar($req->banco, $d, $usuario['id']);
            return self::comGateway($req->config, $salvo);
        });
    }
}
