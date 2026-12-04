"use strict";

const respostaIncidentesService = require("./respostaIncidentesService");

// Covers the six-month window and its equally long comparison window.
const HISTORICO_DIAS = 365;
const HISTORICO_MS = HISTORICO_DIAS * 24 * 60 * 60 * 1000;

async function listarAlertas({ idEmpresa, idAeroporto, servidores }) {
  const resultado = await respostaIncidentesService.listarIncidentes({
    idEmpresa,
    idAeroporto,
    servidores,
    historicoMs: HISTORICO_MS,
    incluirContexto: true,
  });

  const alertas = resultado.incidentes.map((incidente) => ({
    data: incidente.dtInicio,
    servidor: {
      idServidor: incidente.idServidor,
      nomeServidor: incidente.nomeServidor,
    },
    componente: incidente.componente,
    tipo: {
      ATENCAO: "Acompanhamento",
      PROGRESSIVO: "Progressivo",
      CRITICO: "Crítico",
    }[incidente.tipoChamado],
    limiteAtencao: incidente.limiteAtencao,
    limiteCritico: incidente.limiteCritico,
    unidadeMedida: incidente.unidadeMedida,
  }));
  const alertasComponenteNaoClassificavel = alertas.filter(
    (alerta) => alerta.componente === null,
  ).length;

  return {
    alertas,
    totalServidores: resultado.totalServidores,
    arquivosGold: resultado.totalArquivos,
    atualizadoEm: resultado.atualizadoEm,
    historicoDias: HISTORICO_DIAS,
    componentesCompletos: alertasComponenteNaoClassificavel === 0,
    alertasComponenteNaoClassificavel,
  };
}

module.exports = {
  HISTORICO_DIAS,
  listarAlertas,
};
