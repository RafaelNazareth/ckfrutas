import { describe, expect, it } from 'vitest';
import { resolverFotoUrl } from './foto.ts';

describe('resolverFotoUrl', () => {
  it('caminho da API ganha o endereço da API (o site mora em outro domínio)', () => {
    expect(resolverFotoUrl('/api/loja/fotos/abc', 'https://api.ckfrutas.com.br')).toBe('https://api.ckfrutas.com.br/api/loja/fotos/abc');
  });
  it('endereço completo e arquivo local da demonstração ficam como estão', () => {
    expect(resolverFotoUrl('https://exemplo.com/a.jpg', 'https://api.x')).toBe('https://exemplo.com/a.jpg');
    expect(resolverFotoUrl('./fotos/1-banana-prata.webp', undefined)).toBe('./fotos/1-banana-prata.webp');
  });
  it('sem foto, null', () => {
    expect(resolverFotoUrl(null, 'https://api.x')).toBeNull();
    expect(resolverFotoUrl('', 'https://api.x')).toBeNull();
  });
});
