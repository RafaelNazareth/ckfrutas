import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, comQuery, definirAoExpirarSessao, enviarArquivo, ErroApi, gravarToken, lerToken } from './cliente.ts';

function respostaJson(status: number, corpo?: unknown): Response {
  return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status });
}

function armazenamentoFalso(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

const bloqueado = () => {
  throw new DOMException('bloqueado', 'SecurityError');
};

beforeEach(() => {
  vi.stubGlobal('localStorage', armazenamentoFalso());
});
afterEach(() => {
  vi.unstubAllGlobals();
  definirAoExpirarSessao(null);
});

describe('api()', () => {
  it('envia o token e o corpo em JSON', async () => {
    gravarToken('abc');
    const fetchFalso = vi.fn(async (_url: string, _init: RequestInit) => respostaJson(201, { id: '1' }));
    vi.stubGlobal('fetch', fetchFalso);
    const r = await api<{ id: string }>('POST', '/api/clientes', { nome: 'Zé' });
    expect(r).toEqual({ id: '1' });
    const [url, init] = fetchFalso.mock.calls[0]!;
    expect(url).toBe('/api/clientes');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer abc');
    expect(init.body).toBe('{"nome":"Zé"}');
  });

  it('204 devolve undefined', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
    await expect(api('POST', '/api/auth/logout')).resolves.toBeUndefined();
  });

  it('erro HTTP vira ErroApi com a mensagem do servidor e os detalhes por campo', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respostaJson(400, { erro: 'dados inválidos', detalhes: [{ campo: 'nome', mensagem: 'obrigatório' }] })),
    );
    const e = await api('POST', '/api/clientes', {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroApi);
    expect((e as ErroApi).message).toBe('dados inválidos');
    expect((e as ErroApi).status).toBe(400);
    expect((e as ErroApi).porCampo()).toEqual({ nome: 'obrigatório' });
  });

  it('401 limpa o token e avisa a sessão', async () => {
    gravarToken('vencido');
    const aoExpirar = vi.fn();
    definirAoExpirarSessao(aoExpirar);
    vi.stubGlobal('fetch', vi.fn(async () => respostaJson(401, { erro: 'faça login' })));
    await expect(api('GET', '/api/clientes')).rejects.toThrow('faça login');
    expect(lerToken()).toBeNull();
    expect(aoExpirar).toHaveBeenCalledOnce();
  });

  it('401 no login (senha errada) não derruba a sessão', async () => {
    const aoExpirar = vi.fn();
    definirAoExpirarSessao(aoExpirar);
    vi.stubGlobal('fetch', vi.fn(async () => respostaJson(401, { erro: 'login ou senha inválidos' })));
    await expect(api('POST', '/api/auth/login', { login: 'a', senha: 'b' })).rejects.toThrow('login ou senha inválidos');
    expect(aoExpirar).not.toHaveBeenCalled();
  });

  it('falha de rede vira ErroApi status 0', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('failed'))));
    const e = await api('GET', '/api/clientes').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroApi);
    expect((e as ErroApi).status).toBe(0);
  });

  it('localStorage indisponível não quebra', () => {
    vi.stubGlobal('localStorage', { getItem: bloqueado, setItem: bloqueado, removeItem: bloqueado });
    expect(() => gravarToken('x')).not.toThrow();
    expect(lerToken()).toBeNull();
  });
});

describe('enviarArquivo()', () => {
  it('manda o Blob cru com o Content-Type dele e o token', async () => {
    gravarToken('abc');
    const fetchFalso = vi.fn(async (_url: string, _init: RequestInit) => respostaJson(200, { fotoUrl: '/api/loja/fotos/1' }));
    vi.stubGlobal('fetch', fetchFalso);
    const foto = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' });
    const r = await enviarArquivo<{ fotoUrl: string }>('POST', '/api/produtos/p1/foto', foto);
    expect(r).toEqual({ fotoUrl: '/api/loja/fotos/1' });
    const [url, init] = fetchFalso.mock.calls[0]!;
    expect(url).toBe('/api/produtos/p1/foto');
    const cab = init.headers as Record<string, string>;
    expect(cab.Authorization).toBe('Bearer abc');
    expect(cab['Content-Type']).toBe('image/webp');
    expect(init.body).toBe(foto);
  });

  it('erro do servidor e 401 seguem a mesma regra da api()', async () => {
    gravarToken('vencido');
    const aoExpirar = vi.fn();
    definirAoExpirarSessao(aoExpirar);
    vi.stubGlobal('fetch', vi.fn(async () => respostaJson(413, { erro: 'foto muito grande' })));
    const e = await enviarArquivo('POST', '/api/produtos/p1/foto', new Blob(['x'], { type: 'image/jpeg' })).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroApi);
    expect((e as ErroApi).status).toBe(413);
    expect((e as ErroApi).message).toBe('foto muito grande');
    vi.stubGlobal('fetch', vi.fn(async () => respostaJson(401, { erro: 'faça login' })));
    await expect(enviarArquivo('POST', '/api/produtos/p1/foto', new Blob(['x']))).rejects.toThrow('faça login');
    expect(aoExpirar).toHaveBeenCalledOnce();
  });
});

describe('comQuery', () => {
  it('ignora vazios', () => {
    expect(comQuery('/api/clientes', { busca: 'zé', tipo: undefined, incluirInativos: false })).toBe(
      '/api/clientes?busca=z%C3%A9&incluirInativos=false',
    );
    expect(comQuery('/api/x', {})).toBe('/api/x');
  });
});
