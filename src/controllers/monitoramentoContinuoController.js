var monitoramentoContinuoModel = require("../models/monitoramentoContinuoModel");

var JANELA_ONLINE_MS = 15 * 60 * 1000; // 15 minutos

function num(v, casas) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 0;
  return Number(Number(v).toFixed(casas));
}

function extrairUltimosPontos(arr, maxPontos) {
  if (!Array.isArray(arr) || arr.length === 0) return [0];
  var validos = arr.filter(function (v) {
    return v !== null && v !== undefined && Number.isFinite(Number(v));
  });
  if (validos.length === 0) return [0];
  var fatia = validos.slice(-maxPontos);
  return fatia.map(function (v) {
    return num(v, 1);
  });
}

function montarLimites(rowsLimites) {
  var padrao = {
    c: [70, 90],
    r: [80, 92],
    k: [75, 90],
    t: [75, 85],
  };
  (rowsLimites || []).forEach(function (l) {
    var par = [
      l.limiteAtencao != null ? Number(l.limiteAtencao) : null,
      l.limiteCritico != null ? Number(l.limiteCritico) : null,
    ];
    if (l.nomeCodigo === "UsoCPU_Geral" && par[0] != null) padrao.c = par;
    if (l.nomeCodigo === "UsoRAM" && par[0] != null) padrao.r = par;
    if (l.nomeCodigo === "UsoDisco" && par[0] != null) padrao.k = par;
    if (l.nomeCodigo === "Temperatura_CPU" && par[0] != null) padrao.t = par;
  });
  return padrao;
}

async function obterMonitoramentoGold(req, res) {
  var idAeroporto = req.params.idAeroporto || 1;

  try {
    var servidoresDb = await monitoramentoContinuoModel.listarServidoresPorAeroporto(idAeroporto);
    var agora = Date.now();
    var maiorGeradoEm = 0;

    var servidoresLista = [];
    var limitesMapa = {};
    var servidoresDados = {};

    for (var i = 0; i < servidoresDb.length; i++) {
      var srv = servidoresDb[i];
      var nome = srv.nomeServidor;

      var [rowsLimites, atual, seriesObj, processosObj] = await Promise.all([
        monitoramentoContinuoModel.listarLimitesPorServidor(srv.idServidor),
        monitoramentoContinuoModel.buscarAtualS3(srv.fkEmpresa, srv.fkAeroporto, srv.token),
        monitoramentoContinuoModel.buscarSeriesHojeS3(srv.fkEmpresa, srv.fkAeroporto, srv.token),
        monitoramentoContinuoModel.buscarProcessosS3(srv.fkEmpresa, srv.fkAeroporto, srv.token),
      ]);

      servidoresLista.push({
        n: nome,
        d: (srv.sistemaOperacional || "Servidor") + " · " + (srv.codigoAeroporto || ""),
      });
      limitesMapa[nome] = montarLimites(rowsLimites);

      var val = atual && atual.valores ? atual.valores : {};
      var ultimaColeta = atual && atual.ultimaColeta ? Number(atual.ultimaColeta) : 0;
      var online = ultimaColeta > 0 && agora - ultimaColeta <= JANELA_ONLINE_MS;

      if (atual && atual.geradoEm && Number(atual.geradoEm) > maiorGeradoEm) {
        maiorGeradoEm = Number(atual.geradoEm);
      }

      var s = seriesObj && seriesObj.series ? seriesObj.series : {};
      var listaProcessos = Array.isArray(processosObj)
        ? processosObj
        : processosObj && Array.isArray(processosObj.processos)
        ? processosObj.processos
        : [];

      servidoresDados[nome] = {
        online: online,
        metricas_atuais: {
          cpu_pct: num(val.cpu, 1),
          ram_pct: num(val.ram, 1),
          disco_pct: num(val.disco, 1),
          temperatura_c: num(val.temperatura, 1),
          rede_mbps: num(val.rede, 2),
          swap_pct: num(val.swap, 1),
        },
        serie_60min: {
          cpu_pct: extrairUltimosPontos(s.cpu, 12),
          ram_pct: extrairUltimosPontos(s.ram, 12),
          disco_pct: extrairUltimosPontos(s.disco, 12),
          rede_mbps: extrairUltimosPontos(s.rede, 12),
          swap_pct: extrairUltimosPontos(s.swap, 12),
        },
        processos: listaProcessos,
      };
    }

    res.json({
      camada: "gold",
      gerado_em: maiorGeradoEm || agora,
      servidores_lista: servidoresLista,
      limites: limitesMapa,
      servidores: servidoresDados,
    });
  } catch (erro) {
    console.error("Erro ao carregar monitoramento Gold:", erro);
    res.status(500).json({ mensagem: erro.message || "Erro ao consultar monitoramento Gold." });
  }
}

module.exports = {
  obterMonitoramentoGold,
};
