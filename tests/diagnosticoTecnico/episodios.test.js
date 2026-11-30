// Testa duração mínima, continuidade, recortes temporais e as quatro KPIs com leituras simuladas.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    identificarEpisodios,
    analisarRecurso
} = require("../../src/services/episodiosService");

const INICIO = Date.parse("2026-11-29T19:00:00-03:00");
const PASSO = 10000;
const LIMITE = 75;

function gerarPontos(
    valores,
    deslocamento = 0,
    qualidade = "confirmada"
) {
    return valores.map((valor, i) => ({
        timestamp: INICIO + deslocamento + i * PASSO,
        valor,
        qualidade
    }));
}

function analisar(pontos, opcoes = {}) {
    return analisarRecurso({
        pontos,
        recurso: "ram",
        limite: LIMITE,
        inicio: INICIO,
        fim: INICIO + 60000,
        ...opcoes
    });
}

function verificarKpisNulos(resultado) {
    assert.deepEqual(resultado.episodios, []);

    for (const valor of Object.values(resultado.kpis)) {
        assert.equal(valor, null);
    }
}

test("Nao confirma episodio de apenas 50 segundos", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 70
    ]);

    const resultado = analisar(pontos);

    assert.equal(resultado.episodios.length, 0);
    assert.equal(resultado.kpis.tempoTotalEmDesvio, 0);
    assert.equal(resultado.kpis.episodiosIdentificados, 0);
    assert.equal(resultado.kpis.maiorUltrapassagem, null);
    assert.equal(resultado.kpis.episodioMaisLongo, null);
});

test("Confirma episodio de exatamente 60 segundos", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 85
    ]);

    const resultado = analisar(pontos);

    assert.equal(resultado.episodios.length, 1);
    assert.equal(resultado.episodios[0].duracao, 60);

    assert.equal(resultado.kpis.tempoTotalEmDesvio, 60);
    assert.equal(resultado.kpis.episodiosIdentificados, 1);
    assert.equal(resultado.kpis.maiorPico, 85);
    assert.equal(resultado.kpis.maiorUltrapassagem, 10);
    assert.equal(resultado.kpis.episodioMaisLongo, 60);

    assert.equal(resultado.cobertura, 1);
    assert.equal(resultado.status, "ok");
});

test("Valor igual ao limite nao caracteriza desvio", () => {
    const pontos = gerarPontos([
        75, 75, 75, 75, 75, 75
    ]);

    const resultado = analisar(pontos);

    assert.equal(resultado.episodios.length, 0);
    assert.equal(resultado.kpis.tempoTotalEmDesvio, 0);
    assert.equal(resultado.kpis.episodiosIdentificados, 0);
});

test("Valores abaixo do limite nao geram episodios", () => {
    const pontos = gerarPontos([
        50, 60, 65, 70, 72, 74
    ]);

    const resultado = analisar(pontos);

    assert.equal(resultado.status, "ok");
    assert.equal(resultado.episodios.length, 0);
    assert.equal(resultado.kpis.tempoTotalEmDesvio, 0);
    assert.equal(resultado.kpis.episodiosIdentificados, 0);
});

test("Lacuna interrompe a continuidade do desvio", () => {
    const pontos = [
        ...gerarPontos([80, 81, 82]),
        ...gerarPontos([83, 84, 85], 40000)
    ];

    const resultado = analisar(pontos, {
        fim: INICIO + 70000
    });

    assert.equal(resultado.episodios.length, 0);
    assert.equal(resultado.kpis.tempoTotalEmDesvio, 0);
    assert.equal(resultado.status, "cobertura_parcial");
});

test("Leitura imputada interrompe a continuidade", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 85, 86
    ]);

    pontos[3].qualidade = "imputada";

    const resultado = analisar(pontos, {
        fim: INICIO + 70000
    });

    assert.equal(resultado.episodios.length, 0);
    assert.equal(resultado.kpis.tempoTotalEmDesvio, 0);
    assert.equal(resultado.status, "cobertura_parcial");
});

test("Leitura de qualidade desconhecida interrompe desvio", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 85, 86
    ]);

    pontos[3].qualidade = "desconhecida";

    const resultado = analisar(pontos, {
        fim: INICIO + 70000
    });

    assert.equal(resultado.episodios.length, 0);
    assert.equal(resultado.kpis.tempoTotalEmDesvio, 0);
});

