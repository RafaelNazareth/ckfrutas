import { randomUUID } from 'node:crypto';
import {
  dataLocal,
  diaDaSemana,
  somarDias,
  totalItem,
  type ContaRecebimento,
  type FormaPagamento,
  type Unidade,
} from '@frutas/dominio';

/**
 * Dados de DEMONSTRAÇÃO (telas da retaguarda não ficarem vazias): `semearDemo()`.
 * Fala com a API via HTTP (fetch) — não toca no banco diretamente. NUNCA rodar contra produção.
 * Usado pelo terminal (semear-demo.ts, ambiente de DEV) e pela demonstração do GitHub Pages
 * (packages/api-navegador: a API roda dentro do navegador e o fetch é interceptado).
 *
 *   npm run semear-demo -w @frutas/api
 *   API_URL=http://127.0.0.1:3333 ADMIN_LOGIN=ketlyn ADMIN_SENHA=... npm run semear-demo -w @frutas/api
 *
 * Variáveis: API_URL (padrão http://127.0.0.1:3333), ADMIN_LOGIN, ADMIN_SENHA (admin existente),
 * DEMO_SENHA (senha dos usuários de demonstração criados; padrão "demo-1234").
 *
 * Idempotente: categoria/produto/cliente/fornecedor/usuário com o mesmo nome (ou login) não é recriado;
 * compras só para produtos sem nenhuma movimentação; fiado só para clientes sem lançamentos;
 * vendas do caixa de demonstração (hoje, ontem e um histórico de 45 dias para os relatórios) só em dias que ainda não
 * têm vendas desse caixa; histórico do atacado (entregas pagas de 15 a 45 dias atrás) só uma vez por cliente;
 * teclas rápidas do caixa (botaoCaixa/icone) e "vendido no site" (vendidoOnline) são acertados também em produtos
 * já existentes.
 *
 * Loja virtual (GET /api/loja/catalogo): frutas, verduras, legumes e "ovos e outros" ficam no site; as caixas
 * fechadas (atacado) não. Esgotados de propósito no site: Maracujá azedo (marcado à mão) e Mel silvestre (saldo zero).
 *
 * Pedidos do site (painel de pedidos): 4 de exemplo (3 pagos), pela rota PÚBLICA (como o site faz), com idempotência fixa —
 * rodar de novo devolve os mesmos. Um é "pago" pelo gateway simulado (fica "Pago, a separar"); o outro fica aguardando
 * pagamento (expira sozinho em 30 min). Se a API não usa o gateway simulado, o pagamento de exemplo é pulado.
 *
 * Fotos dos produtos (ao final): img/produtos/fotos.json + img/produtos/fotos/<arquivo>.webp (ver fotosDemo.ts);
 * só produtos sem foto enviada. Sem o JSON, só avisa. Para rodar só esta parte: npm run semear-fotos -w @frutas/api.
 */

// Definidos por semearDemo() a cada execução (o CLI lê do ambiente; o navegador passa direto).
let API = 'http://127.0.0.1:3333';
let ADMIN_LOGIN = 'ketlyn';
let ADMIN_SENHA = '';
let DEMO_SENHA = 'demo-1234';
let houveFalha = false;
let FETCH: typeof fetch = (...a) => fetch(...a);

/** Caixa "virtual" usado para as vendas de demonstração (id fixo para não criar um dispositivo por execução). */
const DISPOSITIVO_DEMO = '0193a000-0000-7000-8000-00000000de30';
const NOME_DISPOSITIVO_DEMO = 'Caixa demonstração';

// ---------------------------------------------------------------- HTTP

class ErroApi extends Error {
  constructor(
    readonly status: number,
    readonly corpo: unknown,
    rota: string,
  ) {
    super(`${rota} → HTTP ${status}: ${JSON.stringify(corpo)}`);
  }
}

