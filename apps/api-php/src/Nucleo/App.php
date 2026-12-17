<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

use Frutas\Dominio\Permissoes;

/**
 * A API (equivale a apps/api/src/app.ts): roteador, login pela sessão, tratamento de erros igual ao da API em Node.
 * Cada grupo de rotas é uma classe em src/Rotas com `public static function registrar(App $app): void`.
 */
final class App
{
    /** Grupos de rotas, na mesma ordem do app.ts. */
    public const GRUPOS = [
        \Frutas\Rotas\Auth::class,
        \Frutas\Rotas\Usuarios::class,
        \Frutas\Rotas\Produtos::class,
        \Frutas\Rotas\Clientes::class,
        \Frutas\Rotas\Fiado::class,
        \Frutas\Rotas\Estoque::class,
        \Frutas\Rotas\Vendas::class,
        \Frutas\Rotas\Loja::class,
        \Frutas\Rotas\Pedidos::class,
        \Frutas\Rotas\Relatorios::class,
        \Frutas\Rotas\Caixa::class,
        \Frutas\Rotas\ConfigLoja::class,
        \Frutas\Rotas\PermissoesRotas::class,
        \Frutas\Rotas\Cupons::class,
        \Frutas\Rotas\AviseMe::class,
        \Frutas\Rotas\Despesas::class,
        \Frutas\Rotas\Fiscal::class,
    ];

    /** @var list<array{metodo:string, regex:string, nomes:list<string>, fn:callable, opcoes:array}> */
    private array $rotas = [];

    public function __construct(public readonly array $config)
    {
        foreach (self::GRUPOS as $g) {
            if (class_exists($g)) {
                $g::registrar($this);
            }
        }
        if (!empty($config['teste'])) {
            \Frutas\Rotas\Teste::registrar($this);
        }
    }

    public function get(string $caminho, callable $fn, array $opcoes = []): void
    {
        $this->rota('GET', $caminho, $fn, $opcoes);
    }

    public function post(string $caminho, callable $fn, array $opcoes = []): void
    {
        $this->rota('POST', $caminho, $fn, $opcoes);
    }

    public function put(string $caminho, callable $fn, array $opcoes = []): void
    {
        $this->rota('PUT', $caminho, $fn, $opcoes);
    }

    public function patch(string $caminho, callable $fn, array $opcoes = []): void
    {
        $this->rota('PATCH', $caminho, $fn, $opcoes);
    }

    public function delete(string $caminho, callable $fn, array $opcoes = []): void
    {
        $this->rota('DELETE', $caminho, $fn, $opcoes);
    }

    public function options(string $caminho, callable $fn, array $opcoes = []): void
    {
        $this->rota('OPTIONS', $caminho, $fn, $opcoes);
    }

    /**
     * Opções de rota:
     *  - 'idempotente' => true   rota segura para reenviar (falha no COMMIT responde 503 "reenvie")
     *  - 'limiteCorpo' => bytes  limite do corpo (padrão 1 000 000, como o Fastify da API em Node)
     *  - 'cors' => 'GET, POST, OPTIONS'  rota pública do site: CORS para qualquer origem
     *  - 'corpoBruto' => true    aceita corpo não-JSON (ex.: bytes da foto); a rota lê $req->corpoCru
     */
    public function rota(string $metodo, string $caminho, callable $fn, array $opcoes = []): void
    {
        $nomes = [];
        $regex = preg_replace_callback('#:([a-zA-Z_][a-zA-Z0-9_]*)|([^:]+)#', static function ($m) use (&$nomes) {
            if (($m[1] ?? '') !== '') {
                $nomes[] = $m[1];
                return '([^/]+)';
            }
            return preg_quote($m[2], '#');
        }, $caminho);
        $this->rotas[] = ['metodo' => $metodo, 'regex' => '#^' . $regex . '$#', 'nomes' => $nomes, 'fn' => $fn, 'opcoes' => $opcoes];
    }

