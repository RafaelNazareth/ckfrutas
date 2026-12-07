// Igual ao navegador: o Buffer GLOBAL é o do pacote npm `buffer` (o mesmo que o Fastify de bolso e os shims usam).
import { Buffer } from 'buffer';

(globalThis as { Buffer: unknown }).Buffer = Buffer;
