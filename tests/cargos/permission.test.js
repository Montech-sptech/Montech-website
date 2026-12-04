"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const cargoModel = require("../../src/models/cargoModel");
const cargoController = require("../../src/controllers/cargoController");

async function chamarListar(t, contexto) {
  const buscarContexto = t.mock.method(
    cargoModel,
    "buscarContextoDoUsuario",
    async () => [contexto],
  );
  const listarCargos = t.mock.method(cargoModel, "listarCargos", async () => []);
  const req = {
    params: { id: "999" },
    session: { usuarioId: 21 },
  };
  let status = 200;
  let resposta;
  const res = {
    status(codigo) {
      status = codigo;
      return this;
    },
    json(dados) {
      resposta = dados;
      return this;
    },
  };

  await cargoController.listar(req, res);

  return { buscarContexto, listarCargos, resposta, status };
}

test("Permite gerenciar cargos com a permissão GERENCIAR_USUARIOS", async (t) => {
  const resultado = await chamarListar(t, {
    idEmpresa: 3,
    idAeroporto: 5,
    nomeCargo: "Analista",
    podeGerenciarUsuarios: 1,
  });

  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.resposta, []);
  assert.equal(resultado.buscarContexto.mock.calls[0].arguments[0], 21);
  assert.deepEqual(resultado.listarCargos.mock.calls[0].arguments, [3, 5]);
});

test("Bloqueia gerenciamento de cargos sem a permissão", async (t) => {
  const resultado = await chamarListar(t, {
    idEmpresa: 3,
    idAeroporto: 5,
    nomeCargo: "Analista",
    podeGerenciarUsuarios: 0,
  });

  assert.equal(resultado.status, 403);
  assert.equal(resultado.listarCargos.mock.callCount(), 0);
});

test("Preserva o acesso do cargo Administrador", async (t) => {
  const resultado = await chamarListar(t, {
    idEmpresa: 3,
    idAeroporto: 5,
    nomeCargo: "Administrador",
    podeGerenciarUsuarios: 0,
  });

  assert.equal(resultado.status, 200);
  assert.deepEqual(resultado.resposta, []);
});
