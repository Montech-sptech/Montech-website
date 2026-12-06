"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const javascriptPath = path.join(
  __dirname,
  "../../Public/js/analise_alerta.js",
);
const htmlPath = path.join(
  __dirname,
  "../../Public/pages/analise_alerta.html",
);
const script = fs.readFileSync(javascriptPath, "utf8");
const html = fs.readFileSync(htmlPath, "utf8");

function criarContexto() {
  let agoraMs = Date.now();
  class DataControlada extends Date {
    constructor(...args) {
      super(...(args.length ? args : [agoraMs]));
    }

    static now() {
      return agoraMs;
    }

    static definirAgora(valor) {
      agoraMs = valor;
    }
  }

  const contexto = {
    document: { addEventListener() {} },
    Date: DataControlada,
    Intl,
    console,
  };

  vm.runInNewContext(
    `${script}
      globalThis.periodFilterTests = {
        normalizarAlertas: mapearAlertasApi,
        janela: calcularJanela,
        intervalos: criarIntervalos,
        definirAlertas(registros) {
          alertas = registros.map((registro) => ({
            ...registro,
            data: new Date(registro.data),
          }));
        },
        definirServidor(nome) {
          servidorSelecionado = nome;
        },
        filtrar: obterAlertasDoPeriodo,
        executarDashboard(dias, servidor, registros, referenciaMs) {
          Date.definirAgora(referenciaMs);
          periodoSelecionado = dias;
          servidorSelecionado = servidor;
          alertas = registros.map((registro) => ({
            ...registro,
            data: new Date(registro.data),
          }));

          const chamadas = {};
          atualizarDescricao = (referencia) => {
            chamadas.referenciaDescricao = referencia;
          };
          atualizarKpis = (atuais, anteriores) => {
            chamadas.kpis = { atuais, anteriores };
          };
          atualizarRanking = (atuais) => {
            chamadas.ranking = atuais;
          };
          atualizarGraficoComponentes = (atuais) => {
            chamadas.componentes = atuais;
          };
          atualizarGraficoHistorico = (atuais, referencia) => {
            chamadas.historico = { atuais, referencia };
          };
          atualizarLegendaLimites = (atuais) => {
            chamadas.limites = atuais;
          };

          atualizarDashboard();
          return chamadas;
        },
      };
    `,
    contexto,
    { filename: javascriptPath },
  );

  return contexto.periodFilterTests;
}

test("normaliza as categorias aceitas e mantém códigos não classificados sem componente", () => {
  const filtros = criarContexto();
  const alertas = filtros.normalizarAlertas([
    {
      data: "2026-12-03T12:00:00",
      servidor: { nomeServidor: "SPA-GRU-01" },
      componente: "CPU",
      tipo: "Acompanhamento",
    },
    {
      data: "2026-12-03T12:00:00",
      servidor: { nomeServidor: "SPA-GRU-01" },
      componente: "RAM",
      tipo: "Acompanhamento",
    },
    {
      data: "2026-12-03T12:00:00",
      servidor: { nomeServidor: "SPA-GRU-01" },
      componente: "Disco",
      tipo: "Acompanhamento",
    },
    {
      data: "2026-12-03T12:00:00",
      servidor: { nomeServidor: "SPA-GRU-01" },
      componente: null,
      tipo: "Acompanhamento",
    },
  ]);

  assert.deepEqual(
    alertas.map(({ componente }) => componente),
    ["CPU", "RAM", "Disco", null],
  );
});

test("oferece 7, 15 e 30 dias com 7 dias selecionado inicialmente", () => {
  const grupo = html.match(
    /<div class="segmented-control" id="periodFilters">([\s\S]*?)<\/div>/,
  );
  assert.ok(grupo);

  const botoes = Array.from(
    grupo[1].matchAll(
      /<button class="segment( active)?" data-days="(\d+)"[^>]*>/g,
    ),
    ([, ativo, dias]) => ({ dias: Number(dias), ativo: Boolean(ativo) }),
  );

  assert.deepEqual(botoes, [
    { dias: 7, ativo: true },
    { dias: 15, ativo: false },
    { dias: 30, ativo: false },
  ]);
});

