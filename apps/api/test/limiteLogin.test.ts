import { describe, expect, it } from 'vitest';
import { LimiteLogin } from '../src/limiteLogin.ts';

describe('LimiteLogin (tentativas de senha errada)', () => {
  const MIN = 60_000;
  it('bloqueia depois de 5 erros seguidos no mesmo login e endereço, por 15 minutos', () => {
    let agora = 0;
    const l = new LimiteLogin({ agora: () => agora });
    for (let i = 0; i < 5; i++) {
      expect(l.bloqueadoAte('ketlyn', '1.1.1.1')).toBeNull();
      l.falhou('ketlyn', '1.1.1.1');
    }
    expect(l.bloqueadoAte('ketlyn', '1.1.1.1')).toBe(15 * MIN);
    expect(l.bloqueadoAte('KETLYN', '1.1.1.1')).toBe(15 * MIN);
    // De outro endereço o login segue entrando: um anônimo não tranca a conta de outra pessoa (auth-02).
    expect(l.bloqueadoAte('ketlyn', '9.9.9.9')).toBeNull();
    agora = 15 * MIN;
    expect(l.bloqueadoAte('ketlyn', '1.1.1.1')).toBeNull();
  });
  it('acerto zera a contagem do login', () => {
    const l = new LimiteLogin({ agora: () => 0 });
    for (let i = 0; i < 4; i++) l.falhou('ana', 'ip');
    l.acertou('ana', 'ip');
    for (let i = 0; i < 4; i++) l.falhou('ana', 'ip');
    expect(l.bloqueadoAte('ana', 'ip')).toBeNull();
  });
  it('um mesmo endereço tentando muitos logins diferentes também é bloqueado', () => {
    const l = new LimiteLogin({ agora: () => 0 });
    for (let i = 0; i < 20; i++) l.falhou(`login${i}`, '6.6.6.6');
    expect(l.bloqueadoAte('outro', '6.6.6.6')).not.toBeNull();
    expect(l.bloqueadoAte('outro', '7.7.7.7')).toBeNull();
  });
  it('erros antigos (fora da janela de 15 min) não contam', () => {
    let agora = 0;
    const l = new LimiteLogin({ agora: () => agora });
    for (let i = 0; i < 4; i++) l.falhou('bia', 'ip');
    agora = 16 * MIN;
    l.falhou('bia', 'ip');
    expect(l.bloqueadoAte('bia', 'ip')).toBeNull();
  });
});