test("Calcula corretamente as quatro KPIs de dois episodios", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 85,
        70,
        88, 89, 90, 91, 92, 93, 94, 95,
        70
    ]);

    const resultado = analisar(pontos, {
        fim: INICIO + 160000
    });

    assert.equal(resultado.episodios.length, 2);

    assert.equal(resultado.episodios[0].duracao, 60);
    assert.equal(resultado.episodios[1].duracao, 80);

    assert.equal(resultado.kpis.tempoTotalEmDesvio, 140);
    assert.equal(resultado.kpis.episodiosIdentificados, 2);
    assert.equal(resultado.kpis.maiorPico, 95);
    assert.equal(resultado.kpis.maiorUltrapassagem, 20);
    assert.equal(resultado.kpis.episodioMaisLongo, 80);

    assert.equal(
        resultado.kpis.episodioMaisLongoDetalhes.inicio,
        INICIO + 70000
    );

    for (const episodio of resultado.episodios) {
        assert.equal(episodio.status, "encerrado");
    }

    assert.equal(resultado.cobertura, 1);
});

test("Coleta interrompida nao comprova recuperacao", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 85
    ]);

    const episodios = identificarEpisodios(
        pontos,
        LIMITE,
        "ram",
        INICIO + 120000
    );

    assert.equal(episodios.length, 1);
    assert.equal(episodios[0].status, "interrompido");
    assert.equal(episodios[0].interrompido, true);
    assert.equal(episodios[0].duracao, 60);
    assert.equal(episodios[0].fim, INICIO + 60000);
});

test("Fim da observacao nao presume normalizacao", () => {
    const pontos = gerarPontos([
        80, 81, 82, 83, 84, 85
    ]);

    const resultado = analisar(pontos);

    assert.equal(resultado.episodios.length, 1);

    assert.equal(
        resultado.episodios[0].status,
        "fim_da_observacao"
    );

    assert.equal(resultado.episodios[0].duracao, 60);
});

test("Considera somente a parte do episodio dentro do periodo", () => {
    const pontos = gerarPontos([
        99, 98, 80, 81, 82, 97, 96, 70
    ], -20000);

    const resultado = analisar(pontos, {
        fim: INICIO + 30000,
        fimObservacao: INICIO + 60000
    });

    assert.equal(resultado.episodios.length, 1);

    const episodio = resultado.episodios[0];

    assert.equal(episodio.duracao, 70);
    assert.equal(episodio.duracaoPeriodo, 30);
    assert.equal(episodio.inicioPeriodo, INICIO);
    assert.equal(episodio.fimPeriodo, INICIO + 30000);

    // Picos fora do período não entram nas KPIs.
    assert.equal(episodio.pico, 99);
    assert.equal(episodio.picoPeriodo, 82);

    assert.equal(resultado.kpis.tempoTotalEmDesvio, 30);
    assert.equal(resultado.kpis.episodiosIdentificados, 1);
    assert.equal(resultado.kpis.maiorPico, 82);
    assert.equal(resultado.kpis.maiorUltrapassagem, 7);
    assert.equal(resultado.kpis.episodioMaisLongo, 30);
});

test("Recurso sem limite retorna KPIs indisponiveis", () => {
    const resultado = analisar(
        gerarPontos([80, 81, 82, 83, 84, 85]),
        { limite: null }
    );

    assert.equal(resultado.status, "sem_limite");

    verificarKpisNulos(resultado);
});

test("Periodo sem dados retorna KPIs indisponiveis", () => {
    const resultado = analisar([]);

    assert.equal(resultado.status, "sem_dados");
    assert.equal(resultado.cobertura, 0);

    verificarKpisNulos(resultado);
});

test("Qualidade nao verificada retorna KPIs indisponiveis", () => {
    const pontos = gerarPontos(
        [80, 81, 82, 83, 84, 85],
        0,
        "desconhecida"
    );

    const resultado = analisar(pontos);

    assert.equal(
        resultado.status,
        "qualidade_nao_verificada"
    );

    assert.equal(resultado.cobertura, 0);

    verificarKpisNulos(resultado);
});
