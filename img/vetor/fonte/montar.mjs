import fs from 'node:fs';
const G = JSON.parse(fs.readFileSync('glifos.json', 'utf8'));

const defs = (id = '') => `
  <defs>
    <linearGradient id="ouro${id}" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="#fff3b0"/>
      <stop offset="0.28" stop-color="#f3c94a"/>
      <stop offset="0.55" stop-color="#c58b17"/>
      <stop offset="0.72" stop-color="#f6d56a"/>
      <stop offset="1" stop-color="#9c6810"/>
    </linearGradient>
    <linearGradient id="ouroEscuro${id}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#b8820f"/>
      <stop offset="1" stop-color="#7a5208"/>
    </linearGradient>
  </defs>`;

// Coroa em caixa local 200 x 92 (topo das bolinhas em y≈0).
const coroa = (g) => `
  <g fill="url(#${g})">
    <path d="M30 70 L14 30 L44 50 L58 18 L84 44 L100 8 L116 44 L142 18 L156 50 L186 30 L170 70 Z"/>
    <rect x="26" y="74" width="148" height="14" rx="5"/>
    <circle cx="14" cy="26" r="8"/><circle cx="58" cy="14" r="8"/><circle cx="100" cy="6" r="9"/>
    <circle cx="142" cy="14" r="8"/><circle cx="186" cy="26" r="8"/>
  </g>`;

// Frutas chapadas (caixa local ~ 300 x 170), inspiradas no arranjo do logo.
const frutas = `
  <g>
    <ellipse cx="88" cy="40" rx="30" ry="13" fill="#2f8f3a" transform="rotate(-30 88 40)"/>
    <ellipse cx="208" cy="38" rx="30" ry="13" fill="#2f8f3a" transform="rotate(28 208 38)"/>
    <ellipse cx="150" cy="22" rx="12" ry="26" fill="#3fa34a"/>
    <circle cx="150" cy="58" r="34" fill="#f39a1e"/><circle cx="140" cy="46" r="10" fill="#ffc35a" opacity=".7"/>
    <!-- kiwi -->
    <circle cx="58" cy="118" r="44" fill="#7a4e22"/><circle cx="58" cy="118" r="38" fill="#7cbf2a"/>
    <circle cx="58" cy="118" r="14" fill="#f4f7d8"/>
    <g fill="#1d1d1d">${Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return `<ellipse cx="${(58 + Math.cos(a) * 21).toFixed(1)}" cy="${(118 + Math.sin(a) * 21).toFixed(1)}" rx="2.6" ry="4.2" transform="rotate(${(a * 180 / Math.PI + 90).toFixed(0)} ${(58 + Math.cos(a) * 21).toFixed(1)} ${(118 + Math.sin(a) * 21).toFixed(1)})"/>`; }).join('')}</g>
    <!-- maracujá -->
    <circle cx="150" cy="104" r="42" fill="#6b2142"/><circle cx="150" cy="104" r="35" fill="#f6efe2"/>
    <circle cx="150" cy="104" r="28" fill="#f2b51f"/>
    <g fill="#3a2410">${Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2 + 0.3; return `<circle cx="${(150 + Math.cos(a) * 15).toFixed(1)}" cy="${(104 + Math.sin(a) * 15).toFixed(1)}" r="3.2"/>`; }).join('')}<circle cx="150" cy="104" r="4"/></g>
    <!-- morango grande -->
    <path d="M112 128 C 100 112, 118 98, 140 104 C 162 98, 180 112, 168 128 C 160 150, 150 166, 140 172 C 130 166, 120 150, 112 128 Z" fill="#e0262b"/>
    <path d="M126 106 L140 96 L154 106 L146 104 L140 112 L134 104 Z" fill="#2f8f3a"/>
    <g fill="#ffd34d">${[[124,122],[140,120],[156,122],[130,138],[150,138],[140,154]].map(([x,y]) => `<ellipse cx="${x}" cy="${y}" rx="1.8" ry="3"/>`).join('')}</g>
    <!-- framboesa -->
    <circle cx="214" cy="96" r="30" fill="#d81f3c"/>
    <g fill="#f0546b">${[[204,86],[220,84],[230,98],[212,104],[198,102],[222,112]].map(([x,y]) => `<circle cx="${x}" cy="${y}" r="5"/>`).join('')}</g>
    <!-- amora e mirtilos -->
    <circle cx="236" cy="134" r="22" fill="#24142e"/>
    <g fill="#3e2a52">${[[228,126],[242,126],[236,138],[226,140],[246,140]].map(([x,y]) => `<circle cx="${x}" cy="${y}" r="5.5"/>`).join('')}</g>
    <circle cx="210" cy="152" r="18" fill="#2c3f72"/><circle cx="204" cy="146" r="4" fill="#6f86c4"/>
    <circle cx="262" cy="160" r="16" fill="#2c3f72"/><circle cx="257" cy="155" r="3.5" fill="#6f86c4"/>
  </g>`;

