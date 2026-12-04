"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const diagnosticoModel = require("../../src/models/diagnosticoTecnicoModel");
const analiseAlertasService = require("../../src/services/analiseAlertasService");
const respostaIncidentesService = require(
  "../../src/services/respostaIncidentesService",
);
const controller = require("../../src/controllers/analiseAlertasController");

test("service converte chamados Gold e expõe quando componente está ausente", async (t) => {
  const listarIncidentes = t.mock.method(
    respostaIncidentesService,
    "listarIncidentes",
    async () => ({
      totalServidores: 1,
      totalArquivos: 3,
      atualizadoEm: Date.now(),
      incidentes: [
        {
          idServidor: 7,
          nomeServidor: "SDV-GRU-01",
          dtInicio: 1764000000000,
          severidade: "atencao",
          tipoChamado: "ATENCAO",
          componente: null,
        },
        {
          idServidor: 7,
          nomeServidor: "SDV-GRU-01",
          dtInicio: 1764000001000,
          severidade: "critico",
          tipoChamado: "PROGRESSIVO",
          componente: "RAM",
          limiteAtencao: 80,
          limiteCritico: 95,
          unidadeMedida: "porcentagem",
        },
        {
          idServidor: 7,
          nomeServidor: "SDV-GRU-01",
          dtInicio: 1764000002000,
          severidade: "critico",
          tipoChamado: "CRITICO",
          componente: "CPU",
        },
      ],
    }),
  );

  const resultado = await analiseAlertasService.listarAlertas({
    idEmpresa: 1,
    idAeroporto: 2,
    servidores: [],
  });

  assert.equal(
    listarIncidentes.mock.calls[0].arguments[0].historicoMs,
    365 * 24 * 60 * 60 * 1000,
  );
  assert.equal(listarIncidentes.mock.calls[0].arguments[0].incluirContexto, true);
  assert.equal(resultado.alertas[0].tipo, "Acompanhamento");
  assert.equal(resultado.alertas[1].tipo, "Progressivo");
  assert.equal(resultado.alertas[1].limiteAtencao, 80);
  assert.equal(resultado.alertas[1].limiteCritico, 95);
  assert.equal(resultado.alertas[1].unidadeMedida, "porcentagem");
  assert.equal(resultado.alertas[2].tipo, "Crítico");
  assert.equal(resultado.componentesCompletos, false);
  assert.equal(resultado.alertasComponenteNaoClassificavel, 1);
  assert.equal(resultado.arquivosGold, 3);
});

test("service informa ausência de arquivos Gold sem fabricar alertas", async (t) => {
  t.mock.method(
    respostaIncidentesService,
    "listarIncidentes",
    async () => ({
      totalServidores: 1,
      totalArquivos: 0,
      atualizadoEm: Date.now(),
      incidentes: [],
    }),
  );

  const resultado = await analiseAlertasService.listarAlertas({
    idEmpresa: 1,
    idAeroporto: 2,
    servidores: [],
  });

  assert.equal(resultado.arquivosGold, 0);
  assert.deepEqual(resultado.alertas, []);
});

test("controller restringe a consulta aos servidores vinculados e omite tokens", async (t) => {
  t.mock.method(diagnosticoModel, "buscarServidor", async (idServidor) => ({
    idServidor,
    nomeServidor: `Servidor ${idServidor}`,
    token: `TOKEN_PRIVADO_${idServidor}`,
    fkAeroporto: 2,
    idEmpresa: idServidor === 7 ? 1 : 9,
  }));
  const listarAlertas = t.mock.method(
    analiseAlertasService,
    "listarAlertas",
    async ({ servidores }) => ({
      alertas: servidores.map((servidor) => ({
        data: 1764000000000,
        servidor: {
          idServidor: servidor.idServidor,
          nomeServidor: servidor.nomeServidor,
        },
        componente: null,
        tipo: "Acompanhamento",
      })),
      totalServidores: servidores.length,
      atualizadoEm: Date.now(),
      historicoDias: 365,
      componentesCompletos: false,
      alertasComponenteNaoClassificavel: servidores.length,
    }),
  );

  const resultado = {};
  const res = {
    set() {
      return this;
    },
    status(status) {
      resultado.status = status;
      return this;
    },
    json(body) {
      resultado.body = body;
      return this;
    },
  };

  await controller.listar(
    {
      idEmpresa: 1,
      idAeroporto: 2,
      servidoresAutorizados: new Set([7, 8]),
    },
    res,
  );

  assert.equal(resultado.status, 200);
  assert.deepEqual(
    listarAlertas.mock.calls[0].arguments[0].servidores.map(
      (servidor) => servidor.idServidor,
    ),
    [7],
  );
  assert.equal(JSON.stringify(resultado.body).includes("TOKEN_PRIVADO"), false);
});

