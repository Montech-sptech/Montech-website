var monitoramentoContinuoModel = require("../models/monitoramentoContinuoModel");

var JANELA_ONLINE_MS = 15 * 60 * 1000; // 15 minutos
var JANELA_MINUTOS = 60; // últimos 60 minutos (-60 min até agora = 61 pontos)
var MAX_PONTOS_SERIE = JANELA_MINUTOS + 1;

// Histórico e último snapshot válido em memória por servidor
var historicoEmMemoria = {};

var STATUS_PROCESSO_PT = {
  RUNNING: "Rodando",
  SLEEPING: "Em espera",
  IDLE: "Ocioso",
  "DISK-SLEEP": "Aguardando disco",
  DISK_SLEEP: "Aguardando disco",
  WAITING: "Aguardando",
  STOPPED: "Parado",
  "TRACING-STOP": "Parado",
  ZOMBIE: "Zumbi",
  DEAD: "Encerrado",
  PARKED: "Suspenso",
  LOCKED: "Bloqueado",
};

function traduzirStatusProcesso(statusRaw) {
  var s = String(statusRaw || "").trim();
  if (!s) return "Rodando";
  return STATUS_PROCESSO_PT[s.toUpperCase()] || s;
}

function num(v, casas) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return 0;
  return Number(Number(v).toFixed(casas));
}

function temMetricasValidas(val) {
  if (!val) return false;
  return (
    val.cpu != null ||
    val.ram != null ||
    val.disco != null ||
    val.temperatura != null ||
    val.rede != null ||
    val.swap != null
  );
}

function extrairSeriePorMinuto(arr, passoMs, totalMinutos, casas) {
  if (!Array.isArray(arr) || arr.length === 0) return [];
  var passo = passoMs && Number(passoMs) > 0 ? Number(passoMs) : 10000;
  var pontosPorMinuto = Math.max(1, Math.round(60000 / passo));
  var dec = casas != null ? casas : 1;

  var ultimoIdx = -1;
  for (var i = arr.length - 1; i >= 0; i--) {
    if (arr[i] !== null && arr[i] !== undefined && Number.isFinite(Number(arr[i]))) {
      ultimoIdx = i;
      break;
    }
  }
  if (ultimoIdx === -1) return [];

  var minFinal = Math.floor(ultimoIdx / pontosPorMinuto);
  var minInicial = minFinal - totalMinutos;
  var resultado = [];

  for (var m = minInicial; m <= minFinal; m++) {
    if (m < 0) {
      resultado.push(null);
      continue;
    }
    var inicio = m * pontosPorMinuto;
    var fim = Math.min(arr.length, inicio + pontosPorMinuto);
    var soma = 0;
    var qtd = 0;
    for (var j = inicio; j < fim; j++) {
      var v = arr[j];
      if (v !== null && v !== undefined && Number.isFinite(Number(v))) {
        soma += Number(v);
        qtd++;
      }
    }
    resultado.push(qtd > 0 ? num(soma / qtd, dec) : null);
  }

  return resultado;
}

function atualizarHistorico(token, ultimaColeta, val) {
  if (!historicoEmMemoria[token]) {
    historicoEmMemoria[token] = {
      ultimoTs: 0,
      ultimasMetricas: {
        cpu_pct: 0,
        ram_pct: 0,
        disco_pct: 0,
        temperatura_c: 0,
        rede_mbps: 0,
        swap_pct: 0,
      },
      cpu_pct: [],
      ram_pct: [],
      disco_pct: [],
      rede_mbps: [],
      swap_pct: [],
    };
  }
  var h = historicoEmMemoria[token];

  // Só atualiza se o JSON tiver métricas válidas (evita zerar quando -processos.csv sobrescreve atual.json)
  if (temMetricasValidas(val)) {
    var m = {
      cpu_pct: num(val.cpu, 1),
      ram_pct: num(val.ram, 1),
      disco_pct: num(val.disco, 1),
      temperatura_c: num(val.temperatura, 1),
      rede_mbps: num(val.rede, 3),
      swap_pct: num(val.swap, 1),
    };
    h.ultimasMetricas = m;

    var minutoAtual = ultimaColeta > 0 ? Math.floor(ultimaColeta / 60000) : 0;
    if (minutoAtual > 0 && minutoAtual !== h.ultimoTs) {
      h.ultimoTs = minutoAtual;
      ["cpu_pct", "ram_pct", "disco_pct", "rede_mbps", "swap_pct"].forEach(function (k) {
        h[k].push(m[k]);
        if (h[k].length > MAX_PONTOS_SERIE) h[k].shift();
      });
    }
  }

  return h;
}

