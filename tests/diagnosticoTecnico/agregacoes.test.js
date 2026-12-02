// Testa percentis, janelas temporais e normalização Gold com dados de resultado conhecido.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    RECURSOS,
    PASSO_MS,
    calcularPercentil,
    calcularEstatisticas,
    agregarSerie,
    agregarRecursos,
    normalizarSeries
} = require("../../src/services/diagnosticoTecnicoService");

const MINUTO = 60000;
const INICIO = Date.parse("2026-11-29T19:00:00-03:00");

const vazio = {
    p10: null,
    mediana: null,
    p90: null,
    maximo: null,
    quantidade: 0
};

function aproximadamente(recebido, esperado) {
    assert.ok(
        Number.isFinite(recebido) &&
        Math.abs(recebido - esperado) <= 1e-8,
        `Esperado: ${esperado}; recebido: ${recebido}`
    );
}

function ponto(segundos, valor) {
    return {
        timestamp: INICIO + segundos * 1000,
        valor
    };
}

function serieGold(valores) {
    return {
        inicio: INICIO,
        passoMs: PASSO_MS,
        series: Object.fromEntries(
            RECURSOS.map(recurso => [
                recurso,
                recurso === "ram"
                    ? [...valores]
                    : valores.map(() => null)
            ])
        )
    };
}

test("Calcula percentis por interpolacao linear", () => {
    const valores = [50, 10, 40, 20, 30];

    aproximadamente(calcularPercentil(valores, 0.10), 14);
    aproximadamente(calcularPercentil(valores, 0.50), 30);
    aproximadamente(calcularPercentil(valores, 0.90), 46);

    assert.equal(calcularPercentil(valores, 0), 10);
    assert.equal(calcularPercentil(valores, 1), 50);

    // O cálculo não deve modificar a lista original.
    assert.deepEqual(valores, [50, 10, 40, 20, 30]);
});

test("Retorna null para percentis invalidos", () => {
    assert.equal(calcularPercentil([], 0.50), null);
    assert.equal(calcularPercentil([10], -0.1), null);
    assert.equal(calcularPercentil([10], 1.1), null);
    assert.equal(calcularPercentil([10], NaN), null);
});

test("Calcula as estatisticas de uma janela completa", () => {
    const valores = [92.80, 92.75, 92.85, 92.85, 93.15, 92.75];

    const resultado = calcularEstatisticas(valores);

    aproximadamente(resultado.p10, 92.75);
    aproximadamente(resultado.mediana, 92.825);
    aproximadamente(resultado.p90, 93);
    aproximadamente(resultado.maximo, 93.15);

    assert.equal(resultado.quantidade, 6);
});

test("Calcula estatisticas para uma unica leitura", () => {
    assert.deepEqual(calcularEstatisticas([95.65]), {
        p10: 95.65,
        mediana: 95.65,
        p90: 95.65,
        maximo: 95.65,
        quantidade: 1
    });
});

test("Preserva valores nulos em janelas vazias", () => {
    assert.deepEqual(
        calcularEstatisticas([null, undefined, NaN, Infinity]),
        vazio
    );
});

test("Diferencia uma leitura zero de ausencia de dados", () => {
    assert.deepEqual(calcularEstatisticas([null, 0, NaN]), {
        p10: 0,
        mediana: 0,
        p90: 0,
        maximo: 0,
        quantidade: 1
    });
});

test("Gera 60 janelas em uma hora alinhada", () => {
    const resultado = agregarSerie(
        [],
        MINUTO,
        INICIO,
        INICIO + 60 * MINUTO
    );

    assert.equal(resultado.length, 60);

    for (let i = 0; i < resultado.length; i++) {
        assert.deepEqual(resultado[i], {
            timestamp: INICIO + i * MINUTO,
            ...vazio
        });
    }
});

test("Gera 61 janelas em uma hora desalinhada", () => {
    const resultado = agregarSerie(
        [],
        MINUTO,
        INICIO + PASSO_MS,
        INICIO + 60 * MINUTO + PASSO_MS
    );

    assert.equal(resultado.length, 61);
    assert.equal(resultado[0].timestamp, INICIO);

    assert.equal(
        resultado[60].timestamp,
        INICIO + 60 * MINUTO
    );
});

test("Respeita os limites de janelas parciais", () => {
    const pontos = [
        ponto(0, 999),
        ponto(10, 20),
        ponto(20, 30),
        ponto(50, 40),
        ponto(60, 50),
        ponto(70, 60),
        ponto(80, 999)
    ];

    const resultado = agregarSerie(
        pontos,
        MINUTO,
        INICIO + 10000,
        INICIO + 80000
    );

    assert.equal(resultado.length, 2);

    assert.deepEqual(resultado[0], {
        timestamp: INICIO,
        p10: 22,
        mediana: 30,
        p90: 38,
        maximo: 40,
        quantidade: 3
    });

    assert.deepEqual(resultado[1], {
        timestamp: INICIO + MINUTO,
        p10: 51,
        mediana: 55,
        p90: 59,
        maximo: 60,
        quantidade: 2
    });
});

test("Normaliza Gold sem transformar null em zero", () => {
    const resultado = normalizarSeries(
        [serieGold([null, 0, 80])],
        INICIO,
        INICIO + MINUTO
    );

    assert.deepEqual(resultado.ram, [
        {
            timestamp: INICIO + PASSO_MS,
            valor: 0,
            qualidade: "desconhecida"
        },
        {
            timestamp: INICIO + 2 * PASSO_MS,
            valor: 80,
            qualidade: "desconhecida"
        }
    ]);

    assert.deepEqual(resultado.cpu, []);
});

test("Remove duplicatas identicas da Gold", () => {
    const resultado = normalizarSeries(
        [serieGold([80]), serieGold([80])],
        INICIO,
        INICIO + MINUTO
    );

    assert.equal(resultado.ram.length, 1);
});

test("Rejeita leituras conflitantes no mesmo timestamp", () => {
    assert.throws(
        () => normalizarSeries(
            [serieGold([80]), serieGold([90])],
            INICIO,
            INICIO + MINUTO
        ),
        /Leituras conflitantes/
    );
});

test("Agrega os seis recursos na mesma escala temporal", () => {
    const recursos = Object.fromEntries(
        RECURSOS.map(recurso => [
            recurso,
            recurso === "ram" ? [ponto(0, 80)] : []
        ])
    );

    const resultado = agregarRecursos({
        inicio: INICIO,
        fim: INICIO + 2 * MINUTO,
        recursos
    }, "1h");

    assert.equal(Object.keys(resultado).length, 6);

    for (const recurso of RECURSOS) {
        assert.equal(resultado[recurso].length, 2);

        assert.deepEqual(
            resultado[recurso].map(j => j.timestamp),
            [INICIO, INICIO + MINUTO]
        );
    }

    assert.equal(resultado.ram[0].maximo, 80);
    assert.equal(resultado.cpu[0].maximo, null);
});

test("Rejeita resolucao temporal invalida", () => {
    assert.throws(
        () => agregarSerie(
            [],
            12345,
            INICIO,
            INICIO + MINUTO
        ),
        /Resolucao invalida/
    );
});

test("Rejeita intervalo temporal invalido", () => {
    assert.throws(
        () => agregarSerie(
            [],
            MINUTO,
            INICIO,
            INICIO
        ),
        /Intervalo invalido/
    );
});
