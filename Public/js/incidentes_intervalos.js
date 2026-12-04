"use strict";

(function (escopo) {
  function somarDuracoesSemSobreposicao(lista) {
    var intervalos = lista
      .map(function (incidente) {
        var inicio = incidente.inicio.getTime();
        return {
          inicio: inicio,
          fim: inicio + incidente.duracaoMinutos * 60000,
        };
      })
      .sort(function (a, b) {
        return a.inicio - b.inicio;
      });

    if (!intervalos.length) return 0;

    var duracaoTotalMs = 0;
    var inicioAtual = intervalos[0].inicio;
    var fimAtual = intervalos[0].fim;

    for (var indice = 1; indice < intervalos.length; indice++) {
      var intervalo = intervalos[indice];
      if (intervalo.inicio > fimAtual) {
        duracaoTotalMs += fimAtual - inicioAtual;
        inicioAtual = intervalo.inicio;
        fimAtual = intervalo.fim;
      } else if (intervalo.fim > fimAtual) {
        fimAtual = intervalo.fim;
      }
    }

    duracaoTotalMs += fimAtual - inicioAtual;

    return duracaoTotalMs / 60000;
  }

  escopo.somarDuracoesSemSobreposicao = somarDuracoesSemSobreposicao;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = somarDuracoesSemSobreposicao;
  }
})(typeof window !== "undefined" ? window : globalThis);
