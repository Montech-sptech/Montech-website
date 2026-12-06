("use strict");

const diagnosticoModel = require("../models/diagnosticoTecnicoModel");
const respostaIncidentesService = require("../services/respostaIncidentesService");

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

        if (!idValidado) {
          return null;
        }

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
          nomeAeroporto: servidor.nomeAeroporto,
        };
      }),
    );
    const servidoresValidos = servidores.filter(
      (servidor) => servidor !== null,
    );
    const resultado = await respostaIncidentesService.listarIncidentes({
      idEmpresa,
      idAeroporto,
      servidores: servidoresValidos,
      incluirContexto: true,
    });

    res.set("Cache-Control", "no-store");

    return res.status(200).json({
      idAeroporto,
      nomeAeroporto: servidoresValidos[0]?.nomeAeroporto || null,
      totalServidores: resultado.totalServidores,
      servidores: servidoresValidos.map((servidor) => ({
        idServidor: servidor.idServidor,
        nomeServidor: servidor.nomeServidor,
      })),
      atualizadoEm: resultado.atualizadoEm,
      incidentes: resultado.incidentes,
    });
  } catch (erro) {
    console.error(
      "Erro ao consultar chamados da dashboard:",
      erro.code || erro.name || "Error",
    );

    return res.status(500).json({
      erro: "Nao foi possivel consultar os incidentes.",
    });
  }
}

module.exports = {
  listar,
};
