
/**
 * Cache interno, exclusivo do Diagnóstico Técnico.
 * Não armazena autorização.
 */

"use strict";

const { serialize } = require("node:v8");

const MIB = 1024 * 1024;
const MINUTO = 60000;
const HORA = 60 * MINUTO;

// Orçamento estimado de memória.
// Não é uma medição exata do heap do Node.
class CacheLRU {

    constructor({ maxBytes, maxItens, agora = Date.now }) {
        this.maxBytes = maxBytes;
        this.maxItens = maxItens;
        this.agora = agora;

        this.itens = new Map();
        this.pendentes = new Map();

        this.bytes = 0;
    }

    remover(chave) {
        const item = this.itens.get(chave);

        if (!item) return;

        this.bytes -= item.bytes;
        this.itens.delete(chave);
    }

    limpar() {
        this.itens.clear();
        this.bytes = 0;
    }

    obter(chave, carregar, ttl, metricas = {}) {

        const contar = nome => {
            metricas[nome] = (metricas[nome] || 0) + 1;
        };

        const item = this.itens.get(chave);

        // Reutiliza arquivos ainda válidos.
        if (item && item.expira > this.agora()) {

            // Atualiza a posição no LRU.
            this.itens.delete(chave);
            this.itens.set(chave, item);

            contar("hits");

            return Promise.resolve(item.valor);
        }

        if (item) {
            this.remover(chave);
        }

        // Single-flight: reaproveita downloads em andamento.
        if (this.pendentes.has(chave)) {
            contar("compartilhados");
            return this.pendentes.get(chave);
        }

        contar("misses");

        const promessa = Promise.resolve()
            .then(carregar)
            .then(valor => {

                const validade = ttl(valor);

                // Estimativa conservadora do custo de armazenamento.
                const bytes =
                    serialize(valor).byteLength * 4 +
                    Buffer.byteLength(chave) * 2 +
                    512;

                if (validade > 0 && bytes <= this.maxBytes) {

                    this.remover(chave);

                    // Remove os itens menos utilizados.
                    while (
                        this.itens.size >= this.maxItens ||
                        this.bytes + bytes > this.maxBytes
                    ) {
                        this.remover(
                            this.itens.keys().next().value
                        );
                    }

                    this.itens.set(chave, {
                        valor,
                        bytes,
                        expira: this.agora() + validade
                    });

                    this.bytes += bytes;
                }

                return valor;
            })
            .finally(() => {
                this.pendentes.delete(chave);
            });

        // Falhas não são armazenadas como resultados válidos.
        this.pendentes.set(chave, promessa);

        return promessa;
    }

    resumo() {
        return {
            itens: this.itens.size,
            bytesEstimados: this.bytes,
            emAndamento: this.pendentes.size
        };
    }
}


// Cache exclusivo dos objetos Silver.
const cacheSilver = new CacheLRU({
    maxBytes: 128 * MIB,
    maxItens: 12000
});


// Cache exclusivo das séries Gold.
const cacheGold = new CacheLRU({
    maxBytes: 32 * MIB,
    maxItens: 64
});


// Isola objetos de diferentes buckets.
function chaveCache(bucket, chave) {
    return JSON.stringify([bucket, chave]);
}


// Define a validade dos objetos armazenados.
function ttlObjeto(bucket, recente, valor) {

    // Arquivos inexistentes podem aparecer posteriormente.
    if (valor === null) {
        return 15000;
    }

    // Aplicável somente ao bucket isolado da demonstração,
    // quando seus dados simulados forem estáticos.
    if (
        bucket === process.env.DIAGNOSTICO_CACHE_BUCKET_DEMO
    ) {
        return 2 * HORA;
    }

    // Dados recentes expiram mais rapidamente.
    return recente ? 30000 : HORA;
}


const dataLocal = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
});


function hojeLocal() {

    const p = Object.fromEntries(
        dataLocal.formatToParts(new Date())
            .map(({ type, value }) => [type, value])
    );

    return `${p.year}-${p.month}-${p.day}`;
}


// Reutiliza arquivos Gold entre consultas do diagnóstico.
// O s3Service compartilhado permanece inalterado.
function lerSerieDiaria(parametros, metricas) {

    const {
        idEmpresa,
        idAeroporto,
        token,
        data
    } = parametros;

    const bucket =
        process.env.AWS_S3_BUCKET ||
        process.env.MONTECH_BUCKET;

    if (!bucket) {
        throw new Error("AWS_S3_BUCKET não configurado.");
    }

    const chave = chaveCache(
        bucket,
        JSON.stringify([
            idEmpresa,
            idAeroporto,
            token,
            data
        ])
    );

    return cacheGold.obter(
        chave,

        () => require("./s3Service")
            .lerSerieDiaria(parametros),

        valor => ttlObjeto(
            bucket,
            data >= hojeLocal(),
            valor
        ),

        metricas
    );
}


// Controla a quantidade global de downloads simultâneos.
function criarLimitador(limite) {

    let ativos = 0;

    const fila = [];

    return async executar => {

        if (ativos < limite) {
            ativos++;
        } else {
            await new Promise(resolve => fila.push(resolve));
        }

        try {
            return await executar();

        } finally {

            const proximo = fila.shift();

            if (proximo) {

                // Transfere a vaga sem aumentar a concorrência.
                proximo();

            } else {
                ativos--;
            }
        }
    };
}


const configurada = Number(
    process.env.DIAGNOSTICO_SILVER_CONCORRENCIA || 8
);


const concorrenciaSilver =
    Number.isInteger(configurada) &&
    configurada >= 1 &&
    configurada <= 32
        ? configurada
        : 8;


// Limite compartilhado entre as requisições do backend.
const limitarSilver = criarLimitador(concorrenciaSilver);


// Workers contínuos: não esperam o lote inteiro terminar.
async function executarComWorkers(itens, tamanho, executar) {

    let proximo = 0;
    let falhou = false;
    let erro;

    async function worker() {

        while (!falhou && proximo < itens.length) {

            const item = itens[proximo++];

            try {
                await executar(item);

            } catch (e) {

                if (!falhou) {
                    erro = e;
                }

                falhou = true;
            }
        }
    }

    await Promise.all(
        Array.from(
            { length: Math.min(tamanho, itens.length) },
            worker
        )
    );

    if (falhou) {
        throw erro;
    }
}


module.exports = {
    CacheLRU,
    cacheSilver,
    cacheGold,
    chaveCache,
    ttlObjeto,
    lerSerieDiaria,
    criarLimitador,
    concorrenciaSilver,
    limitarSilver,
    executarComWorkers
};
