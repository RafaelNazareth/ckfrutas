<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

use Frutas\Dominio\Permissoes;

/** Uma requisição HTTP já interpretada (equivale ao FastifyRequest que as rotas usam). */
final class Req
{
    /** @var array{id:string,nome:string,login:string,perfil:string}|null */
    public ?array $usuario = null;
    /** @var array<string, array<string, bool>> ajustes de permissão da ADMIN (perfil => acao => permitido) */
    public array $ajustes = [];
    /** @var array<string, string> parâmetros do caminho (:id) */
    public array $params = [];
    /** Opções da rota casada (ex.: ['idempotente' => true]). */
    public array $opcoesRota = [];

    /**
     * @param array<string, string> $query  query string (valores sempre texto, como no Fastify)
     * @param array<string, string> $cabecalhos nomes em minúsculas
     * @param mixed $corpo JSON decodificado (array associativo/lista/escalar) ou null; corpo cru em $corpoCru
     */
    public function __construct(
        public readonly string $metodo,
        public readonly string $caminho,
        public readonly array $query,
        public readonly array $cabecalhos,
        public readonly mixed $corpo,
        public readonly string $corpoCru,
        public readonly string $ip,
        public readonly Banco $banco,
        public readonly array $config,
    ) {
    }

    public function cabecalho(string $nome): ?string
    {
        return $this->cabecalhos[strtolower($nome)] ?? null;
    }

    /** Token "Bearer" do cabeçalho Authorization ('' se não tiver). */
    public function token(): string
    {
        $a = $this->cabecalho('authorization') ?? '';
        return str_starts_with($a, 'Bearer ') ? trim(substr($a, 7)) : '';
    }

    /** Garante login e permissão para a ação (exigir() da API em Node). */
    public function exigir(string $acao): array
    {
        if ($this->usuario === null) {
            throw new ErroHttp(401, 'faça login');
        }
        if (!Permissoes::podeComAjustes($this->ajustes, $this->usuario['perfil'], $acao)) {
            throw new ErroHttp(403, 'seu perfil não tem permissão para esta ação');
        }
        return $this->usuario;
    }

    /** Valida o parâmetro :id como UUID. */
    public function id(string $nome = 'id'): string
    {
        $d = V::validar(V::object([$nome => V::string()->uuid()]), $this->params);
        return $d[$nome];
    }
}
