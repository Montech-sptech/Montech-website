"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const diagnosticoModel = require("../../src/models/diagnosticoTecnicoModel");
const s3Service = require("../../src/services/s3Service");
const analiseAlertasService = require("../../src/services/analiseAlertasService");
const controller = require("../../src/controllers/analiseAlertasController");

const TOKEN_TESTE_ANALISE = "TOKEN_TESTE_ANALISE_INDEPENDENTE";

function criarChamadoGold({
  chaveJira,
  token = TOKEN_TESTE_ANALISE,
  nomeCodigo,
  tipoChamado = "ATENCAO",
  dtInicio = Date.now(),
  idEmpresa = 1,
  idAeroporto = 2,
}) {
  return {
    versao: 1,
    chaveJira,
    statusChamado: "ABERTO",
    tipoChamado,
    idEmpresa,
    idAeroporto,
    idServidor: 7,
    token,
    dtInicio,
    dtFim: null,
    reincidente: false,
    limiteAtencao: 75,
    limiteCritico: 90,
    unidadeMedida: "porcentagem",
    ...(nomeCodigo === undefined ? {} : { nomeCodigo }),
  };
}

function criarObjetosGold(chamados) {
  return new Map(
    chamados.map((chamado, indice) => {
      const chaveJira = `ANALISE-${indice}`;
      const chave =
        `03-gold/chamados/${chamado.idEmpresa}/` +
        `${chamado.idAeroporto}/${chamado.token}/${chaveJira}.json`;
      return [
        chave,
        { ...chamado, chaveJira },
      ];
    }),
  );
}

function simularS3(t, objetos) {
  const listar = t.mock.method(
    s3Service,
    "listarChavesJsonChamados",
    async ({ token }) =>
      Array.from(objetos.keys()).filter((chave) => chave.includes(`/${token}/`)),
  );
  t.mock.method(
    s3Service,
    "lerJsonS3",
    async (chave) => objetos.get(chave) ?? null,
  );

  return listar;
}

test("service lê Gold diretamente, classifica nomeCodigo e preserva o contrato", async (t) => {
  const agora = Date.now();
  const codigos = [
    ["UsoCPU_Geral", "CPU"],
    ["Temperatura_CPU", "CPU"],
    ["UsoRAM", "RAM"],
    ["Swap_In", "RAM"],
    ["Swap_Out", "RAM"],
    ["Qtd_Processos", "RAM"],
    ["UsoDisco", "Disco"],
    ["Disco_Read_Bytes", "Disco"],
    ["Disco_Write_Bytes", "Disco"],
  ];
  const chamados = codigos.map(([nomeCodigo], indice) =>
    criarChamadoGold({
      chaveJira: `PLACEHOLDER-${indice}`,
      nomeCodigo,
      tipoChamado: ["ATENCAO", "PROGRESSIVO", "CRITICO"][indice % 3],
      dtInicio: agora - 60_000 + indice,
    }),
  );
  chamados.push(
    criarChamadoGold({
      chaveJira: "PLACEHOLDER-UNKNOWN",
      nomeCodigo: "Codigo_Desconhecido",
      dtInicio: agora - 50_000,
    }),
    criarChamadoGold({
      chaveJira: "PLACEHOLDER-OLD",
      nomeCodigo: "UsoRAM",
      dtInicio: agora - 366 * 24 * 60 * 60 * 1000,
    }),
  );
  const objetos = criarObjetosGold(chamados);
  const listar = simularS3(t, objetos);

  const resultado = await analiseAlertasService.listarAlertas({
    idEmpresa: 1,
    idAeroporto: 2,
    servidores: [{
      idServidor: 7,
      nomeServidor: "SDV-GRU-01",
      token: TOKEN_TESTE_ANALISE,
    }],
  });

  assert.deepEqual(listar.mock.calls[0].arguments[0], {
    idEmpresa: 1,
    idAeroporto: 2,
    token: TOKEN_TESTE_ANALISE,
  });
  assert.deepEqual(
    resultado.alertas.map(({ componente }) => componente),
    [...codigos.map(([, categoria]) => categoria), null],
  );
  assert.deepEqual(
    resultado.alertas.map(({ tipo }) => tipo),
    [
      "Acompanhamento",
      "Progressivo",
      "Crítico",
      "Acompanhamento",
      "Progressivo",
      "Crítico",
      "Acompanhamento",
      "Progressivo",
      "Crítico",
      "Acompanhamento",
    ],
  );
  assert.equal(resultado.alertas[1].limiteAtencao, 75);
  assert.equal(resultado.alertas[1].limiteCritico, 90);
  assert.equal(resultado.alertas[1].unidadeMedida, "porcentagem");
  assert.equal(resultado.alertas[0].servidor.nomeServidor, "SDV-GRU-01");
  assert.equal(resultado.alertas.length, 10);
  assert.deepEqual(Object.keys(resultado), [
    "alertas",
    "totalServidores",
    "arquivosGold",
    "atualizadoEm",
    "historicoDias",
    "componentesCompletos",
    "alertasComponenteNaoClassificavel",
  ]);
  assert.deepEqual(Object.keys(resultado.alertas[0]), [
    "data",
    "servidor",
    "componente",
    "tipo",
    "limiteAtencao",
    "limiteCritico",
    "unidadeMedida",
  ]);
  assert.equal(resultado.arquivosGold, 11);
  assert.equal(resultado.historicoDias, 365);
  assert.equal(resultado.componentesCompletos, false);
  assert.equal(resultado.alertasComponenteNaoClassificavel, 1);
});

test("service informa ausência de arquivos Gold sem fabricar alertas", async (t) => {
  const token = "TOKEN_TESTE_ANALISE_SEM_ARQUIVOS";
  simularS3(t, new Map());

  const resultado = await analiseAlertasService.listarAlertas({
    idEmpresa: 1,
    idAeroporto: 2,
    servidores: [{
      idServidor: 7,
      nomeServidor: "Servidor sem arquivos",
      token,
    }],
  });

  assert.equal(resultado.totalServidores, 1);
  assert.equal(resultado.arquivosGold, 0);
  assert.deepEqual(resultado.alertas, []);
});

test("service rejeita chamado Gold de outra partição", async (t) => {
  const token = "TOKEN_TESTE_ANALISE_PARTICAO";
  const chamado = criarChamadoGold({
    chaveJira: "PLACEHOLDER",
    token,
    idEmpresa: 9,
  });
  const objetos = criarObjetosGold([chamado]);
  simularS3(t, objetos);

  await assert.rejects(
    analiseAlertasService.listarAlertas({
      idEmpresa: 1,
      idAeroporto: 2,
      servidores: [{
        idServidor: 7,
        nomeServidor: "Servidor de teste",
        token,
      }],
    }),
    /particao S3/,
  );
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

