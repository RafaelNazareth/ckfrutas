# Spike 01 — Caixa offline + leitor + sincronização

> ⚠ Protótipo **descartável**. Não é base do sistema. Sem login, sem clientes, sem segurança.

## O que ele testa
| Risco | Como |
|---|---|
| Leitor USB em página web (R-10) | Campo com foco permanente. Painel "Diagnóstico do leitor" mostra o código, o intervalo entre teclas e se o leitor envia Enter. Opção para leitores sem Enter |
| Caixa sem internet (RF-054) | Vendas gravadas no IndexedDB. Service worker abre o app com o servidor desligado |
| Perda/duplicidade (R-04) | Fila com UUID + idempotência no servidor; modo "perder próxima resposta" |
| Conflito offline × online (R-01) | Botão "Pedido online" simula o site vendendo enquanto o caixa está offline. O servidor registra `ESTOQUE_NEGATIVO` |
| Etiqueta de balança (R-05) | Leitura de EAN-13 com prefixo 2 e peso ou preço embutido, layout configurável |
| Armazenamento persistente | Selo mostra se o navegador concedeu `storage.persist()` e o uso de espaço |

## Como rodar (Node 24, sem instalar nada)
```bash
cd prototipos/spike-01-caixa-offline
npm test        # 19 testes automatizados (lógica + ponta a ponta via HTTP)
npm start       # http://localhost:5173
```
Use **Chrome ou Edge**. Para recomeçar do zero: DevTools → Application → Storage → *Clear site data*. Reiniciar o servidor também zera o estoque dele, que fica só em memória.

## Roteiro de teste manual (≈15 min)
1. **Leitor.** Com o leitor conectado, leia um produto qualquer. No painel, confira o intervalo médio (leitor costuma ficar abaixo de 30 ms; digitação, acima de 80 ms) e se terminou com Enter. **Anote o resultado para o R-10.**
2. **Códigos de exemplo.** Os códigos aparecem em "Exemplos". Digite-os ou gere códigos de barras a partir deles e leia com o leitor:
   - código do suco ou do abacaxi: item por unidade; ler duas vezes soma a quantidade;
   - etiqueta da banana (`2000010135…`): 1,350 kg sem perguntar o peso;
   - digite "maçã": busca por nome e pede o peso.
3. **Offline.** Clique "Servidor offline" e faça 2–3 vendas. O selo fica 🟠 e as pendências aumentam. O saldo exibido já desconta as vendas.
4. **Volta da rede.** Clique "Rede normal". Em segundos, as pendências zeram e o estado do servidor mostra as vendas.
5. **Resposta perdida.** Clique "Perder próxima resposta", faça uma venda e aguarde. O servidor aplica, o caixa reenvia e o número de vendas no servidor **não duplica**.
6. **Conflito.** Clique "Servidor offline" e venda 6 abacaxis. Em "Pedido online", escolha Abacaxi com quantidade 7 e envie: o site aceita, porque o servidor ainda vê 10. Clique "Rede normal": aparece ⚠ `ESTOQUE_NEGATIVO` e o saldo fica −3, em vermelho.
7. **Sem servidor nenhum.** Pare o `npm start` (Ctrl+C) e recarregue a página. O app deve abrir pelo cache, vender e guardar. Suba o servidor de novo e veja sincronizar.
   *Atenção:* o servidor reiniciado começa do zero, então as vendas antigas chegam como novas. Isso é esperado no spike.
8. **Fechar no meio.** Venda offline, feche a aba, reabra: as pendências continuam lá.
9. **Exportar.** "Exportar pendências" baixa o JSON de emergência.

## Resultados a registrar
Anotar em `docs/analise/08_RISCOS_E_DECISOES.md` (R-04, R-10) e em D-03 (PWA × desktop):
- [ ] Modelo do leitor, intervalo médio, envia Enter?
- [ ] O navegador concedeu armazenamento persistente?
- [ ] O app abriu sem servidor (passo 7)?
- [ ] Algum comportamento estranho do leitor (caracteres trocados por layout de teclado, prefixos ou sufixos)?

## Limitações conhecidas
- Arredondamento de preço × peso provisório (RN-VEN-05 pendente).
- Fiado sem cadastro de cliente; formas de pagamento ilustrativas.
- O pedido online simulado não passa por pagamento nem reserva (isso é o spike 02).
- Layout de etiqueta assumido: `2 PPPPP VVVVV D`. O real depende da balança (Q-004b).
