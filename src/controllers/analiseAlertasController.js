"use strict";

const diagnosticoModel = require("../models/diagnosticoTecnicoModel");
const analiseAlertasService = require("../services/analiseAlertasService");

function validarId(valor) {
  const numero = Number(valor);
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

async function listar(req, res) {
  const idEmpresa = validarId(req.idEmpresa);
  const idAeroporto = validarId(req.idAeroporto);

  if (
    !idEmpresa ||
    !idAeroporto ||
    !(req.servidoresAutorizados instanceof Set)
  ) {
    return res.status(403).json({
      erro: "Usuario sem acesso autorizado ao aeroporto.",
    });
  }

  try {
    const servidores = await Promise.all(
      Array.from(req.servidoresAutorizados).map(async (idServidor) => {
        const idValidado = validarId(idServidor);
        if (!idValidado) return null;

        const servidor = await diagnosticoModel.buscarServidor(idValidado);
        if (
          !servidor ||
          Number(servidor.fkAeroporto) !== idAeroporto ||
          Number(servidor.idEmpresa) !== idEmpresa
        ) {
          return null;
        }

        return {
          idServidor: Number(servidor.idServidor),
          nomeServidor: servidor.nomeServidor,
          token: servidor.token,
        };
      }),
    );

    const servidoresValidos = servidores.filter(Boolean);
    const resultado = await analiseAlertasService.listarAlertas({
      idEmpresa,
      idAeroporto,
      servidores: servidoresValidos,
    });

    res.set("Cache-Control", "no-store");
    return res.status(200).json({
      idAeroporto,
      servidores: servidoresValidos.map(({ idServidor, nomeServidor }) => ({
        idServidor,
        nomeServidor,
      })),
      ...resultado,
    });
  } catch (erro) {
    console.error(
      "Erro ao consultar alertas da dashboard:",
      erro.code || erro.name || "Error",
    );

    return res.status(500).json({
      erro: "Nao foi possivel consultar os alertas.",
    });
  }
}

module.exports = {
  listar,
};