    /** Atende a requisição atual do PHP (index.php). */
    public function atender(): void
    {
        $metodo = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
        $uri = $_SERVER['REQUEST_URI'] ?? '/';
        $caminho = rawurldecode(parse_url($uri, PHP_URL_PATH) ?: '/');
        $prefixo = rtrim((string) ($this->config['prefixo'] ?? ''), '/');
        if ($prefixo !== '' && str_starts_with($caminho, $prefixo)) {
            $caminho = substr($caminho, strlen($prefixo)) ?: '/';
        }
        $query = [];
        parse_str((string) (parse_url($uri, PHP_URL_QUERY) ?? ''), $query);
        $query = array_map(static fn ($v) => is_array($v) ? (string) end($v) : (string) $v, $query);
        $cabecalhos = [];
        foreach ($_SERVER as $k => $v) {
            if (str_starts_with($k, 'HTTP_')) {
                $cabecalhos[strtolower(str_replace('_', '-', substr($k, 5)))] = (string) $v;
            }
        }
        if (isset($_SERVER['CONTENT_TYPE'])) {
            $cabecalhos['content-type'] = (string) $_SERVER['CONTENT_TYPE'];
        }
        if (!isset($cabecalhos['authorization']) && isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
            $cabecalhos['authorization'] = (string) $_SERVER['REDIRECT_HTTP_AUTHORIZATION']; // Apache/CGI
        }
        $cru = (string) file_get_contents('php://input');
        $resposta = $this->processar($metodo, $caminho, $query, $cabecalhos, $cru, $this->ipDoCliente($cabecalhos));
        $this->enviar($resposta);
    }

