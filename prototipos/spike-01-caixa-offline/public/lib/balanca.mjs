// Códigos EAN-13 e etiquetas de balança.
// O layout real da etiqueta depende do modelo da balança (Q-004b) — por isso tudo aqui é configurável.

export function digitoEan13(dozeDigitos) {
  if (!/^\d{12}$/.test(dozeDigitos)) throw new Error('EAN-13 precisa de 12 dígitos antes do verificador');
  let soma = 0;
  for (let i = 0; i < 12; i++) soma += Number(dozeDigitos[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (soma % 10)) % 10);
}

export function comDigito(dozeDigitos) {
  return dozeDigitos + digitoEan13(dozeDigitos);
}

export function ean13Valido(codigo) {
  return /^\d{13}$/.test(codigo) && digitoEan13(codigo.slice(0, 12)) === codigo[12];
}

export const CONFIG_BALANCA_PADRAO = Object.freeze({
  prefixo: '2',          // etiquetas de uso interno costumam começar com 2
  digitosProduto: 5,     // código do produto na balança (PLU)
  digitosValor: 5,       // valor antes do dígito verificador
  tipoValor: 'peso',     // 'peso' (gramas) ou 'preco' (centavos)
});

// Layout assumido: [prefixo][produto][preenchimento?][valor][DV], total de 13 dígitos.
// Retorna null quando o código não é uma etiqueta de balança.
export function lerEtiquetaBalanca(codigo, config = CONFIG_BALANCA_PADRAO) {
  if (!ean13Valido(codigo) || !codigo.startsWith(config.prefixo)) return null;
  const inicioProduto = config.prefixo.length;
  const codigoProduto = codigo.slice(inicioProduto, inicioProduto + config.digitosProduto);
  const valor = Number(codigo.slice(12 - config.digitosValor, 12));
  if (config.tipoValor === 'peso') return { codigoProduto, quantidadeMil: valor };
  return { codigoProduto, precoTotalCentavos: valor };
}

export function montarEtiquetaBalanca(codigoProduto, valor, config = CONFIG_BALANCA_PADRAO) {
  const meio = 12 - config.prefixo.length - config.digitosProduto - config.digitosValor;
  const base = config.prefixo + codigoProduto.padStart(config.digitosProduto, '0') + '0'.repeat(meio)
    + String(valor).padStart(config.digitosValor, '0');
  return comDigito(base);
}