async function api<T = any>(token: string | null, method: string, rota: string, corpo?: unknown): Promise<T> {
  const r = await FETCH(`${API}${rota}`, {
    method,
    headers: {
      ...(corpo === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });
  const texto = await r.text();
  const json = texto ? JSON.parse(texto) : null;
  if (!r.ok) throw new ErroApi(r.status, json, `${method} ${rota}`);
  return json as T;
}

async function login(usuario: string, senha: string): Promise<string> {
  const r = await api<{ token: string }>(null, 'POST', '/api/auth/login', { login: usuario, senha });
  return r.token;
}

// ---------------------------------------------------------------- datas (fuso da loja)

const HOJE = dataLocal(new Date());
/** America/Sao_Paulo está sem horário de verão desde 2019: UTC−3 fixo. */
const instante = (data: string, hora: string) => `${data}T${hora}:00-03:00`;
const diasAtras = (n: number) => somarDias(HOJE, -n);

// ---------------------------------------------------------------- pseudoaleatório determinístico

function mulberry32(semente: number) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const semente = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

// ---------------------------------------------------------------- dados

const CATEGORIAS = ['Frutas', 'Verduras', 'Legumes', 'Ovos e outros', 'Caixas fechadas (atacado)'] as const;
type Categoria = (typeof CATEGORIAS)[number];

interface ProdutoDemo {
  codigo: number;
  nome: string;
  unidade: Unidade;
  preco: number;
  atacado: number | null;
  categoria: Categoria;
  /** Quantidade comprada (unidades ou kg); 0 = sem entrada (saldo zero). */
  compra: number;
  custo: number;
  fornecedor?: 'CEASA' | 'GRANJA';
  esgotado?: boolean;
  /** Não vender no caixa de demonstração (para manter saldo zero/baixo previsível). */
  semVenda?: boolean;
  /** Tecla rápida no caixa: emoji do botão, ou null = botão só com as iniciais. Ausente = sem botão. */
  caixa?: string | null;
}

const PRODUTOS: ProdutoDemo[] = [
  { codigo: 1, nome: 'Banana prata', unidade: 'KG', preco: 699, atacado: 549, categoria: 'Frutas', compra: 120, custo: 380, caixa: '🍌' },
  { codigo: 2, nome: 'Banana nanica', unidade: 'KG', preco: 599, atacado: 449, categoria: 'Frutas', compra: 80, custo: 300, caixa: '🍌' },
  { codigo: 3, nome: 'Maçã gala', unidade: 'KG', preco: 1199, atacado: 949, categoria: 'Frutas', compra: 60, custo: 720, caixa: '🍎' },
  { codigo: 4, nome: 'Laranja pera', unidade: 'KG', preco: 499, atacado: 379, categoria: 'Frutas', compra: 150, custo: 230, caixa: '🍊' },
  { codigo: 5, nome: 'Limão tahiti', unidade: 'KG', preco: 699, atacado: 499, categoria: 'Frutas', compra: 50, custo: 320, caixa: '🍋' },
  { codigo: 6, nome: 'Mamão formosa', unidade: 'KG', preco: 799, atacado: 599, categoria: 'Frutas', compra: 60, custo: 420, caixa: null },
  { codigo: 7, nome: 'Abacaxi pérola', unidade: 'UN', preco: 899, atacado: 699, categoria: 'Frutas', compra: 40, custo: 450, caixa: '🍍' },
  { codigo: 8, nome: 'Melancia', unidade: 'KG', preco: 399, atacado: 299, categoria: 'Frutas', compra: 200, custo: 180, caixa: '🍉' },
  { codigo: 9, nome: 'Manga palmer', unidade: 'KG', preco: 999, atacado: 799, categoria: 'Frutas', compra: 50, custo: 550, caixa: '🥭' },
  { codigo: 10, nome: 'Morango', unidade: 'BANDEJA', preco: 1200, atacado: 950, categoria: 'Frutas', compra: 40, custo: 700 },
  { codigo: 11, nome: 'Uva Thompson sem semente', unidade: 'KG', preco: 1999, atacado: 1599, categoria: 'Frutas', compra: 30, custo: 1200, caixa: '🍇' },
  { codigo: 12, nome: 'Abacate', unidade: 'KG', preco: 899, atacado: 699, categoria: 'Frutas', compra: 40, custo: 480, caixa: '🥑' },
  // Esgotado manualmente ("acabou o maracujá"), mesmo com um restinho no sistema.
  { codigo: 13, nome: 'Maracujá azedo', unidade: 'KG', preco: 1299, atacado: 999, categoria: 'Frutas', compra: 2, custo: 800, esgotado: true, semVenda: true },
  { codigo: 20, nome: 'Alface crespa', unidade: 'UN', preco: 349, atacado: 250, categoria: 'Verduras', compra: 60, custo: 150, caixa: '🥬' },
  { codigo: 21, nome: 'Couve manteiga (maço)', unidade: 'UN', preco: 399, atacado: 290, categoria: 'Verduras', compra: 40, custo: 180 },
  { codigo: 22, nome: 'Cheiro-verde (maço)', unidade: 'UN', preco: 299, atacado: 200, categoria: 'Verduras', compra: 50, custo: 120 },
  // Saldo baixo: entrou pouco.
  { codigo: 23, nome: 'Rúcula (maço)', unidade: 'UN', preco: 449, atacado: 320, categoria: 'Verduras', compra: 3, custo: 200, semVenda: true },
  { codigo: 24, nome: 'Repolho verde', unidade: 'KG', preco: 499, atacado: 349, categoria: 'Verduras', compra: 40, custo: 220 },
  { codigo: 30, nome: 'Tomate italiano', unidade: 'KG', preco: 899, atacado: 699, categoria: 'Legumes', compra: 100, custo: 520, caixa: '🍅' },
  { codigo: 31, nome: 'Cebola', unidade: 'KG', preco: 599, atacado: 449, categoria: 'Legumes', compra: 100, custo: 300, caixa: '🧅' },
  { codigo: 32, nome: 'Batata inglesa', unidade: 'KG', preco: 549, atacado: 399, categoria: 'Legumes', compra: 120, custo: 280, caixa: '🥔' },
  { codigo: 33, nome: 'Cenoura', unidade: 'KG', preco: 599, atacado: 429, categoria: 'Legumes', compra: 60, custo: 290, caixa: '🥕' },
  { codigo: 34, nome: 'Pimentão verde', unidade: 'KG', preco: 999, atacado: 749, categoria: 'Legumes', compra: 25, custo: 550, caixa: '🫑' },
  { codigo: 35, nome: 'Abobrinha italiana', unidade: 'KG', preco: 699, atacado: 499, categoria: 'Legumes', compra: 30, custo: 350 },
  { codigo: 36, nome: 'Mandioca descascada', unidade: 'KG', preco: 899, atacado: 699, categoria: 'Legumes', compra: 30, custo: 500 },
  { codigo: 37, nome: 'Alho roxo', unidade: 'KG', preco: 3999, atacado: 3299, categoria: 'Legumes', compra: 10, custo: 2600 },
  { codigo: 40, nome: 'Ovos brancos (dúzia)', unidade: 'DUZIA', preco: 1099, atacado: 899, categoria: 'Ovos e outros', compra: 60, custo: 700, fornecedor: 'GRANJA' },
  { codigo: 41, nome: 'Ovos caipira (dúzia)', unidade: 'DUZIA', preco: 1599, atacado: 1299, categoria: 'Ovos e outros', compra: 25, custo: 1050, fornecedor: 'GRANJA' },
  // Saldo zero: nunca entrou.
  { codigo: 42, nome: 'Mel silvestre 500 g', unidade: 'UN', preco: 2990, atacado: 2490, categoria: 'Ovos e outros', compra: 0, custo: 0, semVenda: true },
  { codigo: 43, nome: 'Água de coco 1 L', unidade: 'GARRAFA', preco: 1199, atacado: 899, categoria: 'Ovos e outros', compra: 24, custo: 650 },
  { codigo: 44, nome: 'Suco de laranja natural 500 ml', unidade: 'COPO', preco: 899, atacado: null, categoria: 'Ovos e outros', compra: 30, custo: 300 },
  { codigo: 50, nome: 'Caixa de tomate (20 kg)', unidade: 'CAIXA', preco: 13900, atacado: 11900, categoria: 'Caixas fechadas (atacado)', compra: 8, custo: 9500, semVenda: true },
  { codigo: 51, nome: 'Caixa de laranja (20 kg)', unidade: 'CAIXA', preco: 7900, atacado: 6500, categoria: 'Caixas fechadas (atacado)', compra: 10, custo: 4500, semVenda: true },
  // Saldo baixo: só 1 caixa.
  { codigo: 52, nome: 'Caixa de banana (18 kg)', unidade: 'CAIXA', preco: 8900, atacado: 7500, categoria: 'Caixas fechadas (atacado)', compra: 1, custo: 5500, semVenda: true },
];

const FORNECEDORES = {
  CEASA: { nome: 'CEASA — Box do Seu Antônio', telefone: '(11) 3643-2210' },
  GRANJA: { nome: 'Granja Bom Ovo', telefone: '(11) 97412-8830' },
} as const;

interface ClienteDemo {
  nome: string;
  tipo: 'ATACADO' | 'VAREJO';
  responsavel: string;
  telefone: string;
  endereco?: string;
  observacao?: string;
}

const CLIENTES: ClienteDemo[] = [
  { nome: 'Restaurante Sabor da Terra', tipo: 'ATACADO', responsavel: 'Marcos', telefone: '(11) 98123-4567', endereco: 'Rua das Palmeiras, 210 — Centro', observacao: 'Entrega até 9h' },
  { nome: 'Lanchonete do Zé', tipo: 'ATACADO', responsavel: 'José Carlos', telefone: '(11) 99654-1203', endereco: 'Av. Brasil, 1550' },
  { nome: 'Mercadinho Bom Preço', tipo: 'ATACADO', responsavel: 'Rita', telefone: '(11) 97788-9012', endereco: 'Rua Sete de Setembro, 88' },
  { nome: 'Sacolão Vila Nova', tipo: 'ATACADO', responsavel: 'Edson', telefone: '(11) 98450-3321', endereco: 'Rua Vila Nova, 402' },
  { nome: 'Pizzaria Bella Napoli', tipo: 'ATACADO', responsavel: 'Giovana', telefone: '(11) 99231-7788', observacao: 'Paga sempre no Pix na terça' },
  { nome: 'Pousada Recanto Verde', tipo: 'ATACADO', responsavel: 'Sandra', telefone: '(11) 97012-4455', endereco: 'Estrada do Sítio, km 3' },
  { nome: 'Restaurante Panela de Barro', tipo: 'ATACADO', responsavel: 'Antônio', telefone: '(11) 98877-6600' },
  { nome: 'Quitanda da Dona Maria', tipo: 'ATACADO', responsavel: 'Maria Aparecida', telefone: '(11) 99345-1188' },
  { nome: 'Padaria Pão Quente', tipo: 'ATACADO', responsavel: 'Rogério', telefone: '(11) 97654-0099', endereco: 'Rua XV de Novembro, 45' },
  { nome: 'Dona Cida', tipo: 'VAREJO', responsavel: 'Aparecida Souza', telefone: '(11) 98001-2233', observacao: 'Vizinha; às vezes leva fiado' },
  { nome: 'Seu Jorge', tipo: 'VAREJO', responsavel: 'Jorge Lima', telefone: '(11) 99110-4455' },
  { nome: 'Ana Paula Ribeiro', tipo: 'VAREJO', responsavel: 'Ana Paula Ribeiro', telefone: '(11) 97222-6677' },
];

type OpFiado =
  | { t: 'SALDO_INICIAL'; dia: number; valor: number; desc: string; ref?: string }
  | { t: 'DEBITO'; dia: number; valor: number; desc: string; ref?: string }
  | { t: 'PAGAMENTO'; dia: number; valor: number; forma: string; desc?: string; ref?: string }
  | { t: 'ESTORNO_DEBITO' | 'ESTORNO_PAGAMENTO'; dia: number; valor: number; desc: string; estorna: string };

/** Lançamentos de fiado por cliente (dia = quantos dias atrás; sempre no passado). */
const FIADO: Record<string, OpFiado[]> = {
  'Restaurante Sabor da Terra': [
    { t: 'DEBITO', dia: 13, valor: 48_650, desc: 'Entrega: 15 kg tomate, 10 kg cebola, 10 kg batata, 6 maços cheiro-verde' },
    { t: 'DEBITO', dia: 10, valor: 36_420, desc: 'Entrega: 12 kg tomate, 8 kg cenoura, 5 kg pimentão' },
    { t: 'PAGAMENTO', dia: 7, valor: 85_070, forma: 'PIX', desc: 'Acerto da semana' },
    { t: 'DEBITO', dia: 6, valor: 52_380, desc: 'Entrega: 1 cx tomate, 10 kg cebola, 10 kg batata', ref: 'sabor-d6' },
    { t: 'ESTORNO_DEBITO', dia: 5, valor: 6_990, desc: 'Devolução: 10 kg de batata machucada', estorna: 'sabor-d6' },
    { t: 'DEBITO', dia: 3, valor: 41_170, desc: 'Entrega: 15 kg tomate, 6 kg abobrinha, 10 alfaces' },
    { t: 'DEBITO', dia: 1, valor: 29_840, desc: 'Entrega: 10 kg tomate, 8 kg cebola, 5 kg mandioca' },
  ],
  'Lanchonete do Zé': [
    { t: 'DEBITO', dia: 12, valor: 18_960, desc: 'Entrega: 10 kg tomate, 15 alfaces, 4 kg cebola' },
    { t: 'DEBITO', dia: 8, valor: 21_430, desc: 'Entrega: 12 kg tomate, 20 alfaces' },
    { t: 'PAGAMENTO', dia: 7, valor: 40_390, forma: 'DINHEIRO', desc: 'Pagou tudo' },
    { t: 'DEBITO', dia: 4, valor: 19_870, desc: 'Entrega: 10 kg tomate, 15 alfaces, 3 kg limão' },
    { t: 'DEBITO', dia: 2, valor: 15_220, desc: 'Entrega: 8 kg tomate, 10 alfaces, 2 dz ovos' },
  ],
  'Mercadinho Bom Preço': [
    { t: 'SALDO_INICIAL', dia: 14, valor: 62_000, desc: 'Saldo do caderno (antes do sistema)' },
    { t: 'DEBITO', dia: 11, valor: 98_500, desc: 'Entrega: 2 cx laranja, 1 cx tomate, 30 kg banana prata' },
    { t: 'PAGAMENTO', dia: 7, valor: 100_000, forma: 'PIX', desc: 'Pagamento parcial' },
    { t: 'DEBITO', dia: 4, valor: 87_340, desc: 'Entrega: 2 cx laranja, 20 kg maçã, 10 dz ovos' },
    { t: 'PAGAMENTO', dia: 2, valor: 30_000, forma: 'DINHEIRO', desc: 'Parcial' },
  ],
  'Sacolão Vila Nova': [
    { t: 'DEBITO', dia: 9, valor: 134_200, desc: 'Entrega: 3 cx tomate, 2 cx laranja, 20 kg cebola' },
    { t: 'DEBITO', dia: 5, valor: 112_650, desc: 'Entrega: 2 cx tomate, 30 kg batata, 20 kg banana nanica' },
    { t: 'PAGAMENTO', dia: 1, valor: 150_000, forma: 'TRANSFERENCIA', desc: 'TED parcial' },
  ],
  'Pizzaria Bella Napoli': [
    { t: 'DEBITO', dia: 13, valor: 24_560, desc: 'Entrega: 15 kg tomate, 4 kg pimentão, 1 kg alho' },
    { t: 'PAGAMENTO', dia: 7, valor: 24_560, forma: 'PIX', desc: 'Acerto da semana', ref: 'bella-pg' },
    { t: 'DEBITO', dia: 6, valor: 27_890, desc: 'Entrega: 18 kg tomate, 3 kg cebola, 1 kg alho' },
    { t: 'PAGAMENTO', dia: 0.5, valor: 27_890, forma: 'PIX', desc: 'Acerto da semana' },
  ],
  'Pousada Recanto Verde': [
    { t: 'DEBITO', dia: 10, valor: 31_250, desc: 'Entrega: frutas do café (mamão, melancia, abacaxi, banana)' },
    { t: 'DEBITO', dia: 3, valor: 28_740, desc: 'Entrega: frutas do café + 5 dz ovos caipira' },
  ],
  'Restaurante Panela de Barro': [
    { t: 'DEBITO', dia: 8, valor: 44_310, desc: 'Entrega: 10 kg mandioca, 10 kg tomate, 8 kg cebola, couve' },
    { t: 'PAGAMENTO', dia: 7, valor: 20_000, forma: 'PIX', desc: 'Pix', ref: 'panela-pix' },
    { t: 'ESTORNO_PAGAMENTO', dia: 6, valor: 20_000, desc: 'Pix não caiu na conta (agendado cancelado)', estorna: 'panela-pix' },
    { t: 'PAGAMENTO', dia: 6, valor: 20_000, forma: 'DINHEIRO', desc: 'Pagou em dinheiro' },
    { t: 'DEBITO', dia: 2, valor: 38_920, desc: 'Entrega: 10 kg mandioca, 8 kg tomate, 10 couves' },
  ],
  'Quitanda da Dona Maria': [
    { t: 'DEBITO', dia: 12, valor: 56_780, desc: 'Entrega: 1 cx banana, 20 kg laranja, 15 kg maçã' },
    { t: 'PAGAMENTO', dia: 5, valor: 56_780, forma: 'DINHEIRO', desc: 'Quitou' },
  ],
  'Padaria Pão Quente': [
    { t: 'DEBITO', dia: 9, valor: 17_430, desc: 'Entrega: 6 dz ovos, 5 kg banana prata, 3 kg laranja' },
    { t: 'DEBITO', dia: 2, valor: 16_980, desc: 'Entrega: 6 dz ovos, 5 kg banana prata' },
    { t: 'PAGAMENTO', dia: 1, valor: 10_000, forma: 'PIX', desc: 'Parcial' },
  ],
  'Dona Cida': [
    { t: 'DEBITO', dia: 6, valor: 4_380, desc: 'Compra no balcão: frutas' },
    { t: 'PAGAMENTO', dia: 3, valor: 2_000, forma: 'DINHEIRO' },
  ],
};

const USUARIOS_DEMO = [
  { nome: 'Bruna (caixa)', login: 'bruna', perfil: 'OPERADOR' },
  { nome: 'Joana (contabilidade)', login: 'joana', perfil: 'CONSULTA' },
] as const;

// ---------------------------------------------------------------- etapas

let contagem: Record<string, number> = {};
const contar = (chave: string, n = 1) => (contagem[chave] = (contagem[chave] ?? 0) + n);

async function semearUsuarios(admin: string): Promise<void> {
  const existentes = await api<{ login: string }[]>(admin, 'GET', '/api/usuarios');
  for (const u of USUARIOS_DEMO) {
    if (existentes.some((e) => e.login === u.login)) {
      contar('usuários já existentes');
      continue;
    }
    await api(admin, 'POST', '/api/usuarios', { ...u, senha: DEMO_SENHA });
    contar('usuários criados');
  }
}

async function semearCategorias(admin: string): Promise<Map<string, string>> {
  const existentes = await api<{ id: string; nome: string }[]>(admin, 'GET', '/api/categorias');
  const mapa = new Map(existentes.map((c) => [c.nome, c.id]));
  for (const [ordem, nome] of CATEGORIAS.entries()) {
    if (mapa.has(nome)) continue;
    const { id } = await api<{ id: string }>(admin, 'POST', '/api/categorias', { nome, ordem: ordem + 1 });
    mapa.set(nome, id);
    contar('categorias criadas');
  }
  return mapa;
}

interface ProdutoApi {
  id: string;
  nome: string;
  codigoCurto: number;
  unidade: Unidade;
  precoCentavos: number;
  esgotadoManual: boolean;
  vendidoOnline: boolean;
  saldoMilesimos: number;
  /** Ausentes se a API ainda não tem a migração 004 (teclas rápidas). */
  botaoCaixa?: boolean;
  icone?: string | null;
}

/** Aparece na loja virtual? Caixas fechadas são só atacado (venda pelo site para atacado em aberto, Q-037). */
function vendidoNoSite(d: ProdutoDemo): boolean {
  return d.categoria !== 'Caixas fechadas (atacado)';
}

async function semearProdutos(admin: string, categorias: Map<string, string>): Promise<Map<string, ProdutoApi>> {
  const existentes = await api<ProdutoApi[]>(admin, 'GET', '/api/produtos?incluirInativos=true');
  const porNome = new Map(existentes.map((p) => [p.nome.toLowerCase(), p]));
  const codigosUsados = new Set(existentes.map((p) => p.codigoCurto));
  const resultado = new Map<string, ProdutoApi>();
  for (const d of PRODUTOS) {
    let p = porNome.get(d.nome.toLowerCase());
    if (!p) {
      let codigo = d.codigo;
      if (codigosUsados.has(codigo)) {
        codigo = 100;
        while (codigosUsados.has(codigo)) codigo += 1;
      }
      p = await api<ProdutoApi>(admin, 'POST', '/api/produtos', {
        codigoCurto: codigo,
        nome: d.nome,
        unidade: d.unidade,
        precoCentavos: d.preco,
        precoAtacadoCentavos: d.atacado,
        categoriaId: categorias.get(d.categoria) ?? null,
        vendidoOnline: vendidoNoSite(d),
        ...(d.caixa === undefined ? {} : { botaoCaixa: true, icone: d.caixa }),
      });
      codigosUsados.add(codigo);
      contar('produtos criados');
    } else {
      contar('produtos já existentes');
    }
    resultado.set(d.nome, p);
  }
  return resultado;
}

/**
 * Teclas rápidas do caixa: acerta botaoCaixa/icone também nos produtos que já existiam
 * (demo criada antes da migração 004). Só mexe em quem está diferente.
 */
async function marcarTeclasCaixa(admin: string, produtos: Map<string, ProdutoApi>): Promise<void> {
  for (const d of PRODUTOS) {
    const p = produtos.get(d.nome)!;
    const botaoCaixa = d.caixa !== undefined;
    const icone = d.caixa ?? null;
    if (p.botaoCaixa === undefined) throw new Error('a API não devolve botaoCaixa: reinicie a API para aplicar a migração 004');
    if (p.botaoCaixa === botaoCaixa && (p.icone ?? null) === icone) continue;
    const novo = await api<ProdutoApi>(admin, 'PATCH', `/api/produtos/${p.id}`, { botaoCaixa, icone });
    produtos.set(d.nome, novo);
    contar('teclas do caixa atualizadas');
  }
}

/** "Vendido no site": acerta vendidoOnline também nos produtos que já existiam (idempotente). */
async function marcarVendaOnline(admin: string, produtos: Map<string, ProdutoApi>): Promise<void> {
  for (const d of PRODUTOS) {
    const p = produtos.get(d.nome)!;
    const vendidoOnline = vendidoNoSite(d);
    if (p.vendidoOnline === vendidoOnline) continue;
    const novo = await api<ProdutoApi>(admin, 'PATCH', `/api/produtos/${p.id}`, { vendidoOnline });
    produtos.set(d.nome, novo);
    contar('produtos acertados no site (vendidoOnline)');
  }
}

async function semearFornecedores(admin: string): Promise<Record<keyof typeof FORNECEDORES, string>> {
  const existentes = await api<{ id: string; nome: string }[]>(admin, 'GET', '/api/fornecedores');
  const ids = {} as Record<keyof typeof FORNECEDORES, string>;
  for (const [chave, f] of Object.entries(FORNECEDORES) as [keyof typeof FORNECEDORES, (typeof FORNECEDORES)[keyof typeof FORNECEDORES]][]) {
    const achado = existentes.find((e) => e.nome === f.nome);
    if (achado) {
      ids[chave] = achado.id;
      continue;
    }
    ids[chave] = (await api<{ id: string }>(admin, 'POST', '/api/fornecedores', f)).id;
    contar('fornecedores criados');
  }
  return ids;
}

async function semearCompras(
  admin: string,
  produtos: Map<string, ProdutoApi>,
  fornecedores: Record<keyof typeof FORNECEDORES, string>,
): Promise<void> {
  // Só produtos sem nenhuma movimentação (rodar de novo não duplica entradas).
  const pendentes: ProdutoDemo[] = [];
  for (const d of PRODUTOS) {
    if (d.compra <= 0) continue;
    const p = produtos.get(d.nome)!;
    const movs = await api<unknown[]>(admin, 'GET', `/api/estoque/${p.id}/movimentacoes`);
    if (movs.length === 0) pendentes.push(d);
  }
  const item = (d: ProdutoDemo, fracao: number) => ({
    produtoId: produtos.get(d.nome)!.id,
    quantidadeMilesimos: Math.max(1, Math.round(d.compra * fracao)) * 1000,
    custoUnitarioCentavos: d.custo,
  });
  const ceasa = pendentes.filter((d) => (d.fornecedor ?? 'CEASA') === 'CEASA');
  const granja = pendentes.filter((d) => d.fornecedor === 'GRANJA');
  const compras: unknown[] = [];
  if (ceasa.length) {
    // Compra grande no CEASA há 12 dias + reposição há 4 dias (só para quem comprou mais de 5).
    compras.push({
      fornecedorId: fornecedores.CEASA,
      observacao: 'Compra semanal no CEASA',
      ocorridoEm: instante(diasAtras(12), '05:30'),
      itens: ceasa.map((d) => item(d, d.compra > 5 ? 0.6 : 1)),
    });
    const reposicao = ceasa.filter((d) => d.compra > 5);
    if (reposicao.length) {
      compras.push({
        fornecedorId: fornecedores.CEASA,
        observacao: 'Reposição no CEASA',
        ocorridoEm: instante(diasAtras(4), '05:45'),
        itens: reposicao.map((d) => item(d, 0.4)),
      });
    }
  }
  if (granja.length) {
    compras.push({
      fornecedorId: fornecedores.GRANJA,
      observacao: 'Ovos da semana',
      ocorridoEm: instante(diasAtras(6), '08:00'),
      itens: granja.map((d) => item(d, 1)),
    });
  }
  for (const c of compras) {
    await api(admin, 'POST', '/api/compras', c);
    contar('compras lançadas');
  }
  contar('produtos com entrada de estoque', pendentes.length);
}

async function marcarEsgotados(admin: string, produtos: Map<string, ProdutoApi>): Promise<void> {
  for (const d of PRODUTOS.filter((x) => x.esgotado)) {
    const p = produtos.get(d.nome)!;
    if (p.esgotadoManual) continue;
    await api(admin, 'POST', `/api/produtos/${p.id}/esgotado`, { esgotado: true });
    contar('produtos marcados esgotado');
  }
}

async function semearClientes(admin: string): Promise<Map<string, string>> {
  const existentes = await api<{ id: string; nome: string }[]>(admin, 'GET', '/api/clientes?incluirInativos=true');
  const mapa = new Map(existentes.map((c) => [c.nome, c.id]));
  for (const c of CLIENTES) {
    if (mapa.has(c.nome)) {
      contar('clientes já existentes');
      continue;
    }
    const { id } = await api<{ id: string }>(admin, 'POST', '/api/clientes', c);
    mapa.set(c.nome, id);
    contar('clientes criados');
  }
  return mapa;
}

/** Horário "dia atrás": dia inteiro → 07:30 + variação; fração (0.5) → algumas horas atrás, sempre no passado. */
function instanteFiado(dia: number, n: number): string {
  if (dia < 1) return new Date(Date.now() - Math.max(1, dia * 4) * 3_600_000).toISOString();
  const minutos = 7 * 60 + 15 + n * 37;
  const hh = String(Math.floor(minutos / 60) % 24).padStart(2, '0');
  const mm = String(minutos % 60).padStart(2, '0');
  return instante(diasAtras(dia), `${hh}:${mm}`);
}

async function semearFiado(admin: string, clientes: Map<string, string>): Promise<void> {
  for (const [nome, ops] of Object.entries(FIADO)) {
    const clienteId = clientes.get(nome);
    if (!clienteId) continue;
    const ja = await api<unknown[]>(admin, 'GET', `/api/clientes/${clienteId}/lancamentos`);
    if (ja.length) {
      contar('clientes com fiado já lançado');
      continue;
    }
    const refs = new Map<string, string>();
    for (const [n, op] of ops.entries()) {
      const corpo: Record<string, unknown> = {
        tipo: op.t,
        valorCentavos: op.valor,
        ocorridoEm: instanteFiado(op.dia, n),
      };
      if ('desc' in op && op.desc) corpo.descricao = op.desc;
      if (op.t === 'PAGAMENTO') corpo.formaPagamento = op.forma;
      if (op.t === 'ESTORNO_DEBITO' || op.t === 'ESTORNO_PAGAMENTO') corpo.estornaId = refs.get(op.estorna);
      const { id } = await api<{ id: string }>(admin, 'POST', `/api/clientes/${clienteId}/lancamentos`, corpo);
      if ('ref' in op && op.ref) refs.set(op.ref, id);
      contar(`fiado: ${op.t}`);
    }
  }
}

// ---------------------------------------------------------------- vendas do caixa

interface VendaSync {
  id: string;
  sequencia: number;
  criadaEm: string;
  clienteId?: string | null;
  totalCentavos: number;
  itens: { produtoId: string; quantidadeMilesimos: number; precoUnitarioCentavos: number; origemPeso?: 'BALANCA' | 'DIGITADO' }[];
  pagamentos: { forma: FormaPagamento; valorCentavos: number; recebidoCentavos?: number; contaRecebimento?: ContaRecebimento }[];
  observacao?: string;
}

function gerarVendasDoDia(
  data: string,
  horarios: number[],
  produtos: Map<string, ProdutoApi>,
  clienteFiado: string | null,
): Omit<VendaSync, 'sequencia'>[] {
  const rnd = mulberry32(semente(data));
  const vendaveis = PRODUTOS.filter((d) => !d.semVenda && !d.esgotado && d.compra > 0).map((d) => produtos.get(d.nome)!);
  const escolher = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const vendas: Omit<VendaSync, 'sequencia'>[] = [];
  for (const [n, ms] of horarios.entries()) {
    const qtdItens = 1 + Math.floor(rnd() * 4);
    const usados = new Set<string>();
    const itens: VendaSync['itens'] = [];
    for (let i = 0; i < qtdItens; i++) {
      const p = escolher(vendaveis);
      if (usados.has(p.id)) continue;
      usados.add(p.id);
      const kg = p.unidade === 'KG';
      // Balança: peso "quebrado" (ex.: 1,235 kg); demais unidades: 1 a 3.
      const quantidadeMilesimos = kg ? 300 + Math.round(rnd() * 2200 / 5) * 5 : (1 + Math.floor(rnd() * 3)) * 1000;
      itens.push({
        produtoId: p.id,
        quantidadeMilesimos,
        precoUnitarioCentavos: p.precoCentavos,
        ...(kg ? { origemPeso: 'BALANCA' as const } : {}),
      });
    }
    const total = itens.reduce(
      (s, i) =>
        s + totalItem({ unidade: [...produtos.values()].find((p) => p.id === i.produtoId)!.unidade, quantidadeMilesimos: i.quantidadeMilesimos, precoUnitarioCentavos: i.precoUnitarioCentavos }),
      0,
    );
    let pagamentos: VendaSync['pagamentos'];
    let clienteId: string | null = null;
    let observacao: string | undefined;
    const tipo = n % 7;
    if (n === 4 && clienteFiado) {
      pagamentos = [{ forma: 'FIADO', valorCentavos: total }];
      clienteId = clienteFiado;
      observacao = 'Anotado no fiado';
    } else if (tipo === 0 || tipo === 3) {
      const recebido = Math.ceil(total / 1000) * 1000 + (rnd() < 0.4 ? 1000 : 0);
      pagamentos = [{ forma: 'DINHEIRO', valorCentavos: total, recebidoCentavos: recebido }];
    } else if (tipo === 1 || tipo === 5) {
      pagamentos = [{ forma: 'PIX', valorCentavos: total, contaRecebimento: escolher(['C6', 'INFINITEPAY'] as const) }];
    } else if (tipo === 2) {
      pagamentos = [{ forma: 'CARTAO_DEBITO', valorCentavos: total, contaRecebimento: 'ITAU_REDE' }];
    } else if (tipo === 4) {
      pagamentos = [{ forma: 'CARTAO_CREDITO', valorCentavos: total, contaRecebimento: 'BRADESCO_CIELO' }];
    } else if (total > 1000) {
      // Pagamento dividido: parte em dinheiro, resto no Pix.
      pagamentos = [
        { forma: 'DINHEIRO', valorCentavos: 1000, recebidoCentavos: 1000 },
        { forma: 'PIX', valorCentavos: total - 1000, contaRecebimento: 'C6' },
      ];
    } else {
      pagamentos = [{ forma: 'PIX', valorCentavos: total }];
    }
    vendas.push({
      id: randomUUID(),
      criadaEm: new Date(ms).toISOString(),
      clienteId,
      totalCentavos: total,
      itens,
      pagamentos,
      ...(observacao ? { observacao } : {}),
    });
  }
  return vendas;
}

function horariosDoDia(data: string, quantidade: number): number[] {
  const inicioDia = Date.parse(instante(data, '00:00'));
  const agora = Date.now();
  const abertura = inicioDia + 7 * 3_600_000;
  const fechamento = Math.min(inicioDia + 19 * 3_600_000, agora - 2 * 60_000);
  // Madrugada (antes de abrir): espalha no que já passou do dia.
  const de = fechamento > abertura + 3_600_000 ? abertura : inicioDia + 5 * 60_000;
  const ate = Math.max(de + 60_000, fechamento);
  const passo = (ate - de) / quantidade;
  return Array.from({ length: quantidade }, (_, i) => Math.round(de + passo * i + passo * 0.3));
}

/** Dias de histórico de vendas do caixa de demonstração (gráfico dos relatórios). */
const DIAS_HISTORICO = 45;

/**
 * Entrada de estoque antes do histórico de vendas (uma compra no CEASA no dia anterior ao primeiro dia), com a
 * quantidade que o histórico vai vender: assim o saldo atual não fica negativo por causa da demonstração.
 */
async function reporEstoqueDoHistorico(admin: string, vendas: VendaSync[]): Promise<void> {
  if (!vendas.length) return;
  const total = new Map<string, number>();
  for (const v of vendas) for (const i of v.itens) total.set(i.produtoId, (total.get(i.produtoId) ?? 0) + i.quantidadeMilesimos);
  await api(admin, 'POST', '/api/compras', {
    observacao: 'Reposição do histórico de demonstração',
    ocorridoEm: instante(diasAtras(DIAS_HISTORICO + 1), '05:30'),
    itens: [...total.entries()].map(([produtoId, q]) => ({ produtoId, quantidadeMilesimos: Math.ceil(q / 1000) * 1000 })),
  });
  contar('compras lançadas (histórico)');
}

/**
 * Histórico do atacado (relatórios): uma entrega por semana de 15 a 45 dias atrás para cada cliente de atacado que
 * já tem fiado, sempre paga 3 dias depois — o saldo de hoje não muda. Idempotente pela descrição.
 */
async function semearHistoricoAtacado(admin: string, clientes: Map<string, string>): Promise<void> {
  const MARCA = 'Entrega (histórico)';
  for (const c of CLIENTES.filter((x) => x.tipo === 'ATACADO')) {
    const clienteId = clientes.get(c.nome);
    if (!clienteId) continue;
    const ja = await api<{ descricao?: string }[]>(admin, 'GET', `/api/clientes/${clienteId}/lancamentos`);
    if (ja.some((l) => l.descricao?.startsWith(MARCA))) continue;
    const rnd = mulberry32(semente(`atacado-${c.nome}`));
    const base = 15_000 + Math.floor(rnd() * 90_000);
    for (let dia = DIAS_HISTORICO - Math.floor(rnd() * 3); dia >= 16; dia -= 7) {
      const valor = Math.round((base * (0.75 + rnd() * 0.5)) / 10) * 10;
      await api(admin, 'POST', `/api/clientes/${clienteId}/lancamentos`, {
        tipo: 'DEBITO',
        valorCentavos: valor,
        descricao: `${MARCA}: frutas e verduras da semana`,
        ocorridoEm: instante(diasAtras(dia), '07:40'),
      });
      await api(admin, 'POST', `/api/clientes/${clienteId}/lancamentos`, {
        tipo: 'PAGAMENTO',
        valorCentavos: valor,
        formaPagamento: rnd() < 0.7 ? 'PIX' : 'DINHEIRO',
        descricao: 'Acerto da semana',
        ocorridoEm: instante(diasAtras(dia - 3), '16:10'),
      });
      contar('fiado: entregas do histórico (pagas)');
    }
  }
}

async function semearVendas(admin: string, caixa: string, produtos: Map<string, ProdutoApi>, clientes: Map<string, string>) {
  // Descobre a última sequência do caixa de demonstração e quais dias já têm vendas dele.
  let ultimaSequencia = 0;
  const diasComVendas = new Set<string>();
  for (let n = 0; n <= DIAS_HISTORICO; n++) {
    const data = diasAtras(n);
    const r = await api<{ vendas: { dispositivoId: string; sequencia: number }[] }>(admin, 'GET', `/api/vendas?data=${data}`);
    for (const v of r.vendas) {
      if (v.dispositivoId !== DISPOSITIVO_DEMO) continue;
      diasComVendas.add(data);
      ultimaSequencia = Math.max(ultimaSequencia, v.sequencia);
    }
  }
  const ontem = diasAtras(1);
  const plano: { data: string; quantidade: number; fiado: string | null }[] = [
    { data: ontem, quantidade: 11, fiado: null },
    { data: HOJE, quantidade: 15, fiado: clientes.get('Dona Cida') ?? null },
  ];
  // Histórico do balcão (gráfico dos relatórios): ~45 dias, sábado mais cheio, domingo meio período.
  for (let n = 2; n <= DIAS_HISTORICO; n++) {
    const data = diasAtras(n);
    const rnd = mulberry32(semente(`historico-${data}`));
    const semana = diaDaSemana(data);
    const base = semana === 6 ? 14 : semana === 0 ? 5 : 8;
    plano.push({ data, quantidade: base + Math.floor(rnd() * 5), fiado: null });
  }
  plano.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  const vendas: VendaSync[] = [];
  for (const dia of plano) {
    if (diasComVendas.has(dia.data)) {
      contar(`vendas: dia ${dia.data} já tinha vendas do caixa demo`);
      continue;
    }
    for (const v of gerarVendasDoDia(dia.data, horariosDoDia(dia.data, dia.quantidade), produtos, dia.fiado)) {
      vendas.push({ ...v, sequencia: ++ultimaSequencia });
    }
  }
  if (!vendas.length) return;
  await reporEstoqueDoHistorico(admin, vendas.filter((v) => dataLocal(v.criadaEm) < ontem));
  // O caixa manda no máximo 100 vendas por vez (MAX_VENDAS_POR_LOTE): o histórico vai em lotes.
  const resultados: { id: string; status: string; motivo?: string; conflitos?: { tipo: string }[] }[] = [];
  for (let i = 0; i < vendas.length; i += 100) {
    const r = await api<{ resultados: typeof resultados }>(caixa, 'POST', '/api/vendas/sincronizar', {
      dispositivoId: DISPOSITIVO_DEMO,
      dispositivoNome: NOME_DISPOSITIVO_DEMO,
      vendas: vendas.slice(i, i + 100),
    });
    resultados.push(...r.resultados);
  }
  const r = { resultados };
  for (const res of r.resultados) {
    contar(`vendas ${res.status}`);
    if (res.status === 'REJEITADA') {
      console.warn(`  venda rejeitada: ${res.motivo}`);
      houveFalha = true;
    }
    for (const c of res.conflitos ?? []) contar(`conflito ${c.tipo}`);
  }
  // O servidor omite a venda que não conseguiu processar (erro interno); o caixa reenviaria depois.
  const semResposta = vendas.length - r.resultados.length;
  if (semResposta > 0) {
    contar('vendas sem resposta do servidor', semResposta);
    console.warn(`  ${semResposta} venda(s) sem resposta do servidor (erro interno; veja o log da API)`);
    houveFalha = true;
  }
}

// ---------------------------------------------------------------- pedidos do site

const PEDIDOS_DEMO = [
  {
    idempotencia: 'demo-pedido-site-pago-01',
    pagar: true,
    cliente: { nome: 'Juliana Prado', telefone: '11987650001' },
    entrega: { tipo: 'ENTREGA' as const, endereco: 'Rua das Acácias, 45 - Jardim Primavera' },
    pagamento: 'PIX' as const,
    observacao: 'Bananas não muito maduras, por favor',
    itens: [
      { nome: 'Banana prata', quantidadeMilesimos: 1_500 },
      { nome: 'Abacaxi pérola', quantidadeMilesimos: 2_000 },
      { nome: 'Alface crespa', quantidadeMilesimos: 1_000 },
    ],
  },
  {
    idempotencia: 'demo-pedido-site-pago-02',
    pagar: true,
    cliente: { nome: 'Fernanda Rocha', telefone: '11987650003' },
    entrega: { tipo: 'RETIRADA' as const },
    pagamento: 'CARTAO' as const,
    itens: [
      { nome: 'Uva Thompson sem semente', quantidadeMilesimos: 1_000 },
      { nome: 'Manga palmer', quantidadeMilesimos: 2_000 },
      { nome: 'Morango', quantidadeMilesimos: 2_000 },
    ],
  },
  {
    idempotencia: 'demo-pedido-site-pago-03',
    pagar: true,
    cliente: { nome: 'Carlos Menezes', telefone: '11987650004' },
    entrega: { tipo: 'ENTREGA' as const, endereco: 'Av. Brasil, 1200 - Centro' },
    pagamento: 'PIX' as const,
    itens: [
      { nome: 'Laranja pera', quantidadeMilesimos: 3_000 },
      { nome: 'Banana prata', quantidadeMilesimos: 2_000 },
      { nome: 'Mamão formosa', quantidadeMilesimos: 1_500 },
      { nome: 'Alface crespa', quantidadeMilesimos: 2_000 },
    ],
  },
  {
    idempotencia: 'demo-pedido-site-aguardando-01',
    pagar: false,
    cliente: { nome: 'Roberto Lima', telefone: '11987650002' },
    entrega: { tipo: 'RETIRADA' as const },
    pagamento: 'CARTAO' as const,
    itens: [
      { nome: 'Maçã gala', quantidadeMilesimos: 1_000 },
      { nome: 'Morango', quantidadeMilesimos: 2_000 },
    ],
  },
];

async function semearPedidosSite(produtos: Map<string, ProdutoApi>): Promise<void> {
  for (const d of PEDIDOS_DEMO) {
    const { pagar, itens, ...resto } = d;
    const corpo = {
      ...resto,
      itens: itens.flatMap((i) => {
        const p = produtos.get(i.nome);
        return p ? [{ produtoId: p.id, quantidadeMilesimos: i.quantidadeMilesimos }] : [];
      }),
    };
    let r: { pedido: { codigo: string; numero: number; status: string } };
    try {
      r = await api(null, 'POST', '/api/loja/pedidos', corpo);
    } catch (e) {
      const status = e instanceof ErroApi ? e.status : 0;
      if (status === 404 || status === 409) {
        console.warn(`  aviso: pedido de exemplo do site não criado (${(e as Error).message})`);
        continue;
      }
      throw e;
    }
    if (pagar && r.pedido.status === 'AGUARDANDO_PAGAMENTO') {
      try {
        await api(null, 'POST', `/api/loja/pedidos/${r.pedido.codigo}/simular-pagamento`);
      } catch (e) {
        if (!(e instanceof ErroApi && e.status === 404)) throw e;
        console.warn('  aviso: a API não usa o pagamento simulado; o pedido de exemplo fica aguardando pagamento');
      }
    }
    contar('pedidos do site (exemplo)');
  }
}

// ---------------------------------------------------------------- principal

export interface OpcoesSemeadura {
  /** Endereço da API (sem barra no fim). No navegador (demonstração do GitHub Pages) o fetch é interceptado. */
  apiUrl: string;
  adminLogin: string;
  adminSenha: string;
  /** Senha dos usuários de demonstração criados (padrão "demo-1234"). */
  demoSenha?: string;
  /** Última etapa: fotos dos produtos (no terminal lê img/produtos/ do disco; no navegador baixa do site). */
  semearFotos?: (tokenAdmin: string) => Promise<void>;
  /** Avisado no início de cada etapa (tela "Preparando a demonstração…"). */
  aoProgresso?: (etapa: string) => void;
  /** Quem faz as chamadas HTTP (padrão: o fetch global). O navegador passa a API interna direto. */
  fetch?: typeof fetch;
}

export interface ResultadoSemeadura {
  contagem: Record<string, number>;
  /** Alguma venda foi rejeitada ou ficou sem resposta (o CLI sai com código 1). */
  houveFalha: boolean;
}

export async function semearDemo(o: OpcoesSemeadura): Promise<ResultadoSemeadura> {
  API = o.apiUrl.replace(/\/$/, '');
  ADMIN_LOGIN = o.adminLogin;
  ADMIN_SENHA = o.adminSenha;
  DEMO_SENHA = o.demoSenha ?? 'demo-1234';
  houveFalha = false;
  contagem = {};
  FETCH = o.fetch ?? ((...a) => fetch(...a));
  const etapa = (nome: string) => o.aoProgresso?.(nome);

  console.log(`semeando dados de demonstração em ${API} (hoje = ${HOJE}, America/Sao_Paulo)`);
  let admin: string;
  try {
    admin = await login(ADMIN_LOGIN, ADMIN_SENHA);
  } catch (e) {
    throw new Error(`não consegui entrar como "${ADMIN_LOGIN}": ${(e as Error).message}`, { cause: e });
  }

  etapa('Usuários e produtos');
  await semearUsuarios(admin);
  const categorias = await semearCategorias(admin);
  const produtos = await semearProdutos(admin, categorias);
  await marcarTeclasCaixa(admin, produtos);
  await marcarVendaOnline(admin, produtos);
  etapa('Fornecedores e compras');
  const fornecedores = await semearFornecedores(admin);
  await semearCompras(admin, produtos, fornecedores);
  await marcarEsgotados(admin, produtos);
  etapa('Clientes do atacado e fiado');
  const clientes = await semearClientes(admin);
  await semearFiado(admin, clientes);
  await semearHistoricoAtacado(admin, clientes);

  // Vendas lançadas como a operadora de caixa de demonstração (se a senha dela não for a padrão, usa o admin).
  let caixa = admin;
  try {
    caixa = await login(USUARIOS_DEMO[0].login, DEMO_SENHA);
  } catch (e) {
    const causa = e instanceof Error ? e.message : String(e);
    console.warn(`  aviso: não entrei como ${USUARIOS_DEMO[0].login} (${causa}); vendas ficam em nome de ${ADMIN_LOGIN}`);
  }
  etapa('Vendas do caixa (45 dias)');
  await semearVendas(admin, caixa, produtos, clientes);
  etapa('Pedidos do site');
  await semearPedidosSite(produtos);
  if (o.semearFotos) {
    etapa('Fotos dos produtos');
    await o.semearFotos(admin);
  }

  console.log('pronto:');
  for (const [k, v] of Object.entries(contagem)) console.log(`  ${k}: ${v}`);
  return { contagem, houveFalha };
}