    /** Núcleo testável: recebe a requisição já desmontada e devolve a Resposta. */
    public function processar(string $metodo, string $caminho, array $query, array $cabecalhos, string $cru, string $ip): Resposta
    {
        [$rota, $params, $metodosDoCaminho] = $this->casar($metodo, $caminho);
        $opcoes = $rota['opcoes'] ?? [];
        try {
            if ($rota === null) {
                if ($metodosDoCaminho) {
                    throw new ErroHttp(404, "Route {$metodo}:{$caminho} not found");
                }
                throw new ErroHttp(404, "Route {$metodo}:{$caminho} not found");
            }
            $limite = (int) ($opcoes['limiteCorpo'] ?? 1_000_000);
            if (strlen($cru) > $limite) {
                $mb = round($limite / (1024 * 1024), 1);
                throw new ErroHttp(413, 'envio grande demais: o limite é de ' . str_replace('.', ',', (string) $mb) . ' MB');
            }
            $corpo = null;
            if ($cru !== '') {
                $tipo = strtolower($cabecalhos['content-type'] ?? '');
                if ($tipo === '' || str_contains($tipo, 'json')) {
                    try {
                        $corpo = json_decode($cru, true, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
                    } catch (\JsonException) {
                        // O JSON.parse do Node aceita "\ud800" sem par; o PHP não. Troca por U+FFFD e tenta de novo
                        // (a regra de negócio decide depois, como na API em Node).
                        $limpo = preg_replace('/\\\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\\\u[dD][c-fC-F][0-9a-fA-F]{2})|(?<!\\\\u[dD][89abAB][0-9a-fA-F]{2})\\\\u[dD][c-fC-F][0-9a-fA-F]{2}/', '\\ufffd', $cru);
                        try {
                            $corpo = json_decode((string) $limpo, true, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
                        } catch (\JsonException) {
                            throw new ErroHttp(400, 'corpo da requisição não é um JSON válido');
                        }
                    }
                } elseif (empty($opcoes['corpoBruto'])) {
                    throw new ErroHttp(415, "Unsupported Media Type: {$tipo}");
                }
            }
            $banco = $this->banco($cabecalhos);
            $config = $this->config;
            if (!empty($config['teste']) && !empty($cabecalhos['x-teste-gateway'])) {
                // Só nos testes automáticos: escolhe o gateway por requisição (o teste em TS injetava o objeto).
                $config['pagamentoGateway'] = (string) $cabecalhos['x-teste-gateway'];
            }
            $req = new Req($metodo, $caminho, $query, $cabecalhos, $corpo, $cru, $ip, $banco, $config);
            $req->params = $params;
            $req->opcoesRota = $opcoes;
            if ($metodo !== 'OPTIONS') {
                $this->identificar($req);
            }
            $r = ($rota['fn'])($req);
            $resposta = $r instanceof Resposta ? $r : new Resposta(200, $r);
        } catch (\Throwable $e) {
            $resposta = $this->respostaDeErro($e, $opcoes, $metodo, $caminho);
        }
        if (!empty($opcoes['cors'])) {
            $resposta->cabecalhos += [
                'access-control-allow-origin' => '*',
                'access-control-allow-methods' => (string) $opcoes['cors'],
                'access-control-allow-headers' => 'content-type',
                'access-control-max-age' => '86400',
            ];
        }
        return $resposta;
    }

    private ?Banco $bancoAberto = null;

    /** Conexão (uma por requisição). Em modo de teste, o cabeçalho x-teste-banco escolhe o banco descartável. */
    public function banco(array $cabecalhos = []): Banco
    {
        if ($this->bancoAberto !== null) {
            return $this->bancoAberto;
        }
        $c = $this->config['banco'];
        if (!empty($this->config['teste']) && !empty($cabecalhos['x-teste-banco'])) {
            $nome = (string) $cabecalhos['x-teste-banco'];
            if (!preg_match('/^teste_[a-z0-9_]{1,50}$/', $nome)) {
                throw new ErroHttp(400, 'banco de teste inválido');
            }
            $c['banco'] = $nome;
        }
        return $this->bancoAberto = Banco::conectar($c);
    }

    /** Lê a sessão do token Bearer e os ajustes de permissão (onRequest do app.ts). */
    private function identificar(Req $req): void
    {
        $req->ajustes = self::carregarAjustes($req->banco);
        $token = $req->token();
        if ($token === '') {
            return;
        }
        $u = $req->banco->uma(
            'SELECT u.id, u.nome, u.login, u.perfil
               FROM sessao s JOIN usuario u ON u.id = s.usuario_id
              WHERE s.hash_token = ? AND s.expira_em > NOW(3) AND u.ativo = 1',
            [Util::hashToken($token)],
        );
        $req->usuario = $u;
    }

    /** @return array<string, array<string, bool>> */
    public static function carregarAjustes(Banco $banco): array
    {
        $ajustes = [];
        foreach ($banco->query('SELECT perfil, acao, permitido FROM permissao_ajuste') as $l) {
            if (!Permissoes::ehPerfil($l['perfil']) || $l['perfil'] === 'ADMIN' || !Permissoes::ehAcao($l['acao'])) {
                continue;
            }
            $ajustes[$l['perfil']][$l['acao']] = (bool) $l['permitido'];
        }
        return $ajustes;
    }

    /** @return array{0: ?array, 1: array<string,string>, 2: bool} */
    private function casar(string $metodo, string $caminho): array
    {
        $existeCaminho = false;
        foreach ($this->rotas as $r) {
            if (!preg_match($r['regex'], $caminho, $m)) {
                continue;
            }
            $existeCaminho = true;
            $metodoRota = $r['metodo'];
            if ($metodoRota === $metodo || ($metodo === 'HEAD' && $metodoRota === 'GET')) {
                $params = [];
                foreach ($r['nomes'] as $i => $n) {
                    $params[$n] = $m[$i + 1];
                }
                return [$r, $params, true];
            }
        }
        return [null, [], $existeCaminho];
    }

    /** Mesmo mapeamento do setErrorHandler do app.ts. */
    private function respostaDeErro(\Throwable $e, array $opcoes, string $metodo, string $caminho): Resposta
    {
        if ($e instanceof ErroHttp) {
            if ($e->status >= 500) {
                $this->log("erro {$e->status}: {$e->getMessage()}", $e);
            }
            $corpo = ['erro' => $e->getMessage()];
            if ($e->detalhes !== null) {
                $corpo['detalhes'] = $e->detalhes;
            }
            return new Resposta($e->status, $corpo, array_change_key_case($e->cabecalhos));
        }
        if ($e instanceof ErroValorInvalido) {
            return new Resposta(400, ['erro' => $e->getMessage()]);
        }
        if ($e instanceof ErroCommitIncerto && empty($opcoes['idempotente'])) {
            $this->log('falha no COMMIT: não dá para saber se a transação foi gravada', $e);
            return new Resposta(503, [
                'erro' => 'Não deu para confirmar se foi gravado. Confira o extrato/histórico antes de lançar de novo.',
                'resultadoIncerto' => true,
            ]);
        }
        $classe = ErrosBanco::classificar($e);
        if ($classe === 'TRANSITORIO') {
            $this->log('erro transitório do banco; respondido 503', $e);
            return new Resposta(503, ['erro' => 'banco de dados indisponível no momento; reenvie em instantes'], ['retry-after' => '5']);
        }
        if ($classe === 'DUPLICADO') {
            return new Resposta(409, ['erro' => 'já existe um registro com esse valor (código, login ou nome repetido)']);
        }
        if ($classe === 'REFERENCIA') {
            return new Resposta(400, ['erro' => 'referência inexistente (verifique os ids informados)']);
        }
        $this->log("erro interno em {$metodo} {$caminho}", $e);
        return new Resposta(500, ['erro' => 'erro interno']);
    }

    private function enviar(Resposta $r): void
    {
        http_response_code($r->status);
        header_remove('X-Powered-By');
        // Padrão no-store: respostas da API (clientes, fiado, relatórios) não ficam no cache de disco do PC da loja
        // (achado infra-05). Rotas que querem cache (catálogo e fotos do site) definem o próprio cache-control.
        if (!in_array('cache-control', array_map('strtolower', array_keys($r->cabecalhos)), true)) {
            header('cache-control: no-store');
        }
        foreach ($r->cabecalhos as $k => $v) {
            header($k . ': ' . $v);
        }
        if ($r->bruto !== null) {
            echo $r->bruto;
            return;
        }
        if ($r->status === 204 || $r->status === 304) {
            return;
        }
        if (!isset($r->cabecalhos['content-type'])) {
            header('content-type: application/json; charset=utf-8');
        }
        echo self::json($r->corpo);
    }

    /** JSON igual ao do Node (sem escapar barras e acentos). */
    public static function json(mixed $v): string
    {
        return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
    }

    private function ipDoCliente(array $cabecalhos): string
    {
        $ip = (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
        if (!empty($this->config['teste']) && !empty($cabecalhos['x-teste-ip'])) {
            return (string) $cabecalhos['x-teste-ip'];
        }
        if (!empty($this->config['confiarProxy']) && !empty($cabecalhos['x-forwarded-for'])) {
            // Confia em 1 salto (o proxy da hospedagem): o último endereço da lista é o que o proxy viu.
            $partes = array_map('trim', explode(',', $cabecalhos['x-forwarded-for']));
            $ultimo = end($partes);
            if ($ultimo !== false && filter_var($ultimo, FILTER_VALIDATE_IP)) {
                return $ultimo;
            }
        }
        return $ip;
    }

    public function log(string $mensagem, ?\Throwable $e = null): void
    {
        $linha = '[' . gmdate('Y-m-d H:i:s') . '] ' . $mensagem;
        if ($e !== null) {
            $linha .= ' | ' . get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine();
        }
        $arquivo = $this->config['arquivoLog'] ?? null;
        if ($arquivo) {
            @file_put_contents($arquivo, $linha . PHP_EOL, FILE_APPEND | LOCK_EX);
        } else {
            error_log($linha);
        }
    }
}
