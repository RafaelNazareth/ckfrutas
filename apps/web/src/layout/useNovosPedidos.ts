import { useEffect, useRef, useState } from 'react';
import { api } from '../api/cliente.ts';
import { useAvisos } from '../componentes/Aviso.tsx';
import { textoNovosPedidos, tocarSomDePedido } from './avisoPedido.ts';

/**
 * Pedidos do site pagos e ainda não separados (selo no menu da retaguarda e aviso na barra do caixa). Confere a cada 30 s e ao trocar de página.
 * Quando o número sobe, toca um som curto e mostra um aviso (avisoPedido.ts).
 */
export function useNovosPedidos(ativo: boolean, pagina: string): number {
  const [n, setN] = useState(0);
  const anterior = useRef<number | null>(null);
  const avisos = useAvisos();
  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    const conferir = () =>
      api<{ novosASeparar: number }>('GET', '/api/pedidos/resumo')
        .then((r) => {
          if (!vivo) return;
          const texto = textoNovosPedidos(anterior.current, r.novosASeparar);
          anterior.current = r.novosASeparar;
          setN(r.novosASeparar);
          if (texto) {
            tocarSomDePedido();
            avisos.sucesso(texto);
          }
        })
        .catch(() => undefined); // sem internet: mantém o último número
    conferir();
    const t = setInterval(conferir, 30_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [ativo, pagina]);
  return n;
}
