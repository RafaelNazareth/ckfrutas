import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as KeyboardEventReact, type RefObject } from 'react';
import { useNavigate } from 'react-router';
import { ErroValorInvalido } from '@frutas/dominio';
import { Aviso, Botao, FotoProduto, Icone, Modal } from '../../componentes/index.ts';
import { formatarDataHora, formatarDinheiro, formatarHora, formatarQuantidade, iniciais } from '../../formatos.ts';
import { Marca, MENU } from '../../layout/Layout.tsx';
import { useNovosPedidos } from '../../layout/useNovosPedidos.ts';
import { useSessao } from '../../sessao/sessao.tsx';
import { entradaDaRetaguarda } from '../../sessao/destino.ts';
import { quantidadeComUnidade } from './fechamento.ts';
import { adicionarItem, alterarQuantidade, removerLinha, resumoDoCupom, subtotalItem, ROTULO_FORMA, type ItemCarrinho } from './carrinho.ts';
import { JanelaQuantidade } from './JanelaQuantidade.tsx';
import { JanelaDesconto } from './JanelaDesconto.tsx';
import { JanelaMenuCaixa, type OpcaoMenuCaixa } from './JanelaMenuCaixa.tsx';
import { JanelaAbrirCaixa } from './JanelaAbrirCaixa.tsx';
import { JanelaMovimento } from './JanelaMovimento.tsx';
import { JanelaFecharCaixa } from './JanelaFecharCaixa.tsx';
import { useSessaoCaixa } from './useSessaoCaixa.ts';
import { BotaoTema } from '../../tema/BotaoTema.tsx';
import { totalItem } from '@frutas/dominio';
import { buscarPorNome, indexarCatalogo, pesoDigitadoParaMilesimos, resolverEntrada } from './entrada.ts';
import { obterPesoDaBalanca } from './balanca.ts';
import { balancaPronta, confirmarPesoDaBalanca, indicadorBalanca, pesoAoVivo, textoSituacao } from './balanca/apresentacao.ts';
import { iniciarBalanca, pratoLivre, produtoNoPrato } from './balanca/servico.ts';
import { useResumoBalanca } from './balanca/useBalanca.ts';
import { JanelaBalanca } from './balanca/JanelaBalanca.tsx';
import { PainelPagamento } from './PainelPagamento.tsx';
import { JanelaClienteFiado } from './JanelaClienteFiado.tsx';
import { acaoDoF4 } from './clienteFiado.ts';
import { comprovanteDeExemplo, montarComprovante, type Comprovante } from './comprovante.ts';
import { deveImprimirSozinho, viasDaVenda } from './impressora/config.ts';
import { JanelaImpressora } from './impressora/JanelaImpressora.tsx';
import { abrirGavetaSePrecisar, configImpressora, deveAbrirGaveta, imprimirComprovanteDireto, modoImpressoraEfetivo } from './impressora/servico.ts';
import { RAJADA_VAZIA, SILENCIO_FIM_LEITURA_MS, fimDeLeituraSemEnter, pareceCodigoDeBarras, registrarTecla, teclaVaiParaOCampo, type Rajada } from './leitor.ts';
import { ImpressaoComprovante } from './ImpressaoComprovante.tsx';
import { JanelaNotaFiscal } from './JanelaNotaFiscal.tsx';
import { imprimirDanfeDireto } from './impressora/servico.ts';
import { montarDanfe, type Danfe } from '../fiscal/danfe.ts';
import { FolhaDanfe } from '../fiscal/FolhaDanfe.tsx';
import { JanelaConsultaPreco } from './JanelaConsultaPreco.tsx';
import { situacaoDoCaixa } from './situacao.ts';
import { abaValida, fotosParaPreaquecer, montarTeclasRapidas, precoPorUnidade } from './teclasRapidas.ts';
import { preaquecerFotos } from './fotosOffline.ts';
import type { ClienteCaixa, PagamentoEnvio, ProdutoCaixa, VendaFila } from './tipos.ts';
import { NOME_DISPOSITIVO, useCaixa } from './useCaixa.ts';
import { gerarUuid } from './uuid.ts';
import css from './Caixa.module.css';

type Mensagem = { tipo: 'erro' | 'alerta' | 'ok'; texto: string } | null;

/** Produto por kg esperando o peso. */
interface PesoPendente {
  produto: ProdutoCaixa;
  codigoLido: string;
  /** true = peso digitado (sem balança, balança caiu ou F9); false = peso ao vivo da balança, Enter confirma. */
  manual: boolean;
  /** Enter apertado antes de estabilizar: inclui sozinho quando o peso parar. */
  incluirAoEstabilizar?: boolean;
}

const DICA_CAMPO = 'Várias unidades: quantidade * código (ex.: 3*12 = 3 do código 12)';

/**
 * Frente de caixa em tela cheia (doc 18 §18.3): barra fina própria, código + teclas rápidas à esquerda,
 * último item, itens e TOTAL à direita, faixa de atalhos no rodapé. Não usa o Layout da retaguarda.
 */
