"use strict";

(function (escopo) {
  function somarDuracoesSemSobreposicao(lista) {
    var intervalosPorServidor = new Map();

    lista.forEach(function (incidente) {
      var intervalos = intervalosPorServidor.get(incidente.idServidor);
      var inicio = incidente.inicio.getTime();
      var fim = inicio + incidente.duracaoMinutos * 60000;

      if (!intervalos) {
        intervalos = [];
        intervalosPorServidor.set(incidente.idServidor, intervalos);
      }

      intervalos.push({ inicio: inicio, fim: fim });
    });

    var duracaoTotalMs = 0;
    intervalosPorServidor.forEach(function (intervalos) {
      intervalos.sort(function (a, b) {
        return a.inicio - b.inicio;
      });

      var inicioAtual = null;
      var fimAtual = null;

      intervalos.forEach(function (intervalo) {
        if (fimAtual === null || intervalo.inicio > fimAtual) {
          if (fimAtual !== null) duracaoTotalMs += fimAtual - inicioAtual;
          inicioAtual = intervalo.inicio;
          fimAtual = intervalo.fim;
        } else if (intervalo.fim > fimAtual) {
          fimAtual = intervalo.fim;
        }
      });

      if (fimAtual !== null) duracaoTotalMs += fimAtual - inicioAtual;
    });

    return duracaoTotalMs / 60000;
  }

  escopo.somarDuracoesSemSobreposicao = somarDuracoesSemSobreposicao;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = somarDuracoesSemSobreposicao;
  }
})(typeof window !== "undefined" ? window : globalThis);