const SC = 0.52, SK = 0.43; // C maior que o K, como no logo
const xK = 0.53 * G.C.w * SC;
function monograma({ comFrutas, g }) {
  // C em x=0, K sobreposto a partir de 44% da largura do C; base em y=430.
  const yBase = 455;
  const cxC = (G.C.w * SC) / 2;
  return `
  <g transform="translate(${(cxC - 100 * 1.05).toFixed(1)} 0) scale(1.05)">${coroa(g)}</g>
  <g fill="url(#${g})">
    <path transform="translate(0 ${yBase}) scale(${SC})" d="${G.C.d}"/>
    <path transform="translate(${xK.toFixed(1)} ${yBase}) scale(${SK})" d="${G.K.d}"/>
  </g>
  ${comFrutas ? `<g transform="translate(-6 300) scale(1.08)">${frutas}</g>` : ''}`;
}
// bbox aproximada do monograma: x -10..(xK + K.w*S) , y 0..452
const largMono = xK + G.K.w * SK;

function svg(vb, corpo, extra = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" role="img" aria-label="CK Frutas"${extra}>${corpo}</svg>\n`;
}

// 1) Monograma com frutas, fundo transparente
fs.writeFileSync('marca-ck.svg', svg(`-30 -10 ${largMono + 60} 510`, defs() + monograma({ comFrutas: true, g: 'ouro' })));
// 1b) Monograma simples (coroa + CK), fundo transparente — para tamanhos pequenos (menu, barra do caixa)
fs.writeFileSync('marca-ck-simples.svg', svg(`-6 -4 ${largMono + 12} 472`, defs() + monograma({ comFrutas: false, g: 'ouro' })));
// 2) Ícone: só coroa + CK, fundo preto (favicon, PWA)
const lado = 560;
const tx = (lado - largMono) / 2, ty = (lado - 465) / 2;
fs.writeFileSync('icone.svg', svg(`0 0 ${lado} ${lado}`, defs() + `<rect width="${lado}" height="${lado}" rx="112" fill="#0a0a0a"/><g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)})">${monograma({ comFrutas: false, g: 'ouro' })}</g>`));
// 2b) maskable: sem cantos, conteúdo menor (zona segura 80%)
fs.writeFileSync('icone-maskable.svg', svg(`0 0 ${lado} ${lado}`, defs() + `<rect width="${lado}" height="${lado}" fill="#0a0a0a"/><g transform="translate(${lado/2} ${lado/2}) scale(0.72) translate(${-largMono/2} -232)">${monograma({ comFrutas: false, g: 'ouro' })}</g>`));

// 3) Logo horizontal (monograma + FRUTAS + linha + DISTRIBUIDORA)
function horizontal(corDist, corLinha) {
  const sF = 0.13, xT = largMono + 24, yF = 320;           // FRUTAS: altura 700*0.13 = 91
  const larguraF = G.FRUTAS.w * sF;
  const sS = larguraF / G.FRESCAS.w;                        // subtítulo com a mesma largura de FRUTAS
  const yS = yF + 12 + 700 * sS;
  const sD = 0.034, larguraD = G.DIST.w * sD, yD = yS + 62;
  const xD = xT + (larguraF - larguraD) / 2;
  const total = xT + larguraF + 20;
  return svg(`-30 -10 ${total + 30} 510`, defs() + monograma({ comFrutas: true, g: 'ouro' }) + `
  <g fill="url(#ouro)">
    <path transform="translate(${xT} ${yF}) scale(${sF})" d="${G.FRUTAS.d}"/>
    <path transform="translate(${xT} ${yS.toFixed(1)}) scale(${sS.toFixed(5)})" d="${G.FRESCAS.d}"/>
  </g>
  <rect x="${xT + 40}" y="${(yS + 22).toFixed(1)}" width="${larguraF - 80}" height="3" fill="${corLinha}"/>
  <path fill="${corLinha}" d="M${xT + larguraF / 2 - 12} ${(yS + 23.5).toFixed(1)} l12 -8 l12 8 l-12 8 z"/>
  <rect x="${xT + 10}" y="${(yD - 11).toFixed(1)}" width="${(larguraD > 0 ? (xD - xT - 26) : 0).toFixed(1)}" height="3" fill="${corLinha}"/>
  <rect x="${(xD + larguraD + 16).toFixed(1)}" y="${(yD - 11).toFixed(1)}" width="${(xD - xT - 26).toFixed(1)}" height="3" fill="${corLinha}"/>
  <path fill="${corDist}" transform="translate(${xD.toFixed(1)} ${yD.toFixed(1)}) scale(${sD})" d="${G.DIST.d}"/>`);
}
fs.writeFileSync('logo-ck-frutas.svg', horizontal('#ffffff', '#d9a62c'));
fs.writeFileSync('logo-ck-frutas-claro.svg', horizontal('#1a1a1a', '#b07d12'));
console.log('ok', largMono);