for (const [dias, horas] of [[7, 168], [15, 360], [30, 720]]) {
  test(`filtro de ${dias} dias usa as últimas ${horas} horas em janela móvel`, () => {
    const filtros = criarContexto();
    const referencia = new Date(2026, 11, 3, 12, 34, 56, 789);
    const atual = filtros.janela(dias, 0, referencia);
    const anterior = filtros.janela(dias, 1, referencia);
    const duracaoMs = horas * 60 * 60 * 1000;

    assert.equal(atual.fim.getTime(), referencia.getTime());
    assert.equal(atual.fim.getTime() - atual.inicio.getTime(), duracaoMs);
    assert.equal(anterior.fim.getTime() - anterior.inicio.getTime(), duracaoMs);
    assert.equal(anterior.fim.getTime() + 1, atual.inicio.getTime());

    const registros = [
      { id: "atual-inicio", data: atual.inicio, servidor: "SPA-GRU-01" },
      { id: "atual-fim", data: atual.fim, servidor: "SPA-GRU-01" },
      { id: "anterior-inicio", data: anterior.inicio, servidor: "SPA-GRU-01" },
      { id: "anterior-fim", data: anterior.fim, servidor: "SPA-GRU-01" },
      {
        id: "antes-da-janela-atual",
        data: atual.inicio.getTime() - 1,
        servidor: "SPA-GRU-01",
      },
      {
        id: "antes-da-janela-anterior",
        data: anterior.inicio.getTime() - 1,
        servidor: "SPA-GRU-01",
      },
      {
        id: "depois-da-referencia",
        data: atual.fim.getTime() + 1,
        servidor: "SPA-GRU-01",
      },
      { id: "outro-servidor", data: atual.inicio, servidor: "SDV-GRU-01" },
    ];

    filtros.definirAlertas(registros);
    filtros.definirServidor("SPA-GRU-01");

    assert.deepEqual(
      filtros.filtrar(dias, 0, referencia).map(({ id }) => id),
      ["atual-inicio", "atual-fim"],
    );
    assert.deepEqual(
      filtros.filtrar(dias, 1, referencia).map(({ id }) => id),
      ["anterior-inicio", "anterior-fim", "antes-da-janela-atual"],
    );

    const chamadas = filtros.executarDashboard(
      dias,
      "SPA-GRU-01",
      registros,
      referencia.getTime(),
    );
    const idsAtuais = ["atual-inicio", "atual-fim"];
    const idsAnteriores = [
      "anterior-inicio",
      "anterior-fim",
      "antes-da-janela-atual",
    ];
    assert.deepEqual(chamadas.kpis.atuais.map(({ id }) => id), idsAtuais);
    assert.deepEqual(
      chamadas.kpis.anteriores.map(({ id }) => id),
      idsAnteriores,
    );
    assert.deepEqual(chamadas.ranking.map(({ id }) => id), idsAtuais);
    assert.deepEqual(chamadas.componentes.map(({ id }) => id), idsAtuais);
    assert.deepEqual(chamadas.historico.atuais.map(({ id }) => id), idsAtuais);
    assert.deepEqual(chamadas.limites.map(({ id }) => id), idsAtuais);
    assert.equal(
      chamadas.historico.referencia.getTime(),
      chamadas.referenciaDescricao.getTime(),
    );

    const intervalos = filtros.intervalos(dias, referencia);
    assert.equal(intervalos[0].inicio.getTime(), atual.inicio.getTime());
    assert.equal(intervalos.at(-1).fim.getTime(), atual.fim.getTime());
    assert.equal(
      intervalos.reduce(
        (total, intervalo) =>
          total + intervalo.fim.getTime() - intervalo.inicio.getTime() + 1,
        0,
      ),
      duracaoMs + 1,
    );
    intervalos.forEach((intervalo, indice) => {
      assert.ok(intervalo.fim >= intervalo.inicio);
      if (indice > 0) {
        assert.equal(
          intervalos[indice - 1].fim.getTime() + 1,
          intervalo.inicio.getTime(),
        );
      }
    });
  });
}
