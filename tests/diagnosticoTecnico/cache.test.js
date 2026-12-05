
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    CacheLRU,
    chaveCache,
    ttlObjeto,
    criarLimitador,
    executarComWorkers,
    cacheSilver,
    cacheGold,
    lerSerieDiaria
} = require("../../src/services/cacheDiagnosticoService");

const {
    validarQualidade
} = require("../../src/services/qualidadeService");

const { S3Client } = require("@aws-sdk/client-s3");


const pausa = ms =>
    new Promise(resolve => setTimeout(resolve, ms));


function novo(agora = Date.now, maxItens = 10) {

    return new CacheLRU({
        maxBytes: 100000,
        maxItens,
        agora
    });
}


test("Cache reaproveita valores, expira e recarrega", async () => {

    let tempo = 0;
    let chamadas = 0;

    const cache = novo(() => tempo);

    const carregar = async () => ++chamadas;

    assert.equal(
        await cache.obter("x", carregar, () => 100),
        1
    );

    assert.equal(
        await cache.obter("x", carregar, () => 100),
        1
    );

    tempo = 100;

    assert.equal(
        await cache.obter("x", carregar, () => 100),
        2
    );
});


test("Cache descarta LRU e respeita orçamento", async () => {

    const c = novo(Date.now, 2);

    const get = k =>
        c.obter(k, () => k, () => 10000);

    await get("a");
    await get("b");
    await get("a");
    await get("c");

    assert.deepEqual(
        [...c.itens.keys()],
        ["a", "c"]
    );

    await c.obter(
        "grande",
        () => "x".repeat(100000),
        () => 10000
    );

    assert.equal(c.itens.has("grande"), false);

    assert.ok(c.bytes <= c.maxBytes);
});


test("Single-flight compartilha chamadas e não guarda falhas", async () => {

    const c = novo();

    let chamadas = 0;

    const carregar = async () => {
        chamadas++;
        await pausa(5);
        return 42;
    };

    assert.deepEqual(

        await Promise.all(
            [1, 2, 3].map(() =>
                c.obter("x", carregar, () => 10000)
            )
        ),

        [42, 42, 42]
    );

    assert.equal(chamadas, 1);

    await assert.rejects(

        c.obter(
            "erro",
            () => {
                throw new Error("falha");
            },
            () => 1000
        )
    );

    assert.equal(
        await c.obter("erro", () => 7, () => 1000),
        7
    );
});


test("Cache negativo expira rapidamente; chaves isolam buckets", async () => {

    assert.notEqual(
        chaveCache("a", "obj"),
        chaveCache("b", "obj")
    );

    assert.equal(
        ttlObjeto("x", false, null),
        15000
    );

    let tempo = 0;

    const c = novo(() => tempo);

    assert.equal(
        await c.obter(
            "x",
            () => null,
            v => ttlObjeto("x", false, v)
        ),
        null
    );

    tempo = 14999;

    assert.equal(
        await c.obter("x", () => 1, () => 10000),
        null
    );

    tempo = 15000;

    assert.equal(
        await c.obter("x", () => 1, () => 10000),
        1
    );
});


test("Workers respeitam limite global de concorrência", async () => {

    const limitar = criarLimitador(3);

    let ativos = 0;
    let pico = 0;
    let total = 0;

    const executar = () => limitar(async () => {

        pico = Math.max(pico, ++ativos);

        await pausa(2);

        ativos--;
        total++;
    });

    await Promise.all(

        [1, 2].map(() =>
            executarComWorkers(
                Array(12).fill(0),
                8,
                executar
            )
        )
    );

    assert.equal(total, 24);
    assert.equal(pico, 3);
});


test("Silver reutiliza CPU/RAM e preserva classificação e isolamento", async t => {

    const anterior = process.env.AWS_S3_BUCKET;

    process.env.AWS_S3_BUCKET = "cache-teste-a";

    cacheSilver.limpar();

    t.after(() => {

        cacheSilver.limpar();

        if (anterior === undefined) {
            delete process.env.AWS_S3_BUCKET;
        } else {
            process.env.AWS_S3_BUCKET = anterior;
        }
    });

    const csv =
        "TimeStamp;IdAeroporto;" +
        "UsoCPU_Geral;UsoCPU_Geral_imputed;" +
        "UsoRAM;UsoRAM_imputed\n" +
        "2026-11-29 19:19:00;1;90;0;92;1";

    const mock = t.mock.method(
        S3Client.prototype,
        "send",
        async () => ({
            Body: {
                transformToString: async () => csv
            }
        })
    );

    const consultar = (recurso, valor) =>
        validarQualidade({
            idEmpresa: 1,
            idAeroporto: 1,
            token: "CACHE_TESTE",

            dados: {
                recursos: {
                    [recurso]: [{
                        timestamp: Date.parse(
                            "2026-11-29T19:19:00-03:00"
                        ),
                        valor
                    }]
                }
            }
        });

    assert.equal(
        (await consultar("cpu", 90))
            .recursos.cpu[0].qualidade,
        "confirmada"
    );

    assert.equal(
        (await consultar("ram", 92))
            .recursos.ram[0].qualidade,
        "imputada"
    );

    assert.equal(
        (await consultar("ram", 93))
            .recursos.ram[0].qualidade,
        "desconhecida"
    );

    assert.equal(mock.mock.callCount(), 1);

    process.env.AWS_S3_BUCKET = "cache-teste-b";

    await consultar("cpu", 90);

    assert.equal(mock.mock.callCount(), 2);
});


test("Gold reutiliza objeto diário entre requisições", async t => {

    const anterior = process.env.AWS_S3_BUCKET;

    process.env.AWS_S3_BUCKET = "cache-teste-gold";

    cacheGold.limpar();

    t.after(() => {

        cacheGold.limpar();

        if (anterior === undefined) {
            delete process.env.AWS_S3_BUCKET;
        } else {
            process.env.AWS_S3_BUCKET = anterior;
        }
    });

    const mock = t.mock.method(

        S3Client.prototype,

        "send",

        async () => ({
            Body: {
                transformToString: async () =>
                    JSON.stringify({ teste: true })
            }
        })
    );

    const p = {
        idEmpresa: 1,
        idAeroporto: 1,
        token: "CACHE_TESTE",
        data: "2026-11-29"
    };

    assert.deepEqual(
        await lerSerieDiaria(p),
        { teste: true }
    );

    assert.deepEqual(
        await lerSerieDiaria(p),
        { teste: true }
    );

    assert.equal(mock.mock.callCount(), 1);
});