export function TelaCaixa() {
  const { usuario, pode, sair } = useSessao();
  const navegar = useNavigate();
  const caixa = useCaixa({ usuarioId: usuario?.id ?? '', podeVerClientes: pode('consulta.fiado') });
  const catalogo = caixa.catalogo?.catalogo ?? null;
  const indice = useMemo(() => indexarCatalogo(catalogo?.produtos ?? []), [catalogo]);
  const grupos = useMemo(() => montarTeclasRapidas(catalogo?.produtos ?? []), [catalogo]);
  // Fotos baixadas em segundo plano: os botões abrem com foto mesmo se a internet cair depois.
  useEffect(() => {
    if (catalogo) preaquecerFotos(fotosParaPreaquecer(catalogo.produtos));
  }, [catalogo]);

  const [itens, setItens] = useState<ItemCarrinho[]>([]);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  /** Linha do último item passado (destaque à direita). */
  const [ultimaChave, setUltimaChave] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [peso, setPeso] = useState<PesoPendente | null>(null);
  const [busca, setBusca] = useState<{ resultados: ProdutoCaixa[]; marcado: number } | null>(null);
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const [ultimaVenda, setUltimaVenda] = useState<VendaFila | null>(null);
  const [pagando, setPagando] = useState(false);
  const [escolhendoCliente, setEscolhendoCliente] = useState(false);
  const [consultando, setConsultando] = useState(false);
  /** Comprovante da última venda concluída (F8 imprime; vale até a próxima venda). */
  const [comprovante, setComprovante] = useState<Comprovante | null>(null);
  /** NFC-e (doc 31): janela de emissão e o DANFE da última venda (quando há nota, F8 imprime o DANFE). */
  const [notaAberta, setNotaAberta] = useState(false);
  const [danfe, setDanfe] = useState<Danfe | null>(null);
  const [clienteFiado, setClienteFiado] = useState<ClienteCaixa | null>(null);
  const [confirmarCancelar, setConfirmarCancelar] = useState(false);
  const [verSituacao, setVerSituacao] = useState(false);
  const [verBalanca, setVerBalanca] = useState(false);
  const [verImpressora, setVerImpressora] = useState(false);
  const [abaEscolhida, setAbaEscolhida] = useState<string | null>(null);
  const [telaCheia, setTelaCheia] = useState(false);
  /** F6: desconto na venda toda (centavos). Some ao concluir ou cancelar a venda. */
  const [desconto, setDesconto] = useState(0);
  const [editandoQtd, setEditandoQtd] = useState(false);
  const [dandoDesconto, setDandoDesconto] = useState(false);
  /** F7: menu do caixa e as janelas de abertura, suprimento, sangria e fechamento (doc 24). */
  const [janelaCaixa, setJanelaCaixa] = useState<Exclude<OpcaoMenuCaixa, 'situacao'> | 'menu' | null>(null);
  const podeMovimentarCaixa = pode('caixa.movimentar');
  const podeFecharCaixa = pode('caixa.fechar');
  const sessaoCaixa = useSessaoCaixa({ ativo: podeMovimentarCaixa || podeFecharCaixa });
  const refCampo = useRef<HTMLInputElement>(null);
  const refRolagem = useRef<HTMLDivElement>(null);
  /** Ritmo das teclas no campo de código: separa leitor (rajada) de pessoa digitando (doc 26). */
  const rajada = useRef<Rajada>(RAJADA_VAZIA);

  const cupom = useMemo(() => resumoDoCupom(itens), [itens]);
  const subtotal = cupom.subtotalCentavos;
  const total = subtotal - desconto;
  const podeDesconto = pode('venda.desconto');
  const algumModal =
    pagando ||
    escolhendoCliente ||
    consultando ||
    confirmarCancelar ||
    verSituacao ||
    verBalanca ||
    verImpressora ||
    editandoQtd ||
    dandoDesconto ||
    notaAberta ||
    janelaCaixa !== null;
  // Tirou itens e o desconto ficou maior que a venda: o desconto sai (nunca total negativo).
  useEffect(() => {
    if (desconto > 0 && desconto > subtotal) {
      setDesconto(0);
      if (subtotal > 0) setMensagem({ tipo: 'alerta', texto: 'Desconto retirado: ficou maior que a venda. Aperte F6 para dar de novo.' });
    }
  }, [desconto, subtotal]);
  // A linha escolhida fica sempre à vista no cupom.
  useEffect(() => {
    refRolagem.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selecionado, itens.length]);
  // Balança (doc 18 etapa C): liga a configurada neste computador ao abrir o caixa (porta já autorizada).
  const balanca = useResumoBalanca();
  const balancaOk = balancaPronta(balanca.modo, balanca);
  const indBalanca = indicadorBalanca(balanca.modo, balanca);
  useEffect(() => iniciarBalanca(), []);
  // Balança caiu enquanto esperava o peso: nunca trava, passa para o peso digitado com um aviso.
  useEffect(() => {
    if (peso && !peso.manual && !balancaOk) {
      setPeso({ ...peso, manual: true });
      setMensagem({ tipo: 'alerta', texto: 'Balança sem leitura: digite o peso' });
    }
  }, [peso, balancaOk]);
  useEffect(() => {
    if (peso && !peso.manual && peso.incluirAoEstabilizar && balanca.situacao?.tipo === 'ESTAVEL') void confirmarBalanca(peso);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o peso muda
  }, [peso, balanca.situacao]);
  const aba = abaValida(grupos, abaEscolhida);
  const grupoAtual = grupos.find((g) => g.categoria === aba) ?? null;
  const ultimoItem = itens.find((i) => i.chave === ultimaChave) ?? itens[itens.length - 1] ?? null;
  const temRetaguarda = MENU.some((i) => i.para !== '/caixa' && pode(i.acao));
  // Pedido pago no site: o operador também fica sabendo (som + aviso + selo na barra), sem sair do caixa.
  const pedidosDoSite = useNovosPedidos(pode('pedido.gerenciar'), 'caixa');

  // Campo de código sempre focado (exceto com janela aberta).
  const focarCampo = useCallback(() => {
    if (!algumModal) setTimeout(() => refCampo.current?.focus(), 0);
  }, [algumModal]);
  useEffect(focarCampo, [focarCampo, peso, itens.length]);
  // Leitor sem terminador (EL250 com "Nenhum"): rajada de dígitos + silêncio = leitura terminada.
  useEffect(() => {
    if (!texto || algumModal) return;
    const t = setTimeout(() => {
      if (fimDeLeituraSemEnter(rajada.current, texto, performance.now())) enviarCampo();
    }, SILENCIO_FIM_LEITURA_MS + 10);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o texto muda
  }, [texto]);

  // Tela cheia do navegador (some a barra de endereço). Acompanha F11 / Esc do navegador.
  useEffect(() => {
    const aoMudar = () => setTelaCheia(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', aoMudar);
    return () => document.removeEventListener('fullscreenchange', aoMudar);
  }, []);
  async function alternarTelaCheia() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen();
        // Sem isto o Esc do caixa tiraria da tela cheia (Chrome/Edge: segurar Esc ainda sai).
        void (navigator as Navigator & { keyboard?: { lock?: (teclas: string[]) => Promise<void> } }).keyboard?.lock?.(['Escape']).catch(() => {});
      }
    } catch {
      /* navegador sem Fullscreen API: o caixa já ocupa a janela toda */
    }
    focarCampo();
  }

  function incluir(produto: ProdutoCaixa, quantidadeMilesimos: number, codigoLido: string, origemPeso?: 'BALANCA' | 'DIGITADO') {
    const chave = gerarUuid();
    try {
      const lista = adicionarItem(
        itens,
        { produto, quantidadeMilesimos, precoUnitarioCentavos: produto.precoCentavos, codigoLido, origemPeso },
        chave,
      );
      setItens(lista);
      const linha = lista.find((i) => i.chave === chave) ?? lista.find((i) => i.produto.id === produto.id);
      setSelecionado(linha?.chave ?? null);
      setUltimaChave(linha?.chave ?? null);
      setUltimaVenda(null);
      setMensagem(produto.esgotado ? { tipo: 'alerta', texto: `${produto.nome} está marcado como esgotado. Incluído mesmo assim.` } : null);
    } catch (e) {
      if (e instanceof ErroValorInvalido) setMensagem({ tipo: 'erro', texto: primeiraMaiuscula(e.message) });
      else throw e;
    }
  }

  async function escolherProduto(produto: ProdutoCaixa, quantidade: number | null, codigoLido: string) {
    setBusca(null);
    setTexto('');
    if (quantidade !== null) return incluir(produto, quantidade, codigoLido, produto.fracionavel ? 'DIGITADO' : undefined);
    setMensagem(produto.esgotado ? { tipo: 'alerta', texto: `${produto.nome} está marcado como esgotado` } : null);
    // Produto por kg com balança: mostra o peso ao vivo; Enter confirma quando estabilizar (ou digita, F9).
    if (balancaOk) {
      produtoNoPrato(); // só na simulada: "põe" o produto no prato
      setPeso({ produto, codigoLido, manual: false });
      return;
    }
    // Sem balança: pede o peso digitado (plano B).
    const pesoLido = await obterPesoDaBalanca();
    if (pesoLido !== null && pesoLido > 0) return incluir(produto, pesoLido, codigoLido, 'BALANCA');
    setPeso({ produto, codigoLido, manual: true });
  }

  /** Tecla rápida = mesmo que digitar o código do produto. */
  function tocarTecla(p: ProdutoCaixa) {
    if (!catalogo) return;
    void escolherProduto(p, p.fracionavel ? null : 1000, String(p.codigoCurto));
    focarCampo();
  }

  function enviarCampo(e?: FormEvent) {
    e?.preventDefault();
    if (peso) {
      // Campo vazio com a balança: Enter usa o peso estável.
      if (!texto.trim() && !peso.manual) return void confirmarBalanca(peso);
      if (pareceCodigoDeBarras(texto)) {
        // Leitor disparado com o produto ainda na balança: o código NÃO vira peso (doc 26).
        setTexto('');
        return setMensagem({
          tipo: 'erro',
          texto: `Código lido no lugar do peso. Confirme o peso de ${peso.produto.nome} (Enter) ou aperte Esc e passe o outro produto.`,
        });
      }
      const q = pesoDigitadoParaMilesimos(texto);
      if (q === null) return setMensagem({ tipo: 'erro', texto: 'Peso inválido. Digite em kg, ex.: 1,350' });
      incluir(peso.produto, q, peso.codigoLido, 'DIGITADO');
      terminarPeso();
      return;
    }
    if (busca && busca.resultados.length > 0) {
      const p = busca.resultados[busca.marcado]!;
      return void escolherProduto(p, p.fracionavel ? null : 1000, p.nome);
    }
    if (!texto.trim()) {
      if (itens.length > 0) setMensagem({ tipo: 'alerta', texto: 'Para pagar, aperte F2' });
      return;
    }
    if (!catalogo) return setMensagem({ tipo: 'erro', texto: 'Catálogo ainda não baixado. Conecte à internet uma vez.' });
    const r = resolverEntrada(indice, texto);
    if (r.tipo === 'ERRO') {
      setMensagem({ tipo: 'erro', texto: r.mensagem });
      setTexto('');
    } else if (r.tipo === 'BUSCA') {
      if (r.resultados.length === 0) setMensagem({ tipo: 'erro', texto: `Nenhum produto com "${r.termo}"` });
      else setBusca({ resultados: r.resultados, marcado: 0 });
    } else {
      void escolherProduto(r.produto, r.quantidadeMilesimos, r.codigoLido);
    }
  }

  function aoMudarTexto(v: string) {
    setTexto(v);
    // Letras: mostra a busca enquanto digita (o leitor de código só manda números).
    if (!peso && /\p{L}/u.test(v) && !/^\d+([.,]\d+)?\s*[*xX]/.test(v.trim()) && v.trim().length >= 2) {
      const resultados = buscarPorNome(indice, v);
      setBusca(resultados.length ? { resultados, marcado: 0 } : null);
    } else {
      setBusca(null);
    }
  }

  async function confirmarBalanca(p: PesoPendente) {
    const decisao = confirmarPesoDaBalanca(balanca.situacao);
    const lido = decisao.tipo === 'INCLUIR' ? await obterPesoDaBalanca() : null;
    if (lido === null) {
      // Como no PDV: o Enter fica "guardado" e o item entra assim que o peso estabilizar.
      setPeso({ ...p, incluirAoEstabilizar: true });
      const mexendo = !balanca.situacao || balanca.situacao.tipo === 'ESTABILIZANDO' || balanca.situacao.tipo === 'INSTAVEL';
      return setMensagem({ tipo: 'alerta', texto: mexendo ? 'Inclui assim que o peso estabilizar…' : decisao.tipo === 'ESPERAR' ? decisao.texto : '' });
    }
    incluir(p.produto, lido, p.codigoLido, 'BALANCA');
    terminarPeso();
  }

  function terminarPeso() {
    setPeso(null);
    setTexto('');
    pratoLivre(); // só na simulada
  }

  /** F9: alterna entre o peso da balança e o peso digitado. */
  function alternarPesoManual() {
    if (!peso) return;
    if (peso.manual && !balancaOk) return setMensagem({ tipo: 'alerta', texto: 'Balança sem leitura: digite o peso' });
    setPeso({ ...peso, manual: !peso.manual });
    setMensagem(null);
    focarCampo();
  }

  function desistirDoPeso() {
    if (!peso) return;
    terminarPeso();
    setMensagem({ tipo: 'alerta', texto: `${peso.produto.nome} não incluído` });
  }

  function cancelarVenda() {
    setItens([]);
    setDesconto(0);
    setSelecionado(null);
    setUltimaChave(null);
    setPeso(null);
    setTexto('');
    setBusca(null);
    setConfirmarCancelar(false);
    pratoLivre();
    setMensagem({ tipo: 'alerta', texto: 'Venda cancelada' });
  }

  function pedirCancelamento() {
    if (itens.length === 0) return;
    setConfirmarCancelar(true);
  }

  /** Única forma de remover (Del, rodapé e X da linha). Sem `chave`: o item escolhido. */
  function removerLinhaDaVenda(chave: string | null = null) {
    const r = removerLinha(itens, chave, selecionado);
    if (!r) return;
    setItens(r.itens);
    setSelecionado(r.selecionado);
    setMensagem({ tipo: 'alerta', texto: `Item removido: ${r.removido.produto.nome}` });
  }

  function moverSelecao(passo: 1 | -1) {
    if (!itens.length) return;
    const atual = itens.findIndex((i) => i.chave === selecionado);
    const prox = Math.min(itens.length - 1, Math.max(0, (atual < 0 ? itens.length : atual) + passo));
    setSelecionado(itens[prox]!.chave);
  }

  function abrirPagamento() {
    if (itens.length === 0) return setMensagem({ tipo: 'erro', texto: 'Inclua pelo menos um item' });
    if (peso) return setMensagem({ tipo: 'erro', texto: `Informe o peso de ${peso.produto.nome} ou aperte Esc` });
    setClienteFiado(null);
    setPagando(true);
  }

  /** F4: escolhe o cliente e abre o pagamento já em Fiado. */
  function abrirClienteFiado() {
    const acao = acaoDoF4({ qtdItens: itens.length, aguardandoPeso: peso?.produto.nome ?? null, clientes: caixa.clientes?.clientes ?? null });
    if (acao.tipo === 'ERRO') {
      setMensagem({ tipo: 'erro', texto: acao.texto });
      focarCampo();
      return;
    }
    setEscolhendoCliente(true);
  }

  async function concluirVenda(pagamentos: PagamentoEnvio[], cliente: ClienteCaixa | null) {
    const venda = await caixa.registrarVenda({ itens, pagamentos, cliente, descontoCentavos: desconto, podeDarDesconto: podeDesconto });
    const novo = montarComprovante(venda, itens, usuario?.nome ?? '');
    setComprovante(novo);
    setDanfe(null);
    // Impressora (doc 26): imprime sozinho se configurado; senão só abre a gaveta (dinheiro). A venda já está gravada.
    const formas = venda.payload.pagamentos.map((p) => p.forma);
    if (deveImprimirSozinho(configImpressora(), novo.fiado)) imprimirComprovante(novo, { abrirGaveta: deveAbrirGaveta(configImpressora(), formas) });
    else abrirGavetaSePrecisar(formas).catch((e: unknown) => setMensagem({ tipo: 'alerta', texto: `Gaveta não abriu: ${textoErro(e)}` }));
    setPagando(false);
    setClienteFiado(null);
    setItens([]);
    setDesconto(0);
    setSelecionado(null);
    setUltimaChave(null);
    setMensagem(null);
    setUltimaVenda(venda);
  }

  /** Linha escolhida (ou a última), para F5 e +/-. */
  const linhaEscolhida = itens.find((i) => i.chave === selecionado) ?? itens.at(-1) ?? null;

  /** F5: muda a quantidade (ou corrige o peso) do item escolhido. */
  function abrirQuantidade() {
    if (peso) return setMensagem({ tipo: 'erro', texto: `Informe o peso de ${peso.produto.nome} ou aperte Esc` });
    if (!linhaEscolhida) return setMensagem({ tipo: 'erro', texto: 'Passe um item primeiro' });
    setSelecionado(linhaEscolhida.chave);
    setEditandoQtd(true);
  }

  function trocarQuantidade(chave: string, quantidadeMilesimos: number) {
    const lista = alterarQuantidade(itens, chave, quantidadeMilesimos);
    setItens(lista);
    setUltimaChave(chave);
    setMensagem(null);
  }

  /** + e - no campo vazio: soma ou tira 1 do item por unidade escolhido (como no teclado do PDV). */
  function somarUm(passo: 1 | -1) {
    if (!linhaEscolhida) return;
    if (linhaEscolhida.produto.fracionavel) return setMensagem({ tipo: 'alerta', texto: 'Produto por peso: aperte F5 para corrigir o peso' });
    const nova = linhaEscolhida.quantidadeMilesimos + passo * 1000;
    if (nova <= 0) return removerLinhaDaVenda(linhaEscolhida.chave);
    trocarQuantidade(linhaEscolhida.chave, nova);
  }

  /** F6: desconto (só quem tem a permissão; PROVISÓRIO, Q-020). */
  function abrirDesconto() {
    if (!podeDesconto) return setMensagem({ tipo: 'erro', texto: 'Desconto só com login de administrador' });
    if (itens.length === 0) return setMensagem({ tipo: 'erro', texto: 'Inclua pelo menos um item' });
    if (peso) return setMensagem({ tipo: 'erro', texto: `Informe o peso de ${peso.produto.nome} ou aperte Esc` });
    setDandoDesconto(true);
  }

  /** F7: menu do caixa. */
  function abrirMenuCaixa() {
    setJanelaCaixa('menu');
  }

  function escolherNoMenuCaixa(o: OpcaoMenuCaixa) {
    if (o === 'situacao') {
      setJanelaCaixa(null);
      return setVerSituacao(true);
    }
    // Fechar no meio de uma venda deixaria essa venda fora da conferência.
    if (o === 'fechar' && (itens.length > 0 || peso)) {
      setJanelaCaixa(null);
      setMensagem({ tipo: 'erro', texto: 'Conclua ou cancele a venda antes de fechar o caixa' });
      return focarCampo();
    }
    setJanelaCaixa(o);
  }

  function fecharJanelaCaixa() {
    setJanelaCaixa(null);
    focarCampoDepois(refCampo);
  }

  /** F3: consulta de preço (não mexe na venda). */
  function abrirConsulta() {
    if (!catalogo) return setMensagem({ tipo: 'erro', texto: 'Catálogo ainda não baixado. Conecte à internet uma vez.' });
    setConsultando(true);
  }

  /**
   * F8 (ou sozinho ao concluir): imprime o comprovante. Elgin i9 direto na porta (ESC/POS) ou pelo Windows
   * (janela de impressão do navegador com a folha HTML). Falha na impressora nunca desfaz a venda: só avisa.
   */
  function imprimirComprovante(c: Comprovante | null = comprovante, opcoes: { abrirGaveta?: boolean } = {}) {
    // A última venda tem NFC-e: o F8 imprime o DANFE (o documento que vai para o cliente).
    if (danfe && c === comprovante) return imprimirDanfe(danfe);
    if (!c) {
      setMensagem({ tipo: 'alerta', texto: 'Nenhuma venda concluída ainda para imprimir' });
      return focarCampo();
    }
    if (modoImpressoraEfetivo() === 'DIRETA') {
      imprimirComprovanteDireto(c, opcoes).catch((e: unknown) =>
        setMensagem({ tipo: 'erro', texto: `Impressora: ${textoErro(e)} Aperte F8 para tentar de novo.` }),
      );
      return focarCampo();
    }
    // Espera o React desenhar a folha antes de abrir a impressão.
    setTimeout(() => {
      window.print();
      focarCampo();
    }, 50);
  }

  /** DANFE NFC-e: direto na i9 (QR nativo) ou pelo Windows (folha HTML com QR em SVG). Falha nunca mexe na venda. */
  function imprimirDanfe(d: Danfe) {
    setDanfe(d);
    if (modoImpressoraEfetivo() === 'DIRETA') {
      imprimirDanfeDireto(d).catch((e: unknown) =>
        setMensagem({ tipo: 'erro', texto: `Impressora: ${textoErro(e)} Aperte F8 para tentar de novo.` }),
      );
      return focarCampo();
    }
    setTimeout(() => {
      window.print();
      focarCampo();
    }, 50);
  }

  /** Sair do caixa (Retaguarda ou Sair) só com a venda vazia: nada some sem querer. */
  function podeDeixarOCaixa(): boolean {
    if (itens.length === 0 && !peso) return true;
    setMensagem({ tipo: 'erro', texto: 'Conclua ou cancele a venda antes de sair do caixa' });
    focarCampo();
    return false;
  }

  // Atalhos que valem com o foco no campo de código.
  function aoTeclarCampo(e: KeyboardEventReact<HTMLInputElement>) {
    if (e.key.length === 1) rajada.current = registrarTecla(rajada.current, performance.now());
    if (e.key === 'Tab' && texto.trim()) {
      // Leitor configurado com terminador Tab (EL250 §11): vale como Enter, e o foco não pula para outro botão.
      e.preventDefault();
      enviarCampo();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const passo = e.key === 'ArrowDown' ? 1 : -1;
      if (busca) {
        const n = busca.resultados.length;
        setBusca({ ...busca, marcado: (busca.marcado + passo + n) % n });
      } else moverSelecao(passo);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (peso) desistirDoPeso();
      else if (busca || texto) {
        setBusca(null);
        setTexto('');
      } else if (itens.length) {
        setConfirmarCancelar(true);
      } else {
        setMensagem(null); // nada a cancelar: só limpa o aviso (ex.: erro anterior)
      }
    } else if (e.key === 'Delete' && !texto) {
      e.preventDefault();
      removerLinhaDaVenda();
    } else if ((e.key === '+' || e.key === '-') && !texto && !peso && itens.length > 0) {
      e.preventDefault();
      somarUm(e.key === '+' ? 1 : -1);
    }
  }

  // F2, F3, F4 e F8 em qualquer lugar da tela do caixa (fora das janelas).
  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      // F5 nunca recarrega a página do caixa (nem com janela aberta): a venda em andamento sumiria.
      if (e.key === 'F5') e.preventDefault();
      // Foco fora do campo (clicou num botão) e chegou dígito/letra: é o leitor. Leva para o campo de código.
      const alvo = e.target instanceof HTMLElement ? e.target : null;
      const alvoEditavel = !!alvo && (alvo.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(alvo.tagName));
      if (teclaVaiParaOCampo({ tecla: e.key, algumModal, alvoEditavel, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey })) {
        e.preventDefault();
        rajada.current = registrarTecla(rajada.current, performance.now());
        refCampo.current?.focus();
        aoMudarTexto(texto + e.key);
        return;
      }
      if (algumModal) return;
      if (e.key === 'F2') {
        e.preventDefault();
        abrirPagamento();
      } else if (e.key === 'F3') {
        e.preventDefault();
        abrirConsulta();
      } else if (e.key === 'F4') {
        e.preventDefault();
        abrirClienteFiado();
      } else if (e.key === 'F5') {
        e.preventDefault(); // F5 do navegador recarregaria a página no meio da venda
        abrirQuantidade();
      } else if (e.key === 'F6') {
        e.preventDefault();
        abrirDesconto();
      } else if (e.key === 'F7') {
        e.preventDefault();
        abrirMenuCaixa();
      } else if (e.key === 'F8') {
        e.preventDefault();
        imprimirComprovante();
      } else if (e.key === 'F9') {
        e.preventDefault();
        alternarPesoManual();
      }
    }
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  });

  const estado: { tipo: 'livre' | 'venda' | 'peso' | 'pagando'; texto: string } = pagando
    ? { tipo: 'pagando', texto: 'Recebendo pagamento' }
    : peso
      ? { tipo: 'peso', texto: 'Aguardando peso' }
      : itens.length > 0
        ? { tipo: 'venda', texto: 'Venda em andamento' }
        : { tipo: 'livre', texto: 'Caixa livre' };
  const situacao = situacaoDoCaixa({ conexao: caixa.conexao, pendentes: caixa.pendentes.length, rejeitadas: caixa.rejeitadas.length });
  const qtdItens = itens.length;

  return (
    <div className={css.caixa}>
      {/* ---------- barra fina do caixa ---------- */}
      <header className={css.barra}>
        <span className={css.barraMarca}>
          <Marca sub="Caixa" />
        </span>
        <span className={css.barraOperador} title="Operador do caixa">
          <span className={css.avatar} aria-hidden="true">
            {iniciais(usuario?.nome ?? '')}
          </span>
          <span className={css.barraQuem}>
            <span className={css.barraNome}>{usuario?.nome}</span>
            <span className={css.barraCaixa}>{NOME_DISPOSITIVO}</span>
          </span>
        </span>
        <span className={`${css.estadoVenda} ${css[`estado_${estado.tipo}`]}`} role="status">
          {estado.texto}
        </span>
        {indBalanca && (
          <button
            type="button"
            className={`${css.situacao} ${css.indicadorBalanca} ${css[`situacao_${indBalanca.nivel}`]}`}
            onClick={() => setVerBalanca(true)}
            aria-label={`${indBalanca.texto}. Abrir balança`}
            aria-haspopup="dialog"
            title="Balança: testar leitura e configurar"
          >
            <span className={css.bolinha} aria-hidden="true" />
            <span>{indBalanca.texto}</span>
            {balancaOk && pesoAoVivo(balanca.situacao) !== null && (
              <span className={`${css.balancaPeso} numero`}>{formatarQuantidade(pesoAoVivo(balanca.situacao), 'KG')}</span>
            )}
          </button>
        )}
        <button
          type="button"
          className={`${css.situacao} ${css[`situacao_${situacao.nivel}`]}`}
          onClick={() => setVerSituacao(true)}
          aria-label={`${situacao.texto}. Ver situação do caixa`}
          aria-haspopup="dialog"
        >
          <span className={css.bolinha} aria-hidden="true" />
          <span role="status">{situacao.texto}</span>
          {caixa.sincronizando && <span className={css.enviando}>enviando…</span>}
        </button>
        {(podeMovimentarCaixa || podeFecharCaixa) && !sessaoCaixa.carregando && !sessaoCaixa.erro && (
          <button
            type="button"
            className={`${css.situacao} ${sessaoCaixa.sessao ? css.situacao_ok : css.situacao_alerta}`}
            onClick={abrirMenuCaixa}
            aria-haspopup="dialog"
            title="Abrir, suprimento, sangria e fechamento (F7)"
          >
            <span className={css.bolinha} aria-hidden="true" />
            <span>
              {sessaoCaixa.sessao ? (
                <>
                  Aberto <span className={css.rotuloBarra}>às {formatarHora(sessaoCaixa.sessao.abertaEm)}</span>
                </>
              ) : (
                'Caixa não aberto'
              )}
            </span>
          </button>
        )}
        {pedidosDoSite > 0 && (
          <button
            type="button"
            className={`${css.situacao} ${css.situacao_alerta ?? ''}`}
            onClick={() => podeDeixarOCaixa() && navegar('/pedidos')}
            title="Pedidos do site pagos esperando separação"
            aria-label={`${pedidosDoSite} ${pedidosDoSite === 1 ? "pedido do site" : "pedidos do site"} esperando separação`}
          >
            <Icone nome="caminhao" tamanho={16} />
            <span>
              {pedidosDoSite} <span className={css.rotuloBarra}>{pedidosDoSite === 1 ? 'pedido do site' : 'pedidos do site'}</span>
            </span>
          </button>
        )}
        <Relogio />
        <span className={css.barraAcoes}>
          <button type="button" className={`${css.botaoBarra} ${css.soPc}`} onClick={() => void alternarTelaCheia()}>
            {telaCheia ? 'Sair da tela cheia' : 'Tela cheia'}
          </button>
          {temRetaguarda && (
            <button
              type="button"
              className={css.botaoBarra}
              onClick={() => usuario && podeDeixarOCaixa() && navegar(entradaDaRetaguarda(usuario.perfil))}
              title="Voltar para a retaguarda (fiado, clientes, produtos…)"
              aria-label="Retaguarda"
            >
              <Icone nome="painel" tamanho={18} />
              <span className={css.rotuloBarra}>Retaguarda</span>
            </button>
          )}
          <BotaoTema className={css.botaoBarra} />
          <button type="button" className={css.botaoBarra} onClick={() => podeDeixarOCaixa() && void sair()} aria-label="Sair" title="Sair">
            <Icone nome="sair" tamanho={18} />
            <span className={css.rotuloBarra}>Sair</span>
          </button>
        </span>
      </header>

      {/* Só erros que pedem ação ficam na tela; o resto vai para o detalhe da situação. */}
      {(caixa.erroArmazenamento || caixa.envioPausado || (!catalogo && caixa.catalogo)) && (
        <div className={css.avisos}>
          {caixa.erroArmazenamento && <Aviso tipo="erro">Erro no armazenamento local: {caixa.erroArmazenamento}</Aviso>}
          {!catalogo && caixa.catalogo && (
            <Aviso tipo="erro">Sem catálogo neste computador. Conecte à internet e recarregue a página uma vez.</Aviso>
          )}
          {caixa.envioPausado && (
            <Aviso tipo="erro" acao={<Botao variante="secundario" onClick={() => void caixa.sincronizar(true)}>Tentar de novo</Botao>}>
              Envio das vendas parado: {caixa.envioPausado}. As vendas continuam guardadas.
            </Aviso>
          )}
        </div>
      )}

      <div className={css.corpo}>
        {/* ---------- esquerda: código + teclas rápidas ---------- */}
        <section className={css.esquerda} aria-label="Passar produtos">
          <form onSubmit={enviarCampo} className={css.entrada}>
            <label htmlFor="campo-codigo" className={peso ? css.entradaRotulo : css.soLeitor}>
              {peso ? (
                peso.manual ? (
                  <>
                    Peso de <strong>{peso.produto.nome}</strong> ({precoPorUnidade(peso.produto)}), em kg
                  </>
                ) : (
                  <>
                    <strong>{peso.produto.nome}</strong> na balança ({precoPorUnidade(peso.produto)}): Enter confirma o peso
                  </>
                )
              ) : (
                'Código, código de barras ou nome do produto'
              )}
            </label>
            <div className={css.entradaLinha}>
              <Icone nome={peso ? 'caixa' : 'busca'} tamanho={24} />
              <input
                id="campo-codigo"
                ref={refCampo}
                className={`${css.entradaCampo} ${peso ? css.entradaPeso : ''} ${peso && balancaOk ? css.entradaPesoDois : ''}`}
                value={texto}
                onChange={(e) => aoMudarTexto(e.target.value)}
                onKeyDown={aoTeclarCampo}
                onBlur={() =>
                  !algumModal &&
                  setTimeout(() => {
                    // volta o foco se ele "caiu" no vazio (clique fora de botão/campo)
                    if (document.activeElement === document.body) refCampo.current?.focus();
                  }, 0)
                }
                autoComplete="off"
                spellCheck={false}
                inputMode={peso ? 'decimal' : 'text'}
                placeholder={peso ? (peso.manual ? '0,000' : 'Enter usa o peso da balança') : 'Passe o código ou digite o nome'}
                aria-describedby="mensagem-caixa"
              />
              {peso && (
                <span className={css.botoesPeso}>
                  {balancaOk && (
                    <button type="button" className={css.desistir} onMouseDown={(e) => e.preventDefault()} onClick={alternarPesoManual}>
                      {peso.manual ? 'Usar balança' : 'Digitar peso'} <kbd className={css.tecla}>F9</kbd>
                    </button>
                  )}
                  <button type="button" className={css.desistir} onClick={() => { desistirDoPeso(); focarCampo(); }}>
                    Desistir <kbd className={css.tecla}>Esc</kbd>
                  </button>
                </span>
              )}
            </div>
            <div id="mensagem-caixa" className={`${css.mensagem} ${mensagem ? css[`mensagem_${mensagem.tipo}`] : ''}`} aria-live="polite">
              {mensagem?.texto ?? (peso ? dicaDoPeso(peso, texto, balanca.situacao) : DICA_CAMPO)}
            </div>
            {busca && (
              <ul className={css.busca} role="listbox" aria-label="Produtos encontrados">
                {busca.resultados.map((p, n) => (
                  <li
                    key={p.id}
                    role="option"
                    aria-selected={n === busca.marcado}
                    className={n === busca.marcado ? css.buscaMarcado : ''}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void escolherProduto(p, p.fracionavel ? null : 1000, p.nome)}
                  >
                    <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} />
                    <span className={css.buscaCodigo}>{p.codigoCurto}</span>
                    <span>
                      {p.nome}
                      {p.esgotado && <span className={`selo selo--perigo ${css.seloBusca}`}>Esgotado</span>}
                    </span>
                    <span className="numero">{precoPorUnidade(p)}</span>
                  </li>
                ))}
              </ul>
            )}
          </form>

          <TeclasRapidas
            grupos={grupos}
            aba={aba}
            produtos={grupoAtual?.produtos ?? []}
            aoEscolherAba={(c) => {
              setAbaEscolhida(c);
              focarCampo();
            }}
            aoTocar={tocarTecla}
            emPeso={peso?.produto.id ?? null}
            semCatalogo={!catalogo}
            podeEditar={pode('produto.editar')}
          />
        </section>

        {/* ---------- direita: o cupom (visor do item, itens em colunas, totais) ---------- */}
        <aside className={css.direita} aria-label="Venda atual">
          <div
            className={`${css.visor} ${!peso && !ultimoItem ? (ultimaVenda ? css.visorVendaFeita : css.visorLivre) : ''}`}
            aria-live="polite"
          >
            {peso && !peso.manual ? (
              <VisorBalanca produto={peso.produto} situacao={balanca.situacao} />
            ) : peso ? (
              <span className={css.visorComFoto}>
                <FotoProduto nome={peso.produto.nome} fotoUrl={peso.produto.fotoUrl} tamanho="m" prioridade className={css.visorFoto} />
                <span>
                  <span className={css.visorRotulo}>Aguardando peso</span>
                  <span className={css.visorNome}>{peso.produto.nome}</span>
                  <span className={css.visorConta}>{precoPorUnidade(peso.produto)}</span>
                </span>
              </span>
            ) : ultimoItem ? (
              <span className={css.visorComFoto}>
                <FotoProduto
                  nome={ultimoItem.produto.nome}
                  fotoUrl={ultimoItem.produto.fotoUrl}
                  tamanho="m"
                  prioridade
                  className={css.visorFoto}
                />
                <span>
                  <span className={css.visorRotulo}>
                    Último item · cód. <span className="numero">{ultimoItem.produto.codigoCurto}</span>
                  </span>
                  <span className={css.visorNome}>{ultimoItem.produto.nome}</span>
                  <span className={css.visorLinha}>
                    <span className={`${css.visorConta} numero`}>
                      {quantidadeComUnidade(ultimoItem.quantidadeMilesimos, ultimoItem.produto.unidade)} × {precoPorUnidade(ultimoItem.produto)}
                    </span>
                    <strong className={`${css.visorValor} numero`}>{formatarDinheiro(subtotalItem(ultimoItem))}</strong>
                  </span>
                </span>
              </span>
            ) : ultimaVenda ? (
              <>
                <span className={css.visorRotulo}>
                  Venda nº {ultimaVenda.sequencia} registrada · {ultimaVenda.resumo.formas.map((f) => ROTULO_FORMA[f]).join(' + ')}
                  {ultimaVenda.resumo.clienteNome && ` · ${ultimaVenda.resumo.clienteNome}`}
                </span>
                <span className={css.visorLinha} role="status">
                  <span className={css.visorNome}>{ultimaVenda.resumo.trocoCentavos > 0 ? 'Troco' : 'Sem troco'}</span>
                  {ultimaVenda.resumo.trocoCentavos > 0 && (
                    <strong className={`${css.visorValor} ${css.visorTroco} numero`}>{formatarDinheiro(ultimaVenda.resumo.trocoCentavos)}</strong>
                  )}
                </span>
                <span className={`${css.visorDica} ${css.soPc}`}>
                  <kbd className={css.tecla}>F8</kbd> imprime o comprovante{pode('fiscal.emitir') && (danfe ? ' · NFC-e emitida' : ' · botão NFC-e emite a nota fiscal')}
                </span>
              </>
            ) : (
              <>
                <span className={css.visorLivreTitulo}>Caixa livre</span>
                <span className={css.visorConta}>Passe o código, digite o nome ou toque no produto</span>
              </>
            )}
          </div>

          <div className={css.itens}>
            <div className={css.cupomCabecalho}>
              <h2 className={css.itensTitulo}>Cupom</h2>
              <span className={`${css.cupomContagem} numero`}>
                {cupom.linhas} {cupom.linhas === 1 ? 'item' : 'itens'}
              </span>
              {qtdItens > 0 && (
                <button type="button" className={`${css.linkPerigo} ${css.soCelular}`} onClick={pedirCancelamento}>
                  Cancelar venda
                </button>
              )}
            </div>
            <div className={css.cupomColunas} aria-hidden="true">
              <span>#</span>
              <span>Produto</span>
              <span>Qtd.</span>
              <span>Valor</span>
              <span />
            </div>
            <div className={css.itensRolagem} ref={refRolagem}>
              {qtdItens === 0 ? (
                <p className={css.itensVazio}>Nenhum item nesta venda.</p>
              ) : (
                <ol className={css.listaItens}>
                  {itens.map((i, n) => (
                    <li
                      key={i.chave}
                      className={`${css.item} ${i.chave === selecionado ? css.itemSelecionado : ''}`}
                      aria-current={i.chave === selecionado || undefined}
                      onClick={() => {
                        setSelecionado(i.chave);
                        focarCampo();
                      }}
                      onDoubleClick={() => {
                        setSelecionado(i.chave);
                        setEditandoQtd(true);
                      }}
                    >
                      <span className={`${css.itemNumero} numero`}>{String(n + 1).padStart(3, '0')}</span>
                      <span className={css.itemTexto}>
                        <span className={css.itemNome}>
                          {i.produto.nome}
                          {i.produto.esgotado && <span className={`selo selo--perigo ${css.seloBusca}`}>Esgotado</span>}
                        </span>
                        <span className={`${css.itemConta} numero`}>
                          cód. {i.produto.codigoCurto} · {precoPorUnidade(i.produto)}
                          {i.origemPeso === 'BALANCA' && ' · balança'}
                        </span>
                      </span>
                      <span className={`${css.itemQtd} numero`}>{quantidadeComUnidade(i.quantidadeMilesimos, i.produto.unidade)}</span>
                      <strong className={`${css.itemValor} numero`}>{formatarDinheiro(subtotalItem(i))}</strong>
                      <button
                        type="button"
                        className={css.botaoX}
                        aria-label={`Remover ${i.produto.nome}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          removerLinhaDaVenda(i.chave);
                          focarCampo();
                        }}
                      >
                        <Icone nome="fechar" tamanho={16} />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <dl className={css.cupomTotais}>
              <div>
                <dt>Volumes</dt>
                <dd className="numero">{textoVolumes(cupom.unidades, cupom.pesoMilesimos)}</dd>
              </div>
              <div>
                <dt>Subtotal</dt>
                <dd className="numero">{formatarDinheiro(subtotal)}</dd>
              </div>
              {desconto > 0 && (
                <div className={css.cupomDesconto}>
                  <dt>Desconto</dt>
                  <dd className="numero">- {formatarDinheiro(desconto)}</dd>
                </div>
              )}
            </dl>
          </div>

          <div className={css.total}>
            <div className={css.totalLinha}>
              <span className={css.totalRotulo}>Total a pagar</span>
              <span className={`${css.totalValor} numero`} data-testid="total-caixa">
                {formatarDinheiro(total)}
              </span>
            </div>
            <button type="button" className={css.botaoPagar} onClick={abrirPagamento} disabled={qtdItens === 0}>
              Pagar <kbd className={css.tecla}>F2</kbd>
            </button>
          </div>
        </aside>
      </div>

      {/* ---------- rodapé: faixa de teclas, como num teclado de PDV ---------- */}
      <footer className={css.rodape} aria-label="Atalhos do teclado">
        <button type="button" className={css.atalho} onClick={abrirPagamento} disabled={qtdItens === 0}>
          <kbd className={css.tecla}>F2</kbd> Pagar
        </button>
        <button type="button" className={css.atalho} onClick={abrirConsulta} disabled={!catalogo}>
          <kbd className={css.tecla}>F3</kbd> Preço
        </button>
        <button type="button" className={css.atalho} onClick={abrirClienteFiado} disabled={qtdItens === 0 || !caixa.clientes?.clientes.length}>
          <kbd className={css.tecla}>F4</kbd> Fiado
        </button>
        <button type="button" className={css.atalho} onClick={abrirQuantidade} disabled={qtdItens === 0}>
          <kbd className={css.tecla}>F5</kbd> Quantidade
        </button>
        {podeDesconto && (
          <button type="button" className={css.atalho} onClick={abrirDesconto} disabled={qtdItens === 0}>
            <kbd className={css.tecla}>F6</kbd> Desconto
          </button>
        )}
        <button type="button" className={css.atalho} onClick={abrirMenuCaixa}>
          <kbd className={css.tecla}>F7</kbd> Caixa
        </button>
        <button type="button" className={css.atalho} onClick={() => imprimirComprovante()} disabled={!comprovante}>
          <kbd className={css.tecla}>F8</kbd> Imprimir
        </button>
        {pode('fiscal.emitir') && (
          <button type="button" className={css.atalho} onClick={() => setNotaAberta(true)} disabled={qtdItens > 0}>
            NFC-e
          </button>
        )}
        {balanca.modo !== 'NENHUMA' && (
          <button type="button" className={css.atalho} onMouseDown={(e) => e.preventDefault()} onClick={alternarPesoManual} disabled={!peso || !balancaOk}>
            <kbd className={css.tecla}>F9</kbd> {peso?.manual && balancaOk ? 'Balança' : 'Digitar peso'}
          </button>
        )}
        <span className={css.rodapeSeparador} aria-hidden="true" />
        <button type="button" className={css.atalho} onClick={() => { removerLinhaDaVenda(); focarCampo(); }} disabled={qtdItens === 0}>
          <kbd className={css.tecla}>Del</kbd> Tirar item
        </button>
        <button type="button" className={css.atalho} onClick={pedirCancelamento} disabled={qtdItens === 0}>
          <kbd className={css.tecla}>Esc</kbd> Cancelar
        </button>
        <span className={css.atalhoSetas}>
          <button type="button" className={css.atalho} onClick={() => { moverSelecao(-1); focarCampo(); }} disabled={qtdItens === 0} aria-label="Item anterior">
            <kbd className={css.tecla}>↑</kbd>
          </button>
          <button type="button" className={css.atalho} onClick={() => { moverSelecao(1); focarCampo(); }} disabled={qtdItens === 0} aria-label="Próximo item">
            <kbd className={css.tecla}>↓</kbd>
          </button>
          <button type="button" className={css.atalho} onClick={() => { somarUm(1); focarCampo(); }} disabled={qtdItens === 0} aria-label="Mais um do item escolhido">
            <kbd className={css.tecla}>+</kbd>
          </button>
          <button type="button" className={css.atalho} onClick={() => { somarUm(-1); focarCampo(); }} disabled={qtdItens === 0} aria-label="Menos um do item escolhido">
            <kbd className={css.tecla}>−</kbd>
          </button>
          <span className={css.atalhoTexto}>Item</span>
        </span>
      </footer>

      {pagando && (
        <PainelPagamento
          totalCentavos={total}
          descontoCentavos={desconto}
          contas={catalogo?.contasRecebimento.filter((c) => c.codigo !== 'OUTRA') ?? []}
          clientes={caixa.clientes?.clientes ?? null}
          clienteFiadoInicial={clienteFiado}
          aoFechar={() => {
            setPagando(false);
            setClienteFiado(null);
            focarCampoDepois(refCampo);
          }}
          aoConcluir={async (p, c) => {
            await concluirVenda(p, c);
            focarCampoDepois(refCampo);
          }}
        />
      )}

      {escolhendoCliente && caixa.clientes?.clientes && (
        <JanelaClienteFiado
          clientes={caixa.clientes.clientes}
          aoFechar={() => {
            setEscolhendoCliente(false);
            focarCampoDepois(refCampo);
          }}
          aoEscolher={(c) => {
            setEscolhendoCliente(false);
            setClienteFiado(c);
            setPagando(true);
          }}
        />
      )}

      <Modal
        aberto={confirmarCancelar}
        titulo="Cancelar esta venda?"
        aoFechar={() => {
          setConfirmarCancelar(false);
          focarCampoDepois(refCampo);
        }}
        rodape={
          <>
            <Botao variante="secundario" onClick={() => { setConfirmarCancelar(false); focarCampoDepois(refCampo); }}>
              Voltar (Esc)
            </Botao>
            {/* Foco aqui ao abrir: Enter cancela a venda. */}
            <Botao variante="perigo" data-autofoco onClick={() => { cancelarVenda(); focarCampoDepois(refCampo); }}>
              Cancelar venda (Enter)
            </Botao>
          </>
        }
      >
        <p>
          {qtdItens} {qtdItens === 1 ? 'item' : 'itens'}, {formatarDinheiro(total)}. Nada é gravado.
        </p>
      </Modal>

      {editandoQtd && linhaEscolhida && (
        <JanelaQuantidade
          item={linhaEscolhida}
          aoFechar={() => {
            setEditandoQtd(false);
            focarCampoDepois(refCampo);
          }}
          aoConfirmar={(q) => {
            trocarQuantidade(linhaEscolhida.chave, q);
            setEditandoQtd(false);
            focarCampoDepois(refCampo);
          }}
        />
      )}

      {dandoDesconto && (
        <JanelaDesconto
          subtotalCentavos={subtotal}
          descontoAtualCentavos={desconto}
          aoFechar={() => {
            setDandoDesconto(false);
            focarCampoDepois(refCampo);
          }}
          aoConfirmar={(d) => {
            setDesconto(d);
            setDandoDesconto(false);
            setMensagem(d > 0 ? { tipo: 'ok', texto: `Desconto de ${formatarDinheiro(d)} aplicado` } : { tipo: 'alerta', texto: 'Desconto retirado' });
            focarCampoDepois(refCampo);
          }}
        />
      )}

      {janelaCaixa === 'menu' && (
        <JanelaMenuCaixa
          sessao={sessaoCaixa.sessao}
          carregando={sessaoCaixa.carregando}
          erro={sessaoCaixa.erro}
          podeMovimentar={podeMovimentarCaixa}
          podeFechar={podeFecharCaixa}
          recarregar={sessaoCaixa.recarregar}
          aoEscolher={escolherNoMenuCaixa}
          aoFechar={fecharJanelaCaixa}
        />
      )}
      {janelaCaixa === 'abrir' && (
        <JanelaAbrirCaixa
          abrir={sessaoCaixa.abrir}
          aoFechar={fecharJanelaCaixa}
          aoAbrir={(sessao) => {
            fecharJanelaCaixa();
            setMensagem({ tipo: 'ok', texto: `Caixa aberto com fundo de troco de ${formatarDinheiro(sessao.fundoCentavos)}` });
          }}
        />
      )}
      {(janelaCaixa === 'SANGRIA' || janelaCaixa === 'SUPRIMENTO') && sessaoCaixa.sessao && (
        <JanelaMovimento
          tipo={janelaCaixa}
          sessao={sessaoCaixa.sessao}
          movimentar={sessaoCaixa.movimentar}
          aoFechar={fecharJanelaCaixa}
          aoRegistrar={(sessao) => {
            const m = sessao.movimentos.at(-1);
            fecharJanelaCaixa();
            if (m) setMensagem({ tipo: 'ok', texto: m.tipo === 'SANGRIA' ? `Sangria de ${formatarDinheiro(m.valorCentavos)} registrada` : `Suprimento de ${formatarDinheiro(m.valorCentavos)} registrado` });
          }}
        />
      )}
      {janelaCaixa === 'fechar' && (
        <JanelaFecharCaixa
          sessao={sessaoCaixa.sessao}
          pendentes={caixa.pendentes.length}
          fechar={sessaoCaixa.fechar}
          recarregar={sessaoCaixa.recarregar}
          aoFechar={fecharJanelaCaixa}
          aoFecharCaixa={() => {
            fecharJanelaCaixa();
            setMensagem({ tipo: 'ok', texto: 'Caixa fechado' });
          }}
        />
      )}

      {consultando && (
        <JanelaConsultaPreco
          indice={indice}
          aoFechar={() => {
            setConsultando(false);
            focarCampoDepois(refCampo);
          }}
        />
      )}

      {danfe ? (
        <div className={css.impressao} aria-hidden="true">
          <FolhaDanfe d={danfe} />
        </div>
      ) : (
        comprovante && <ImpressaoComprovante c={comprovante} vias={viasDaVenda(configImpressora(), comprovante.fiado)} />
      )}

      {notaAberta && (
        <JanelaNotaFiscal
          venda={ultimaVenda}
          aoSincronizar={() => caixa.sincronizar()}
          aoFechar={() => {
            setNotaAberta(false);
            focarCampoDepois(refCampo);
          }}
          aoAutorizar={(n, imprimir) => {
            const d = montarDanfe(n);
            if (imprimir) imprimirDanfe(d);
            else setDanfe(d);
          }}
        />
      )}

      {verSituacao && (
        <JanelaSituacao
          caixa={caixa}
          textoBalanca={indBalanca?.texto ?? 'Sem balança (peso digitado)'}
          aoAbrirBalanca={() => {
            setVerSituacao(false);
            setVerBalanca(true);
          }}
          textoImpressora={modoImpressoraEfetivo() === 'DIRETA' ? 'Elgin i9 direto na porta' : 'Pelo Windows (driver da impressora)'}
          aoAbrirImpressora={() => {
            setVerSituacao(false);
            setVerImpressora(true);
          }}
          aoFechar={() => { setVerSituacao(false); focarCampoDepois(refCampo); }}
        />
      )}

      {verBalanca && (
        <JanelaBalanca podeConfigurar={usuario?.perfil === 'ADMIN'} aoFechar={() => { setVerBalanca(false); focarCampoDepois(refCampo); }} />
      )}

      {verImpressora && (
        <JanelaImpressora
          podeConfigurar={usuario?.perfil === 'ADMIN'}
          aoFechar={() => { setVerImpressora(false); focarCampoDepois(refCampo); }}
          aoTestarPeloWindows={() => {
            setVerImpressora(false);
            const exemplo = comprovanteDeExemplo(usuario?.nome ?? 'Operador');
            setComprovante(exemplo);
            imprimirComprovante(exemplo);
          }}
        />
      )}
    </div>
  );
}

// ---------- Teclas rápidas: abas por categoria + grade de botões grandes ----------

interface PropsTeclas {
  grupos: ReturnType<typeof montarTeclasRapidas>;
  aba: string | null;
  produtos: ProdutoCaixa[];
  aoEscolherAba: (categoria: string) => void;
  aoTocar: (p: ProdutoCaixa) => void;
  /** Produto esperando peso (destacado). */
  emPeso: string | null;
  semCatalogo: boolean;
  podeEditar: boolean;
}

function TeclasRapidas({ grupos, aba, produtos, aoEscolherAba, aoTocar, emPeso, semCatalogo, podeEditar }: PropsTeclas) {
  if (semCatalogo) return <div className={css.teclasVazio}>As teclas rápidas aparecem quando o catálogo for baixado.</div>;
  if (grupos.length === 0) {
    return (
      <div className={css.teclasVazio}>
        <p>Nenhum produto nas teclas rápidas.</p>
        <p className="texto-suave">
          {podeEditar
            ? 'No cadastro do produto, marque "Mostrar como botão no caixa" e adicione uma foto.'
            : 'Peça ao administrador para marcar os produtos que aparecem nos botões do caixa.'}
        </p>
      </div>
    );
  }
  return (
    <section className={css.teclas} aria-label="Teclas rápidas">
      {grupos.length > 1 && (
        <div className={css.abas} role="tablist" aria-label="Grupos de produtos">
          {grupos.map((g) => (
            <button
              key={g.categoria}
              type="button"
              role="tab"
              aria-selected={g.categoria === aba}
              className={`${css.aba} ${g.categoria === aba ? css.abaAtiva : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => aoEscolherAba(g.categoria)}
            >
              {g.categoria}
              <span className={css.abaContagem}>{g.produtos.length}</span>
            </button>
          ))}
        </div>
      )}
      <div className={css.grade} role={grupos.length > 1 ? 'tabpanel' : undefined} aria-label={aba ?? undefined}>
        {produtos.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`${css.teclaProduto} ${emPeso === p.id ? css.teclaEmPeso : ''} ${p.esgotado ? css.teclaEsgotada : ''}`}
            // Não tira o foco do campo de código (o leitor continua funcionando).
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => aoTocar(p)}
            aria-label={`${p.nome}, ${p.esgotado ? 'esgotado' : precoPorUnidade(p)}, código ${p.codigoCurto}`}
          >
            <span className={css.teclaMoldura}>
              <FotoProduto nome={p.nome} fotoUrl={p.fotoUrl} tamanho="g" className={css.teclaFoto} />
              <span className={css.teclaCodigo} aria-hidden="true">
                {p.codigoCurto}
              </span>
              {p.esgotado && (
                <span className={css.teclaSelo} aria-hidden="true">
                  Esgotado
                </span>
              )}
            </span>
            <span className={css.teclaTexto} aria-hidden="true">
              <span className={css.teclaNome}>{p.nome}</span>
              <span className={`${css.teclaPreco} numero`}>{precoPorUnidade(p)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function focarCampoDepois(ref: RefObject<HTMLInputElement | null>) {
  setTimeout(() => ref.current?.focus(), 50);
}

const TEXTO_CONFLITO: Record<string, string> = {
  PRECO_DIVERGENTE: 'preço diferente do cadastro',
  ESTOQUE_NEGATIVO: 'estoque ficou negativo',
  LACUNA_SEQUENCIA: 'falha na numeração do caixa',
  RELOGIO_DIVERGENTE: 'relógio do computador adiantado',
  DATA_RETROATIVA: 'venda com data antiga (mais de 7 dias)',
  AUTORIA_DIFERENTE: 'venda em nome de outro usuário',
};
function textoConflito(tipo: string): string {
  return TEXTO_CONFLITO[tipo] ?? tipo.toLowerCase().replace(/_/g, ' ');
}

// ---------- Janela "situação do caixa": conexão, catálogo, armazenamento e fila ----------

function JanelaSituacao({
  caixa,
  textoBalanca,
  aoAbrirBalanca,
  textoImpressora,
  aoAbrirImpressora,
  aoFechar,
}: {
  caixa: ReturnType<typeof useCaixa>;
  textoBalanca: string;
  aoAbrirBalanca: () => void;
  textoImpressora: string;
  aoAbrirImpressora: () => void;
  aoFechar: () => void;
}) {
  const [resolvendo, setResolvendo] = useState<VendaFila | null>(null);
  const [justificativa, setJustificativa] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const catalogo = caixa.catalogo?.catalogo ?? null;

  async function resolver() {
    if (!resolvendo) return;
    try {
      await caixa.darPorResolvida(resolvendo, justificativa);
      setResolvendo(null);
      setJustificativa('');
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível');
    }
  }

  const internet =
    caixa.conexao === 'ONLINE'
      ? { ok: true, texto: 'Conectado ao servidor' }
      : caixa.conexao === 'OFFLINE'
        ? { ok: false, texto: 'Sem internet. As vendas ficam guardadas neste computador e vão sozinhas quando a internet voltar.' }
        : { ok: true, texto: 'Conferindo…' };
  const textoCatalogo = catalogo
    ? caixa.catalogo?.origem === 'SERVIDOR' && caixa.catalogoConferidoEm
      ? { ok: true, texto: `Atualizado às ${formatarHora(caixa.catalogoConferidoEm)}` }
      : { ok: false, texto: `Cópia guardada de ${formatarDataHora(catalogo.geradoEm)}` }
    : { ok: false, texto: 'Não baixado. Conecte à internet uma vez.' };
  const armazenamento =
    caixa.persistencia === 'GARANTIDA'
      ? { ok: true, texto: 'Garantido pelo navegador' }
      : caixa.persistencia === 'NEGADA'
        ? { ok: false, texto: 'Não garantido pelo navegador: vendas não enviadas podem se perder se o disco encher. Mantenha a internet ligada.' }
        : caixa.persistencia === 'INDISPONIVEL'
          ? { ok: false, texto: 'O navegador não informa. Mantenha a internet ligada.' }
          : { ok: true, texto: 'Conferindo…' };

  return (
    <Modal
      aberto
      titulo="Situação do caixa"
      aoFechar={aoFechar}
      rodape={
        <>
          <Botao variante="secundario" onClick={() => void caixa.exportarPendencias()}>
            Baixar cópia (JSON)
          </Botao>
          <Botao onClick={() => void caixa.sincronizar(true)} carregando={caixa.sincronizando}>
            Enviar agora
          </Botao>
        </>
      }
    >
      <div className={css.fila}>
        <dl className={css.detalhes}>
          {[
            ['Internet', internet],
            ['Catálogo', textoCatalogo],
            ['Armazenamento', armazenamento],
          ].map(([rotulo, v]) => {
            const d = v as { ok: boolean; texto: string };
            return (
              <div key={rotulo as string}>
                <dt>{rotulo as string}</dt>
                <dd className={d.ok ? '' : css.detalheAlerta}>{d.texto}</dd>
              </div>
            );
          })}
          <div>
            <dt>Balança</dt>
            <dd className={css.detalheBalanca}>
              <span>{textoBalanca}</span>
              <button type="button" className={css.linkDiscreto} onClick={aoAbrirBalanca}>
                Testar e configurar
              </button>
            </dd>
          </div>
          <div>
            <dt>Impressora</dt>
            <dd className={css.detalheBalanca}>
              <span>{textoImpressora}</span>
              <button type="button" className={css.linkDiscreto} onClick={aoAbrirImpressora}>
                Testar e configurar
              </button>
            </dd>
          </div>
        </dl>

        {caixa.conflitos.length > 0 && (
          <div className={css.conflitos}>
            <h3>Avisos do servidor</h3>
            <ul>
              {caixa.conflitos.map((c, n) => (
                <li key={n}>
                  Venda nº {c.sequencia}: {c.conflitos.map((x) => textoConflito(x.tipo)).join(', ')}
                </li>
              ))}
            </ul>
            <button type="button" className={css.linkDiscreto} onClick={caixa.limparConflitos}>
              Limpar avisos
            </button>
          </div>
        )}

        {caixa.ultimoErroEnvio && caixa.pendentes.length > 0 && <p className="texto-suave">Última tentativa: {caixa.ultimoErroEnvio}</p>}
        <h3>Aguardando envio ({caixa.pendentes.length})</h3>
        {caixa.pendentes.length === 0 ? (
          <p className="texto-suave">Nada esperando. Tudo foi enviado ao servidor.</p>
        ) : (
          <ul className={css.filaLista}>
            {caixa.pendentes.map((v) => (
              <li key={v.id}>
                <span>
                  nº {v.sequencia} · {formatarHora(v.criadaEm)} · {v.resumo.descricao}
                </span>
                <strong className="numero">{formatarDinheiro(v.payload.totalCentavos)}</strong>
              </li>
            ))}
          </ul>
        )}

        <h3>Com problema ({caixa.rejeitadas.length})</h3>
        {caixa.rejeitadas.length === 0 ? (
          <p className="texto-suave">Nenhuma.</p>
        ) : (
          <ul className={css.filaLista}>
            {caixa.rejeitadas.map((v) => (
              <li key={v.id} className={css.filaProblema}>
                <span>
                  nº {v.sequencia} · {formatarDataHora(v.criadaEm)} · {v.resumo.descricao} · <strong className="numero">{formatarDinheiro(v.payload.totalCentavos)}</strong>
                  <br />
                  <span className="texto-divida">Recusada: {v.motivo}</span>
                </span>
                <Botao variante="discreto" onClick={() => setResolvendo(v)}>
                  Dar por resolvida
                </Botao>
              </li>
            ))}
          </ul>
        )}
        {resolvendo && (
          <div className={css.resolver}>
            <label className="campo__rotulo" htmlFor="justificativa">
              O que foi feito com a venda nº {resolvendo.sequencia}? (fica registrado neste caixa)
            </label>
            <input
              id="justificativa"
              className="campo__entrada"
              value={justificativa}
              onChange={(e) => setJustificativa(e.target.value)}
              autoFocus
            />
            {erro && <p className="campo__mensagem-erro">{erro}</p>}
            <div className="botoes">
              <Botao variante="secundario" onClick={() => setResolvendo(null)}>Voltar</Botao>
              <Botao onClick={() => void resolver()}>Dar por resolvida</Botao>
            </div>
          </div>
        )}
        <p className="texto-suave">
          Vendas não enviadas ficam guardadas neste navegador. Não limpe os dados do navegador nem use aba anônima no caixa.
        </p>
      </div>
    </Modal>
  );
}

// ---------- relógio da barra (hora e data, como no PDV) ----------

function Relogio() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className={`${css.relogio} ${css.soPc}`} aria-label={`Agora: ${formatarDataHora(agora)}`}>
      <span className={`${css.relogioHora} numero`}>{formatarHora(agora)}</span>
      <span className={`${css.relogioData} numero`}>{formatarDataHora(agora).slice(0, 5)}</span>
    </span>
  );
}

