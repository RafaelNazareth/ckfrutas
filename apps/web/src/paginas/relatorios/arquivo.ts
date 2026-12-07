import { ErroApi, lerToken } from '../../api/cliente.ts';

/**
 * Baixa um arquivo da API (ex.: CSV) com o token da sessão. Um link comum não serve: a API exige o
 * cabeçalho Authorization. O nome vem do Content-Disposition da resposta.
 */
export async function baixarArquivo(caminho: string, nomePadrao: string): Promise<void> {
  const token = lerToken();
  let resp: Response;
  try {
    resp = await fetch(caminho, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ErroApi(0, 'Sem conexão com o servidor. Confira a internet e tente de novo.');
  }
  if (!resp.ok) {
    let mensagem = `Erro ${resp.status} no servidor.`;
    try {
      const corpo = (await resp.json()) as { erro?: unknown };
      if (typeof corpo.erro === 'string') mensagem = corpo.erro;
    } catch {
      /* resposta sem JSON: fica a mensagem padrão */
    }
    throw new ErroApi(resp.status, mensagem);
  }
  const blob = await resp.blob();
  const nome = /filename="([^"]+)"/.exec(resp.headers.get('content-disposition') ?? '')?.[1] ?? nomePadrao;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
