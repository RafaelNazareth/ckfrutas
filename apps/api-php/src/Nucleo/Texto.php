<?php
declare(strict_types=1);

namespace Frutas\Nucleo;

/**
 * Saneamento ÚNICO de texto digitado (nomes, observações, endereços), achados injecao-06 e injecao-06-residual (17/12/2026).
 * Sem isso, um nome com U+202E (RLO) aparece invertido no painel, no cupom e no comprovante, e um caractere de controle
 * quebra a impressão térmica ou o CSV. Vale para clientes, produtos, fornecedores, categorias, usuários e pedido público.
 *
 * - Controles C0/C1 (\p{Cc}: U+0000–U+001F, U+007F–U+009F) viram ESPAÇO (um TAB não gruda as palavras).
 *   Em texto multilinha a quebra de linha fica: \r\n e \r viram \n; U+2028/U+2029 viram \n.
 * - Marcas invisíveis SOMEM: toda a categoria \p{Cf} (formatação: U+200B–U+200F, U+061C, U+202A–U+202E, U+2060–U+2069,
 *   U+FEFF, U+00AD, U+180E, marcas "tag" U+E0000...) e os "preenchimentos" Hangul que parecem espaço vazio
 *   (U+115F, U+1160, U+3164, U+FFA0) — achado injecao-06-residual-2. Exceção: U+200D (ZWJ) ENTRE dois emojis fica
 *   (👨‍🌾 é um emoji só); ZWJ solto sai.
 * - U+2028/U+2029 (separador de linha/parágrafo) em texto de uma linha viram espaço.
 * - Espaços repetidos que sobrarem NÃO são juntados: o texto do usuário muda o mínimo (só o que foi removido).
 *   Exceção: espaço que ficou no lugar de um controle colado a outro espaço é absorvido (ex.: "da\u0007 Silva" → "da Silva").
 * - UTF-8 inválido: os bytes inválidos viram U+FFFD (nada chega ao banco quebrado).
 */
final class Texto
{
    /** Emoji (com modificador de tom/VS16 opcional) — lado esquerdo e direito do ZWJ que fica. */
    private const EMOJI = '\p{Extended_Pictographic}';
    private const EMOJI_ANTIGO = '[\x{2600}-\x{27BF}\x{1F000}-\x{1FAFF}]';
    private const INVISIVEIS_MODELO = '/(?!(?<=[%1$s\x{FE0F}\x{1F3FB}-\x{1F3FF}])\x{200D}(?=%1$s))[\p{Cf}\x{115F}\x{1160}\x{3164}\x{FFA0}]/u';

    /**
     * Regex das marcas invisíveis. \p{Extended_Pictographic} pede PCRE2 ≥ 10.40; numa hospedagem com PCRE mais antiga a
     * regex não compilaria e preg_replace devolveria null (texto inteiro apagado!), então cai para faixas fixas de emoji.
     */
    private static function invisiveis(): string
    {
        static $re = null;
        if ($re === null) {
            $re = sprintf(self::INVISIVEIS_MODELO, self::EMOJI);
            if (@preg_match($re, '') === false) {
                $re = sprintf(self::INVISIVEIS_MODELO, self::EMOJI_ANTIGO);
            }
        }
        return $re;
    }

    /** true se o texto tem controle (\p{Cc}) ou marca invisível (ver limpar()) — p.ex. para recusar em vez de limpar. */
    public static function temInvisivel(string $s): bool
    {
        return !mb_check_encoding($s, 'UTF-8') || preg_match('/\p{Cc}/u', $s) === 1 || preg_match(self::invisiveis(), $s) === 1;
    }

    public static function limpar(string $s, bool $multilinha = false): string
    {
        if (!mb_check_encoding($s, 'UTF-8')) {
            $s = mb_convert_encoding($s, 'UTF-8', 'UTF-8');
        }
        $s = (string) preg_replace(self::invisiveis(), '', $s);
        if ($multilinha) {
            $s = str_replace(["\r\n", "\r"], "\n", $s);
            $s = (string) preg_replace('/[\x{2028}\x{2029}]/u', "\n", $s);
            // Controle (menos \n) vira espaço; se já há espaço ao lado, some.
            $s = (string) preg_replace('/ ?[^\P{Cc}\n]+ ?/u', ' ', $s);
            return $s;
        }
        $s = (string) preg_replace('/[\x{2028}\x{2029}]/u', ' ', $s);
        return (string) preg_replace('/ ?\p{Cc}+ ?/u', ' ', $s);
    }

    /** Igual a limpar(), mas deixa passar o que não é texto (para validação estilo "zod", que confere o tipo depois). */
    public static function limparSeTexto(mixed $v, bool $multilinha = false): mixed
    {
        return is_string($v) ? self::limpar($v, $multilinha) : $v;
    }
}