// ---------- visor com o peso ao vivo da balança ----------

type SituacaoResumo = ReturnType<typeof useResumoBalanca>['situacao'];

function VisorBalanca({ produto, situacao }: { produto: ProdutoCaixa; situacao: SituacaoResumo }) {
  const ao = pesoAoVivo(situacao);
  const estavel = situacao?.tipo === 'ESTAVEL' && ao !== null && ao > 0;
  const valor = ao !== null ? totalItem({ unidade: produto.unidade, quantidadeMilesimos: ao, precoUnitarioCentavos: produto.precoCentavos }) : null;
  return (
    <span className={css.visorComFoto}>
      <FotoProduto nome={produto.nome} fotoUrl={produto.fotoUrl} tamanho="m" prioridade className={css.visorFoto} />
      <span>
        <span className={css.visorTopo}>
          <span className={css.visorRotulo}>Na balança</span>
          <span className={`${css.chipBalanca} ${estavel ? css.chipEstavel : ''}`} role="status">
            {estavel ? (
              <>
                Estável <kbd className={css.tecla}>Enter</kbd>
              </>
            ) : (
              textoSituacao(situacao)
            )}
          </span>
        </span>
        <span className={css.visorNome}>{produto.nome}</span>
        <span className={css.visorLinha}>
          <strong className={`${css.visorPeso} ${estavel ? '' : css.visorPesoMexendo} numero`} data-testid="peso-balanca">
            {ao !== null ? formatarQuantidade(ao, 'KG') : '0,000 kg'}
          </strong>
          <span className={`${css.visorConta} numero`}>{valor !== null ? formatarDinheiro(valor) : precoPorUnidade(produto)}</span>
        </span>
      </span>
    </span>
  );
}

/** Texto embaixo do campo enquanto espera o peso. */
function dicaDoPeso(peso: PesoPendente, texto: string, situacao: SituacaoResumo): string {
  if (peso.manual) return 'Digite o peso e aperte Enter (ex.: 1,350 ou 350g)';
  if (texto.trim()) return 'Enter usa o peso digitado';
  if (situacao?.tipo === 'ESTAVEL') return 'Peso estável: aperte Enter para incluir';
  return textoSituacao(situacao);
}

/** "3 un · 2,120 kg" (o que vai na sacola). */
function textoVolumes(unidades: number, pesoMilesimos: number): string {
  const partes: string[] = [];
  if (unidades > 0) partes.push(`${unidades} un`);
  if (pesoMilesimos > 0) partes.push(formatarQuantidade(pesoMilesimos, 'KG'));
  return partes.join(' · ') || '—';
}

function textoErro(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function primeiraMaiuscula(t: string): string {
  return t.charAt(0).toUpperCase() + t.slice(1);
}