function escolherSerie(serieS3, serieMem, valorAtual) {
  var base = serieS3.length > 0 ? serieS3 : serieMem;
  if (base.length === 0) return [valorAtual, valorAtual];
  if (base.length === 1) return [base[0], base[0]];
  return base.slice();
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

      var [rowsLimites, atual, processosObj] = await Promise.all([
        monitoramentoContinuoModel.listarLimitesPorServidor(srv.idServidor),
        monitoramentoContinuoModel.buscarAtualS3(srv.fkEmpresa, srv.fkAeroporto, srv.token),
        monitoramentoContinuoModel.buscarProcessosS3(srv.fkEmpresa, srv.fkAeroporto, srv.token),
      ]);

      servidoresLista.push({
        n: nome,
        d: (srv.sistemaOperacional || "Servidor") + " · " + (srv.codigoAeroporto || ""),
      });
      limitesMapa[nome] = montarLimites(rowsLimites);

      var val = atual && atual.valores ? atual.valores : null;
      var ultimaColeta = atual && atual.ultimaColeta ? Number(atual.ultimaColeta) : 0;
      var online = ultimaColeta > 0 && agora - ultimaColeta <= JANELA_ONLINE_MS;

      var seriesObj = await monitoramentoContinuoModel.buscarSeriesHojeS3(
        srv.fkEmpresa,
        srv.fkAeroporto,
        srv.token,
        ultimaColeta || null
      );

      if (atual && atual.geradoEm && Number(atual.geradoEm) > maiorGeradoEm) {
        maiorGeradoEm = Number(atual.geradoEm);
      }

      var hist = atualizarHistorico(srv.token, ultimaColeta, val);
      var metricasAtuais = hist.ultimasMetricas;
      var s = seriesObj && seriesObj.series ? seriesObj.series : {};
      var passoMs = seriesObj && seriesObj.passoMs ? Number(seriesObj.passoMs) : 10000;
      var listaBruta = Array.isArray(processosObj)
        ? processosObj
        : processosObj && Array.isArray(processosObj.processos)
        ? processosObj.processos
        : [];

      var listaProcessos = listaBruta
        .map(function (p) {
          var pid = Number(p.pid != null ? p.pid : p.PID) || 0;
          var nomeProc = String(p.nome != null ? p.nome : p.Nome || "").trim();
          var cpu = num(p.cpu_pct != null ? p.cpu_pct : p.CPU, 1);
          var mem = num(p.mem_pct != null ? p.mem_pct : p.RAM, 1);
          var rede = num(p.rede_mbps != null ? p.rede_mbps : 0, 2);
          var disco = num(p.disco_mb != null ? p.disco_mb : 0, 1);
          var status = traduzirStatusProcesso(p.status || p.Status);
          var critico = p.critico != null ? Boolean(p.critico) : (cpu >= 25 || mem >= 20);
          return {
            pid: pid,
            nome: nomeProc,
            cpu_pct: cpu,
            mem_pct: mem,
            rede_mbps: rede,
            disco_mb: disco,
            status: status,
            critico: critico,
          };
        })
        .filter(function (p) {
          return p.nome !== "" && p.pid !== 0;
        })
        .sort(function (a, b) {
          return b.cpu_pct - a.cpu_pct || b.mem_pct - a.mem_pct;
        })
        .slice(0, 25);

      servidoresDados[nome] = {
        online: online,
        metricas_atuais: metricasAtuais,
        serie_60min: {
          cpu_pct: escolherSerie(extrairSeriePorMinuto(s.cpu, passoMs, JANELA_MINUTOS), hist.cpu_pct, metricasAtuais.cpu_pct),
          ram_pct: escolherSerie(extrairSeriePorMinuto(s.ram, passoMs, JANELA_MINUTOS), hist.ram_pct, metricasAtuais.ram_pct),
          disco_pct: escolherSerie(extrairSeriePorMinuto(s.disco, passoMs, JANELA_MINUTOS), hist.disco_pct, metricasAtuais.disco_pct),
          rede_mbps: escolherSerie(extrairSeriePorMinuto(s.rede, passoMs, JANELA_MINUTOS, 3), hist.rede_mbps, metricasAtuais.rede_mbps),
          swap_pct: escolherSerie(extrairSeriePorMinuto(s.swap, passoMs, JANELA_MINUTOS), hist.swap_pct, metricasAtuais.swap_pct),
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
