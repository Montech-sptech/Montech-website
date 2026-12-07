// ===== Constantes =====
var DIA_MS = 86400000;
var DATA_FIM = new Date();
var ULTIMA_BUSCA_DADOS = null;
var SEMANAS_DE_HISTORICO = 8;
var INTERVALO_ATUALIZACAO = 15 * 60 * 1000;
var TEMPO_LIMITE_CONSULTA = 60 * 1000;
var MENSAGEM_SERVICO_INDISPONIVEL =
  "O serviço de dados está temporariamente indisponível. Verifique a conexão e tente novamente.";
var celulaMapaSelecionada = null;
var COR_AZUL = "#4fa3ff",
  COR_AZUL_FORTE = "#0b48ff",
  COR_VERDE = "#60d98d",
  COR_AMARELO = "#ffad1f",
  COR_VERMELHO = "#ff6b6b",
  COR_TEXTO_SUAVE = "#a8b0d3",
  COR_GRADE = "#262f5c";
var COR_PERIODO_ANTERIOR = "rgba(168,176,211,0.35)";
var pluginAlinharResumoTurnos = {
  id: "alinharResumoTurnos",
  afterLayout: function (grafico) {
    if (grafico.canvas.id !== "graficoTurnos" || !grafico.chartArea) return;
    var resumo = document.getElementById("resumoTurnos");
    resumo.style.marginLeft = grafico.chartArea.left + "px";
    resumo.style.width = grafico.chartArea.width + "px";
  },
};
var TURNOS = [
  { nome: "Madrugada", faixa: "00h–06h" },
  { nome: "Manhã", faixa: "06h–12h" },
  { nome: "Tarde", faixa: "12h–18h" },
  { nome: "Noite", faixa: "18h–24h" },
];

// Incidentes validados recebidos da API autenticada.
var incidentes = [];
var dashboardCarregada = false;
var requisicaoEmAndamento = false;
var erroAtualizacao = null;
var quantidadeServidores = 0;
var idServidorSelecionado = null;
var nomeAeroportoAtual = "Aeroporto";

// ===== Utilitários =====
function selecionarIncidentes(
  dataInicio,
  dataFim,
  severidadeSelecionada,
) {
  return incidentes.filter(function (incidente) {
    var dentroDaJanela =
      incidente.inicio >= dataInicio && incidente.inicio <= dataFim;
    return (
      dentroDaJanela &&
      (idServidorSelecionado === null ||
        incidente.idServidor === idServidorSelecionado) &&
      (severidadeSelecionada === "todas" ||
        incidente.severidade === severidadeSelecionada)
    );
  });
}
function criarGerador(semente) {
  var estado = semente;
  return function () {
    estado = (estado * 1664525 + 1013904223) % 4294967296;
    return estado / 4294967296;
  };
}
function obterJanelaPeriodo(dias, periodosAnteriores) {
  var fim = new Date(DATA_FIM.getTime() - periodosAnteriores * dias * DIA_MS);
  var inicio = new Date(
    fim.getFullYear(),
    fim.getMonth(),
    fim.getDate() - dias + 1,
  );
  return { inicio: inicio, fim: fim };
}
function criarIntervaloDias(dataInicio, quantidadeDeDias) {
  return {
    inicio: dataInicio,
    fim: new Date(dataInicio.getTime() + quantidadeDeDias * DIA_MS - 1),
  };
}
function dividirPeriodoEmBlocos(janela, tamanhoDoBlocoEmDias) {
  var blocos = [];
  var inicio = janela.inicio;
  while (inicio <= janela.fim) {
    var fim = new Date(
      Math.min(
        inicio.getTime() + tamanhoDoBlocoEmDias * DIA_MS - 1,
        janela.fim.getTime(),
      ),
    );
    blocos.push({ inicio: inicio, fim: fim });
    inicio = new Date(fim.getTime() + 1);
  }
  return blocos;
}
function duracoesDe(lista) {
  return lista
    .filter(function (incidente) {
      return incidente.statusChamado === "FECHADO";
    })
    .map(function (incidente) {
      return incidente.duracaoMinutos;
    })
    .filter(function (duracao) {
      return Number.isFinite(duracao);
    });
}
function somarDuracoes(lista) {
  return somarDuracoesSemSobreposicao(lista);
}
function ordenar(lista) {
  return lista.slice().sort(function (a, b) {
    return a - b;
  });
}
function mediana(lista) {
  if (!lista.length) return null;
  var ordenada = ordenar(lista),
    meio = Math.floor(ordenada.length / 2);
  return ordenada.length % 2
    ? ordenada[meio]
    : (ordenada[meio - 1] + ordenada[meio]) / 2;
}
function media(lista) {
  return lista.length
    ? lista.reduce(function (soma, valor) {
        return soma + valor;
      }, 0) / lista.length
    : null;
}
function percentil(lista, proporcao) {
  if (!lista.length) return null;
  var ordenada = ordenar(lista),
    posicao = (ordenada.length - 1) * proporcao,
    base = Math.floor(posicao);
  return ordenada[base + 1] !== undefined
    ? ordenada[base] + (posicao - base) * (ordenada[base + 1] - ordenada[base])
    : ordenada[base];
}
function dois(numero) {
  return numero < 10 ? "0" + numero : "" + numero;
}
function formatarDuracao(minutos) {
  if (minutos === null) return "—";
  var horas = Math.floor(minutos / 60),
    resto = Math.round(minutos % 60);
  if (!horas) return resto + " min";
  return horas + "h" + (resto ? " " + dois(resto) : "");
}
function formatarEixoEmHoras(valor) {
  return valor / 60 + "h";
}
function formatarDataCurta(data) {
  return (
    dois(data.getDate()) +
    "/" +
    dois(data.getMonth() + 1) +
    "/" +
    String(data.getFullYear()).slice(-2)
  );
}
function formatarIntervaloDatas(inicio, fim) {
  return (
    formatarDataCurta(inicio) +
    " a " +
    formatarDataCurta(fim)
  );
}
// Variação sempre em % relativo (ou duração, no tempo mediano). Em todos os indicadores, aumentar é pior.
// classeForcada é opcional; sem ela, a cor acompanha a mudança frente ao período anterior.
function montarVariacao(
  atual,
  anterior,
  tipo,
  classeForcada,
  textoSemBase,
) {
  if (
    atual === null ||
    anterior === null ||
    (tipo === "percentual" && anterior === 0)
  ) {
    return {
      classe: "neutro",
      html:
        '<span class="variacao neutro">' +
        (textoSemBase || "sem base de comparação") +
        "</span>",
    };
  }
  var diferenca = atual - anterior;
  var classe = diferenca > 0 ? "pior" : diferenca < 0 ? "melhor" : "neutro";
  if (classeForcada) classe = classeForcada;
  var seta = diferenca > 0 ? "▲" : diferenca < 0 ? "▼" : "●";
  var valor =
    tipo === "percentual"
      ? Math.round(Math.abs(diferenca / anterior) * 100) + "%"
      : formatarDuracao(Math.abs(diferenca));
  return {
    classe: classe,
    html:
      '<span class="variacao ' + classe + '">' + seta + " " + valor + "</span>",
  };
}
function lerFiltros() {
  return {
    dias: parseInt(document.getElementById("filtroPeriodo").value, 10),
    severidade: document.getElementById("filtroSeveridade").value,
  };
}
function atualizarFiltroServidores(servidoresDisponiveis) {
  var seletor = document.getElementById("filtroServidor");
  var idAnterior = seletor.value;
  seletor.options.length = 1;

  servidoresDisponiveis.forEach(function (servidor) {
    var opcao = document.createElement("option");
    opcao.value = String(servidor.idServidor);
    opcao.textContent = servidor.nomeServidor;
    seletor.appendChild(opcao);
  });

  var servidorAnteriorDisponivel = servidoresDisponiveis.some(
    function (servidor) {
      return String(servidor.idServidor) === idAnterior;
    },
  );
  seletor.value = servidorAnteriorDisponivel ? idAnterior : "todos";
  idServidorSelecionado =
    seletor.value === "todos" ? null : Number(seletor.value);
}

// ===== Gráficos =====
Chart.defaults.color = COR_TEXTO_SUAVE;
Chart.defaults.font.family = "'Inter', system-ui, sans-serif";
Chart.defaults.font.size = 12;
Chart.defaults.maintainAspectRatio = false;
Chart.defaults.borderColor = COR_GRADE;
var graficos = {};
function desenharGrafico(idCanvas, configuracao) {
  if (graficos[idCanvas]) graficos[idCanvas].destroy();
  graficos[idCanvas] = new Chart(
    document.getElementById(idCanvas),
    configuracao,
  );
}
function criarPadraoListrado(corBase) {
  var canvasPadrao = document.createElement("canvas");
  canvasPadrao.width = 17;
  canvasPadrao.height = 17;
  var contextoPadrao = canvasPadrao.getContext("2d");
  contextoPadrao.fillStyle = corBase;
  contextoPadrao.fillRect(0, 0, canvasPadrao.width, canvasPadrao.height);
  contextoPadrao.strokeStyle = "#0d1233";
  contextoPadrao.lineWidth = 3;
  for (var deslocamento = -17; deslocamento <= 17; deslocamento += 8.5) {
    contextoPadrao.beginPath();
    contextoPadrao.moveTo(-17, deslocamento - 17);
    contextoPadrao.lineTo(34, deslocamento + 34);
    contextoPadrao.stroke();
  }
  return contextoPadrao.createPattern(canvasPadrao, "repeat");
}

// Linha pontilhada que separa o histórico do período do filtro
var pluginDivisorDoHistorico = {
  id: "divisorDoHistorico",
  afterDraw: function (grafico) {
    var contexto = grafico.ctx,
      area = grafico.chartArea,
      escalaX = grafico.scales.x;
    var xDivisao =
      (escalaX.getPixelForValue(SEMANAS_DE_HISTORICO - 1) +
        escalaX.getPixelForValue(SEMANAS_DE_HISTORICO)) /
      2;
    contexto.save();
    contexto.strokeStyle = "rgba(255,255,255,0.3)";
    contexto.setLineDash([2, 4]);
    contexto.beginPath();
    contexto.moveTo(xDivisao, area.top);
    contexto.lineTo(xDivisao, area.bottom);
    contexto.stroke();
    contexto.setLineDash([]);
    contexto.fillStyle = COR_TEXTO_SUAVE;
    contexto.font = "12px Inter, sans-serif";
    contexto.textAlign = "center";
    contexto.fillText(
      "Período do filtro",
      (xDivisao + area.right) / 2,
      grafico.height - 6,
    );
    contexto.restore();
  },
};

function desenharCartaDeControle(dias, severidade) {
  var janelaAtual = obterJanelaPeriodo(dias, 0);
  var semanasNoPeriodo = Math.round(dias / 7);
  var intervalos = [],
    rotulos = [],
    medianas = [],
    ehJanela = [];
  for (
    var deslocamento = SEMANAS_DE_HISTORICO;
    deslocamento > 0;
    deslocamento--
  ) {
    var inicioDaSemana = new Date(
      janelaAtual.inicio.getTime() - deslocamento * 7 * DIA_MS,
    );
    intervalos.push(criarIntervaloDias(inicioDaSemana, 7));
    ehJanela.push(false);
  }
  for (var semanaAtual = 0; semanaAtual < semanasNoPeriodo; semanaAtual++) {
    var deslocamentoInicial = Math.floor(
      (semanaAtual * dias) / semanasNoPeriodo,
    );
    var deslocamentoFinal = Math.floor(
      ((semanaAtual + 1) * dias) / semanasNoPeriodo,
    );
    var inicioDaSemanaAtual = new Date(
      janelaAtual.inicio.getTime() + deslocamentoInicial * DIA_MS,
    );
    intervalos.push(
      criarIntervaloDias(
        inicioDaSemanaAtual,
        deslocamentoFinal - deslocamentoInicial,
      ),
    );
    ehJanela.push(true);
  }
  intervalos.forEach(function (intervalo, indice) {
    rotulos.push(
      ehJanela[indice]
        ? "Semana " + (indice - SEMANAS_DE_HISTORICO + 1)
        : formatarDataCurta(intervalo.inicio),
    );
    medianas.push(
      mediana(
        duracoesDe(
          selecionarIncidentes(intervalo.inicio, intervalo.fim, severidade),
        ),
      ),
    );
  });
  var base = medianas.filter(function (valor, posicao) {
    return !ehJanela[posicao] && valor !== null;
  });
  var temFaixa = base.length >= 3;
  var mediaDoHistorico = null,
    limiteSuperior = null,
    limiteInferior = null;
  if (temFaixa) {
    mediaDoHistorico = media(base);
    var desvio = Math.sqrt(
      base.reduce(function (soma, valor) {
        return soma + Math.pow(valor - mediaDoHistorico, 2);
      }, 0) /
        (base.length - 1),
    );
    limiteInferior = Math.max(0, mediaDoHistorico - 2 * desvio);
    limiteSuperior = mediaDoHistorico + 2 * desvio;
  }
  var periodoAtual = mediana(
    duracoesDe(
      selecionarIncidentes(janelaAtual.inicio, janelaAtual.fim, severidade),
    ),
  );
  function corDoPonto(contexto) {
    var valor = medianas[contexto.dataIndex];
    if (valor === null || !temFaixa || !ehJanela[contexto.dataIndex])
      return COR_AZUL;
    return valor > limiteSuperior
      ? COR_VERMELHO
      : valor < limiteInferior
        ? COR_VERDE
        : COR_AZUL;
  }
  function raioDoPonto(contexto) {
    return corDoPonto(contexto) === COR_AZUL ? 3.5 : 6;
  }
  var semanaAcimaDaFaixa = temFaixa && medianas.some(function (valor, indice) {
    return ehJanela[indice] && valor !== null && valor > limiteSuperior;
  });
  var semanaAbaixoDaFaixa = temFaixa && medianas.some(function (valor, indice) {
    return ehJanela[indice] && valor !== null && valor < limiteInferior;
  });
  function repetir(valor) {
    return rotulos.map(function () {
      return valor;
    });
  }

  var selo = document.getElementById("seloControle");
  var cartaoControle = selo.closest(".cartaoGrafico");
  selo.className = "seloEstado";
  cartaoControle.classList.remove("foraDoPadrao");
  if (!temFaixa) {
    selo.textContent = "Histórico insuficiente";
  } else if (periodoAtual === null) {
    selo.textContent = "Sem incidentes no período";
  } else if (semanaAcimaDaFaixa || semanaAbaixoDaFaixa) {
    cartaoControle.classList.add("foraDoPadrao");
    selo.textContent = "Período fora do padrão";
    selo.classList.add("foraDaFaixa");
    selo.classList.add(
      semanaAcimaDaFaixa || periodoAtual > limiteSuperior ? "pior" : "melhor",
    );
  } else if (periodoAtual > limiteSuperior) {
    cartaoControle.classList.add("foraDoPadrao");
    selo.textContent = "Mediana do período fora do padrão";
    selo.classList.add("pior");
  } else if (periodoAtual < limiteInferior) {
    selo.textContent = "Mediana do período melhor que o normal";
    selo.classList.add("melhor");
  } else {
    selo.textContent = "Mediana do período dentro do padrão";
    selo.classList.add("melhor");
  }

  desenharGrafico("graficoControle", {
    type: "line",
    data: {
      labels: rotulos,
      datasets: [
        {
          label: "Limite inferior",
          data: repetir(limiteInferior),
          borderWidth: 0,
          pointRadius: 0,
          fill: false,
        },
        {
          label: "Faixa normal",
          data: repetir(limiteSuperior),
          borderWidth: 0,
          pointRadius: 0,
          fill: "-1",
          backgroundColor: "rgba(103,128,228,0.28)",
        },
        {
          label: "Âncora (média do histórico)",
          data: repetir(mediaDoHistorico),
          borderColor: "#ffffff",
          borderDash: [5, 5],
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
        },
        {
          label: "Mediana do período",
          data: medianas,
          borderColor: COR_AZUL,
          borderWidth: 2,
          spanGaps: true,
          fill: false,
          pointBackgroundColor: corDoPonto,
          pointBorderColor: corDoPonto,
          pointRadius: raioDoPonto,
        },
      ],
    },
    options: {
      layout: { padding: { bottom: 22 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: function (item) {
            return item.datasetIndex === 3 && item.raw !== null;
          },
          callbacks: {
            title: function (itens) {
              var intervalo = intervalos[itens[0].dataIndex];
              return formatarIntervaloDatas(intervalo.inicio, intervalo.fim);
            },
            label: function (item) {
              return "Mediana: " + formatarDuracao(item.raw);
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { maxRotation: 0, autoSkipPadding: 12 },
        },
        y: {
          beginAtZero: true,
          ticks: { stepSize: 60, callback: formatarEixoEmHoras },
        },
      },
    },
    plugins: [pluginDivisorDoHistorico],
  });
}

function desenharGraficoDeIncidentes(dias, severidade) {
  var janelaAtual = obterJanelaPeriodo(dias, 0);
  var janelaAnterior = obterJanelaPeriodo(dias, 1);
  var blocos = dividirPeriodoEmBlocos(janelaAtual, 7);
  var rotulos = [],
    criticosAtuais = [],
    criticosReincidentesAtuais = [],
    atencaoAtuais = [],
    atencaoReincidentesAtuais = [],
    criticosAnteriores = [],
    criticosReincidentesAnteriores = [],
    atencaoAnteriores = [],
    atencaoReincidentesAnteriores = [],
    intervalosAtuais = [],
    intervalosAnteriores = [];
  for (var indiceBloco = 0; indiceBloco < blocos.length; indiceBloco++) {
    var bloco = blocos[indiceBloco];
    var doBloco = selecionarIncidentes(bloco.inicio, bloco.fim, severidade);
    var criticosDoBloco = doBloco.filter(function (i) {
      return i.severidade === "critico";
    });
    var atencaoDoBloco = doBloco.filter(function (i) {
      return i.severidade === "atencao";
    });
    var criticosReincidentesDoBloco = criticosDoBloco.filter(function (i) {
      return i.reincidente;
    }).length;
    var atencaoReincidentesDoBloco = atencaoDoBloco.filter(function (i) {
      return i.reincidente;
    }).length;
    var primeiroDiaDoBloco = indiceBloco * 7 + 1;
    var ultimoDiaDoBloco = Math.min((indiceBloco + 1) * 7, dias);
    rotulos.push(
      primeiroDiaDoBloco === ultimoDiaDoBloco
        ? "Dia " + primeiroDiaDoBloco
        : "Dias " + primeiroDiaDoBloco + "–" + ultimoDiaDoBloco,
    );
    criticosAtuais.push(criticosDoBloco.length - criticosReincidentesDoBloco);
    criticosReincidentesAtuais.push(criticosReincidentesDoBloco);
    atencaoAtuais.push(atencaoDoBloco.length - atencaoReincidentesDoBloco);
    atencaoReincidentesAtuais.push(atencaoReincidentesDoBloco);
    var deslocamentoDoPeriodo = dias * DIA_MS;
    var inicioDoBlocoAnterior = new Date(
      bloco.inicio.getTime() - deslocamentoDoPeriodo,
    );
    var fimDoBlocoAnterior = new Date(
      bloco.fim.getTime() - deslocamentoDoPeriodo,
    );
    var doBlocoAnterior = selecionarIncidentes(
      inicioDoBlocoAnterior,
      fimDoBlocoAnterior,
      severidade,
    );
    var criticosDoBlocoAnterior = doBlocoAnterior.filter(function (i) {
      return i.severidade === "critico";
    });
    var atencaoDoBlocoAnterior = doBlocoAnterior.filter(function (i) {
      return i.severidade === "atencao";
    });
    var criticosReincidentesDoBlocoAnterior = criticosDoBlocoAnterior.filter(
      function (i) {
        return i.reincidente;
      },
    ).length;
    var atencaoReincidentesDoBlocoAnterior = atencaoDoBlocoAnterior.filter(
      function (i) {
        return i.reincidente;
      },
    ).length;
    criticosAnteriores.push(
      criticosDoBlocoAnterior.length - criticosReincidentesDoBlocoAnterior,
    );
    criticosReincidentesAnteriores.push(criticosReincidentesDoBlocoAnterior);
    atencaoAnteriores.push(
      atencaoDoBlocoAnterior.length - atencaoReincidentesDoBlocoAnterior,
    );
    atencaoReincidentesAnteriores.push(atencaoReincidentesDoBlocoAnterior);
    intervalosAtuais.push(formatarIntervaloDatas(bloco.inicio, bloco.fim));
    intervalosAnteriores.push(
      formatarIntervaloDatas(inicioDoBlocoAnterior, fimDoBlocoAnterior),
    );
  }
  var atuais = selecionarIncidentes(
    janelaAtual.inicio,
    janelaAtual.fim,
    severidade,
  );
  var anterioresTodos = selecionarIncidentes(
    janelaAnterior.inicio,
    janelaAnterior.fim,
    severidade,
  );
  function contarReincidentes(lista) {
    return lista.filter(function (i) {
      return i.reincidente;
    }).length;
  }
  document.getElementById("descricaoIncidentes").textContent =
    (dias === 7 ? "No período de 7 dias" : "Por blocos de até 7 dias") +
    ", por severidade e tipo de ocorrência, comparando ao período anterior";
  document.getElementById("periodosComparados").textContent =
    formatarIntervaloDatas(janelaAtual.inicio, janelaAtual.fim) +
    " contra " +
    formatarIntervaloDatas(janelaAnterior.inicio, janelaAnterior.fim);
  document.getElementById("chipsIncidentes").innerHTML =
    "<span>Total de Incidentes: " +
    montarVariacao(atuais.length, anterioresTodos.length, "percentual").html +
    "</span>" +
    "<span>Reincidente: " +
    montarVariacao(
      contarReincidentes(atuais),
      contarReincidentes(anterioresTodos),
      "percentual",
    ).html +
    "</span>";
  var legendaSeveridade = [];
  if (severidade !== "atencao") {
    legendaSeveridade.push(
      '<span><i class="marcadorSeveridade critico"></i>Crítico</span>',
    );
  }
  if (severidade !== "critico") {
    legendaSeveridade.push(
      '<span><i class="marcadorSeveridade atencao"></i>Atenção</span>',
    );
  }
  legendaSeveridade.push(
    '<span><i class="marcadorSeveridade periodoAnterior"></i>Período anterior</span>',
    '<span class="notaLegendaSeveridade">listrado = reincidente</span>',
  );
  document.getElementById("legendaSeveridade").innerHTML =
    legendaSeveridade.join("");

  desenharGrafico("graficoIncidentes", {
    type: "bar",
    data: {
      labels: rotulos,
      datasets: [
        {
          label: "Crítico · atual · primeira ocorrência",
          data: criticosAtuais,
          backgroundColor: COR_VERMELHO,
          stack: "atual-critico",
          borderRadius: 3,
        },
        {
          label: "Crítico · atual · reincidente",
          data: criticosReincidentesAtuais,
          backgroundColor: criarPadraoListrado(COR_VERMELHO),
          stack: "atual-critico",
          borderRadius: 3,
        },
        {
          label: "Atenção · atual · primeira ocorrência",
          data: atencaoAtuais,
          backgroundColor: COR_AMARELO,
          stack: "atual-atencao",
          borderRadius: 3,
        },
        {
          label: "Atenção · atual · reincidente",
          data: atencaoReincidentesAtuais,
          backgroundColor: criarPadraoListrado(COR_AMARELO),
          stack: "atual-atencao",
          borderRadius: 3,
        },
        {
          label: "Crítico · período anterior · primeira ocorrência",
          data: criticosAnteriores,
          backgroundColor: "#b86f7b",
          stack: "anterior-critico",
          borderRadius: 3,
        },
        {
          label: "Crítico · período anterior · reincidente",
          data: criticosReincidentesAnteriores,
          backgroundColor: criarPadraoListrado("#b86f7b"),
          stack: "anterior-critico",
          borderRadius: 3,
        },
        {
          label: "Atenção · período anterior · primeira ocorrência",
          data: atencaoAnteriores,
          backgroundColor: "#c39a54",
          stack: "anterior-atencao",
          borderRadius: 3,
        },
        {
          label: "Atenção · período anterior · reincidente",
          data: atencaoReincidentesAnteriores,
          backgroundColor: criarPadraoListrado("#c39a54"),
          stack: "anterior-atencao",
          borderRadius: 3,
        },
      ],
    },
    options: {
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: function (itens) {
              var posicao = itens[0].dataIndex;
              return [
                "Atual: " + intervalosAtuais[posicao],
                "Anterior: " + intervalosAnteriores[posicao],
              ];
            },
          },
          filter: function (item) {
            return item.raw > 0;
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false, color: COR_GRADE },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { precision: 0 },
          grid: { color: COR_GRADE },
        },
      },
    },
  });
}

function desenharGraficoDeTurnos(dias, severidade) {
  var nomeDoCalculo = "médio";
  var janelaAtual = obterJanelaPeriodo(dias, 0);
  var janelaAnterior = obterJanelaPeriodo(dias, 1);
  var atuais = selecionarIncidentes(
    janelaAtual.inicio,
    janelaAtual.fim,
    severidade,
  );
  var anteriores = selecionarIncidentes(
    janelaAnterior.inicio,
    janelaAnterior.fim,
    severidade,
  );
  var canvas = document.getElementById("graficoTurnos");
  var cartao = canvas.closest(".cartaoGrafico");
  var mensagem = cartao.querySelector(".mensagemGraficoIndisponivel");
  var temDuracoesEncerradas =
    duracoesDe(atuais).length > 0 || duracoesDe(anteriores).length > 0;

  if (!temDuracoesEncerradas) {
    mensagem.textContent =
      "Não há incidentes encerrados nos períodos atual e anterior para calcular o tempo médio por turno.";
    mensagem.hidden = false;
    cartao.classList.add("indisponivel");
    if (graficos.graficoTurnos) {
      graficos.graficoTurnos.destroy();
      delete graficos.graficoTurnos;
    }
    return;
  }

  mensagem.hidden = true;
  cartao.classList.remove("indisponivel");

  function calcularDoTurno(lista, turno) {
    var doTurno = duracoesDe(
      lista.filter(function (i) {
        return Math.floor(i.inicio.getHours() / 6) === turno;
      }),
    );
    return media(doTurno);
  }
  var valoresAtuais = TURNOS.map(function (t, posicao) {
    return calcularDoTurno(atuais, posicao);
  });
  var valoresAnteriores = TURNOS.map(function (t, posicao) {
    return calcularDoTurno(anteriores, posicao);
  });
  document.getElementById("resumoTurnos").innerHTML = TURNOS.map(
    function (turno, posicao) {
      var quantidade = atuais.filter(function (i) {
        return Math.floor(i.inicio.getHours() / 6) === posicao;
      }).length;
      return (
        "<div><b>" +
        turno.nome +
        "</b>" +
        turno.faixa +
        "<br>" +
        quantidade +
        " incidentes<br>" +
        montarVariacao(
          valoresAtuais[posicao],
          valoresAnteriores[posicao],
          "percentual",
          null,
          "sem comparação",
        ).html +
        "</div>"
      );
    },
  ).join("");
  desenharGrafico("graficoTurnos", {
    type: "bar",
    plugins: [pluginAlinharResumoTurnos],
    data: {
      labels: TURNOS.map(function (t) {
        return t.nome;
      }),
      datasets: [
        {
          label: "Período atual",
          data: valoresAtuais,
          backgroundColor: COR_AZUL_FORTE,
          borderRadius: 3,
        },
        {
          label: "Período anterior",
          data: valoresAnteriores,
          backgroundColor: COR_PERIODO_ANTERIOR,
          borderRadius: 3,
        },
      ],
    },
    options: {
      plugins: {
        legend: { labels: { boxWidth: 10, boxHeight: 10 } },
        tooltip: {
          callbacks: {
            label: function (item) {
              return (
                item.dataset.label +
                " (" +
                nomeDoCalculo +
                "): " +
                formatarDuracao(item.raw)
              );
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          beginAtZero: true,
          ticks: { stepSize: 60, callback: formatarEixoEmHoras },
        },
      },
    },
  });
}

var MINIMO_INCIDENTES_NA_BASE = 5;
var TEXTO_SELO_KPI = {
  dentro: "Dentro do esperado",
  pior: "Pior que o esperado",
  melhor: "Melhor que o esperado",
  semBase: "Sem base",
};
function classeDoEstado(estado) {
  return estado === "pior" ? "pior" : estado === "melhor" ? "melhor" : "neutro";
}
function faixaSemBase() {
  return { estado: "semBase", minimo: null, maximo: null };
}
function montarFaixa(valor, minimo, maximo) {
  if (valor === null || valor === undefined) return faixaSemBase();
  var estado = valor > maximo ? "pior" : valor < minimo ? "melhor" : "dentro";
  return { estado: estado, minimo: minimo, maximo: maximo };
}
function desvioPadrao(lista) {
  if (lista.length < 2) return 0;
  var mediaDaLista = media(lista);
  var soma = lista.reduce(function (acumulado, valor) {
    return acumulado + Math.pow(valor - mediaDaLista, 2);
  }, 0);
  return Math.sqrt(soma / (lista.length - 1));
}
function limitesDaMediana(duracoesDoHistorico, quantidadeAtual) {
  if (!quantidadeAtual || !duracoesDoHistorico.length) return null;
  var sortear = criarGerador(20261201);
  var medianasSimuladas = [];
  for (var repeticao = 0; repeticao < 1000; repeticao++) {
    var amostra = [];
    for (var item = 0; item < quantidadeAtual; item++) {
      amostra.push(
        duracoesDoHistorico[
          Math.floor(sortear() * duracoesDoHistorico.length)
        ],
      );
    }
    medianasSimuladas.push(mediana(amostra));
  }
  return {
    minimo: percentil(medianasSimuladas, 0.025),
    maximo: percentil(medianasSimuladas, 0.975),
  };
}
function calcularFaixasEsperadas(dias, severidade, atual, taxaAtual) {
  var inicioAtual = obterJanelaPeriodo(dias, 0).inicio;
  var porSemana = [];
  for (
    var deslocamento = SEMANAS_DE_HISTORICO;
    deslocamento > 0;
    deslocamento--
  ) {
    var inicioDaSemana = new Date(
      inicioAtual.getTime() - deslocamento * 7 * DIA_MS,
    );
    var intervalo = criarIntervaloDias(inicioDaSemana, 7);
    porSemana.push(
      selecionarIncidentes(intervalo.inicio, intervalo.fim, severidade),
    );
  }
  var historico = [].concat.apply([], porSemana);
  if (historico.length < MINIMO_INCIDENTES_NA_BASE) {
    return {
      total: faixaSemBase(),
      tempoMediano: faixaSemBase(),
      horasEstado: faixaSemBase(),
      reincidencia: faixaSemBase(),
    };
  }

  var fatorDuracao = dias / 7;
  var esperadoTotal =
    fatorDuracao *
    media(
      porSemana.map(function (lista) {
        return lista.length;
      }),
    );
  var margemTotal = 2 * Math.sqrt(esperadoTotal);
  var total = montarFaixa(
    atual.total,
    Math.max(0, Math.ceil(esperadoTotal - margemTotal)),
    Math.floor(esperadoTotal + margemTotal),
  );

  var severidadeDasHoras = severidade === "atencao" ? "atencao" : "critico";
  var minutosPorSemana = porSemana.map(function (lista) {
    return somarDuracoes(
      lista.filter(function (incidente) {
        return incidente.severidade === severidadeDasHoras;
      }),
    );
  });
  var esperadoMinutos = fatorDuracao * media(minutosPorSemana);
  var margemMinutos =
    2 * desvioPadrao(minutosPorSemana) * Math.sqrt(fatorDuracao);
  var minutosEstadoAtual =
    severidade === "atencao" ? atual.minutosAtencao : atual.minutosCriticos;
  var horasEstado = montarFaixa(
    Math.round(minutosEstadoAtual / 60),
    Math.max(0, Math.round((esperadoMinutos - margemMinutos) / 60)),
    Math.round((esperadoMinutos + margemMinutos) / 60),
  );

  var reincidencia = faixaSemBase();
  if (taxaAtual !== null) {
    var proporcao =
      historico.filter(function (incidente) {
        return incidente.reincidente;
      }).length / historico.length;
    var erro = 2 * Math.sqrt((proporcao * (1 - proporcao)) / atual.total);
    reincidencia = montarFaixa(
      Math.round(taxaAtual),
      Math.max(0, Math.round((proporcao - erro) * 100)),
      Math.min(100, Math.round((proporcao + erro) * 100)),
    );
  }

  var limites = limitesDaMediana(
    duracoesDe(historico),
    atual.encerrados,
  );
  var tempoMediano = limites
    ? montarFaixa(atual.mediana, limites.minimo, limites.maximo)
    : faixaSemBase();

  return {
    total: total,
    tempoMediano: tempoMediano,
    horasEstado: horasEstado,
    reincidencia: reincidencia,
  };
}
function textoDaFaixa(faixa, formatar, dias) {
  if (faixa.estado === "semBase") {
    return "Histórico insuficiente para calcular a faixa esperada.";
  }
  return (
    "Faixa esperada: " +
    dias +
    " dias. De " +
    formatar(faixa.minimo) +
    " a " +
    formatar(faixa.maximo) +
    ". Calculada a partir das " +
    SEMANAS_DE_HISTORICO +
    " semanas anteriores ao período escolhido."
  );
}

// ===== KPIs e tela =====
function calcularIndicadores(lista) {
  var criticos = lista.filter(function (i) {
    return i.severidade === "critico";
  });
  var encerrados = lista.filter(function (i) {
    return i.statusChamado === "FECHADO";
  });
  return {
    total: lista.length,
    encerrados: encerrados.length,
    abertos: lista.length - encerrados.length,
    criticos: criticos.length,
    atencao: lista.length - criticos.length,
    mediana: mediana(duracoesDe(lista)),
    p90: percentil(duracoesDe(lista), 0.9),
    minutosCriticos: somarDuracoes(criticos),
    minutosAtencao: somarDuracoes(
      lista.filter(function (incidente) {
        return incidente.severidade === "atencao";
      }),
    ),
    reincidentes: lista.filter(function (i) {
      return i.reincidente;
    }).length,
  };
}
function desenharMapaDeCalor(periodoDias, severidade) {
  var diasSemana = [
    { nome: "Segunda-feira", nomeCurto: "Segunda", dia: 1 },
    { nome: "Terça-feira", nomeCurto: "Terça", dia: 2 },
    { nome: "Quarta-feira", nomeCurto: "Quarta", dia: 3 },
    { nome: "Quinta-feira", nomeCurto: "Quinta", dia: 4 },
    { nome: "Sexta-feira", nomeCurto: "Sexta", dia: 5 },
    { nome: "Sábado", nomeCurto: "Sábado", dia: 6 },
    { nome: "Domingo", nomeCurto: "Domingo", dia: 0 },
  ];
  var janelaAtual = obterJanelaPeriodo(periodoDias, 0);
  var atuais = selecionarIncidentes(
    janelaAtual.inicio,
    janelaAtual.fim,
    severidade,
  );
  var contagens = diasSemana.map(function (dia) {
    return TURNOS.map(function (turno, indiceTurno) {
      var incidentesDaCelula = atuais.filter(function (incidente) {
        return (
          incidente.inicio.getDay() === dia.dia &&
          Math.floor(incidente.inicio.getHours() / 6) === indiceTurno
        );
      });
      return {
        total: incidentesDaCelula.length,
        criticos: incidentesDaCelula.filter(function (incidente) {
          return incidente.severidade === "critico";
        }).length,
        atencao: incidentesDaCelula.filter(function (incidente) {
          return incidente.severidade === "atencao";
        }).length,
      };
    });
  });
  var campoResumo = severidade === "atencao" ? "atencao" : "criticos";
  var totaisPorTurno = TURNOS.map(function (_, indiceTurno) {
    return contagens.reduce(function (soma, linha) {
      return soma + linha[indiceTurno].total;
    }, 0);
  });
  var destaquePorTurno = TURNOS.map(function (_, indiceTurno) {
    return contagens.reduce(function (soma, linha) {
      return soma + linha[indiceTurno][campoResumo];
    }, 0);
  });
  var totaisPorDia = contagens.map(function (linha) {
    return linha.reduce(function (soma, contagem) {
      return soma + contagem.total;
    }, 0);
  });
  function indiceDoMaiorValor(lista) {
    var maior = 0;
    var indiceMaior = -1;
    lista.forEach(function (valor, indice) {
      if (valor > maior) {
        maior = valor;
        indiceMaior = indice;
      }
    });
    return indiceMaior;
  }
  var turnoMaisCritico = indiceDoMaiorValor(destaquePorTurno);
  var diaMaisCritico = indiceDoMaiorValor(
    contagens.map(function (linha) {
      return linha.reduce(function (soma, contagem) {
        return soma + contagem[campoResumo];
      }, 0);
    }),
  );
  var rotuloTurnoDestaque =
    severidade === "atencao" ? "Turno com mais atenção" : "Turno mais crítico";
  var rotuloDiaDestaque =
    severidade === "atencao" ? "Dia com mais atenção" : "Dia mais crítico";
  document.getElementById("descricaoMapaCalor").textContent =
    "Últimos " +
    periodoDias +
    " dias · cor de fundo pelo total, barra pela severidade";
  document.getElementById("resumoMapaCalor").innerHTML =
    '<div><span>' +
    rotuloTurnoDestaque +
    "</span><strong>" +
    (turnoMaisCritico < 0
      ? "Sem ocorrências"
      : TURNOS[turnoMaisCritico].nome +
        " · " +
        TURNOS[turnoMaisCritico].faixa) +
    "</strong></div><div><span>" +
    rotuloDiaDestaque +
    "</span><strong>" +
    (diaMaisCritico < 0 ? "Sem ocorrências" : diasSemana[diaMaisCritico].nome) +
    "</strong></div>";
  var maiorValor = contagens.reduce(function (maior, linha) {
    return Math.max(
      maior,
      Math.max.apply(
        null,
        linha.map(function (contagem) {
          return contagem.total;
        }),
      ),
    );
  }, 0);
  var legendaSeveridade = [];
  if (severidade !== "atencao") {
    legendaSeveridade.push(
      '<span><i class="marcadorMapaSeveridade critico"></i>Crítico</span>',
    );
  }
  if (severidade !== "critico") {
    legendaSeveridade.push(
      '<span><i class="marcadorMapaSeveridade atencao"></i>Atenção</span>',
    );
  }
  document.getElementById("legendaMapaCalor").innerHTML =
    legendaSeveridade.join("");
  document.getElementById("mapaCalor").setAttribute(
    "aria-label",
    "Mapa de calor de incidentes por dia da semana e turno, com contagem por severidade",
  );
  if (celulaMapaSelecionada === null) {
    var primeiraCelulaComDados = null;
    for (var diaIndex = 0; diaIndex < contagens.length; diaIndex++) {
      for (
        var turnoIndex = 0;
        turnoIndex < contagens[diaIndex].length;
        turnoIndex++
      ) {
        if (contagens[diaIndex][turnoIndex].total > 0) {
          primeiraCelulaComDados = diaIndex + "-" + turnoIndex;
          break;
        }
      }
      if (primeiraCelulaComDados !== null) break;
    }
    celulaMapaSelecionada = primeiraCelulaComDados || "0-0";
  }
  var html =
    '<div class="linhaMapa cabecalhoMapa" role="row">' +
    '<span role="columnheader">Dia</span>' +
    TURNOS.map(function (turno) {
      return (
        '<span role="columnheader"><b>' +
        turno.nome +
        "</b><small>" +
        turno.faixa +
        "</small></span>"
      );
    }).join("") +
    '<span role="columnheader">Total<br>dia</span>' +
    "</div>";

  diasSemana.forEach(function (dia, indiceDia) {
    html +=
      '<div class="linhaMapa" role="row">' +
      '<span class="rotuloLinhaMapa" role="rowheader">' +
      dia.nomeCurto +
      "</span>";
    contagens[indiceDia].forEach(function (contagem, indiceTurno) {
      var intensidade = maiorValor ? contagem.total / maiorValor : 0;
      var classe = contagem.total === 0 ? "celulaMapa zero" : "celulaMapa";
      var segmentosBarra = [];
      if (severidade !== "atencao") {
        segmentosBarra.push(
          '<i class="critico" style="width: ' +
            (contagem.total
              ? (contagem.criticos / contagem.total) * 100
              : 0) +
            '%"></i>',
        );
      }
      if (severidade !== "critico") {
        segmentosBarra.push(
          '<i class="atencao" style="width: ' +
            (contagem.total
              ? (contagem.atencao / contagem.total) * 100
              : 0) +
            '%"></i>',
        );
      }
      var partesDescricao = [];
      if (severidade !== "atencao") {
        partesDescricao.push(
          contagem.criticos +
            (contagem.criticos === 1 ? " crítico" : " críticos"),
        );
      }
      if (severidade !== "critico") {
        partesDescricao.push(contagem.atencao + " de atenção");
      }
      var chaveCelula = indiceDia + "-" + indiceTurno;
      var selecionada = chaveCelula === celulaMapaSelecionada;
      var descricaoCelula =
        dia.nome +
        ", " +
        TURNOS[indiceTurno].nome +
        ": " +
        contagem.total +
        (contagem.total === 1 ? " incidente" : " incidentes") +
        ", " +
        partesDescricao.join(", ");
      html +=
        '<button type="button" class="' +
        classe +
        (selecionada ? " selecionada" : "") +
        '" role="gridcell" aria-pressed="' +
        selecionada +
        '" data-celula="' +
        chaveCelula +
        '" style="--intensidade: ' +
        intensidade +
        '" aria-label="' +
        descricaoCelula +
        '" title="' +
        descricaoCelula +
        '"><span class="totalCelulaMapa">' +
        (contagem.total || "·") +
        '</span><span class="barraSeveridadeCalor">' +
        segmentosBarra.join("") +
        "</span></button>";
    });
    html +=
      '<span class="totalDiaMapa" role="gridcell">' +
      (totaisPorDia[indiceDia] || "—") +
      "</span>";
    html += "</div>";
  });
  html +=
    '<div class="linhaMapa totalTurnosMapa" role="row">' +
    '<span class="rotuloTotalMapa" role="rowheader">Total turno</span>';
  totaisPorTurno.forEach(function (total) {
    html +=
      '<span role="gridcell">' +
      (total || "—") +
      "</span>";
  });
  html +=
    '<span class="totalGeralMapa" role="gridcell">' +
    (atuais.length || "—") +
    "</span></div>";
  document.getElementById("mapaCalor").innerHTML = html;
  function atualizarDetalheMapa() {
    var partesChave = celulaMapaSelecionada.split("-");
    var diaSelecionado = parseInt(partesChave[0], 10);
    var turnoSelecionado = parseInt(partesChave[1], 10);
    var contagemSelecionada = contagens[diaSelecionado][turnoSelecionado];
    var detalhes = [];
    if (severidade !== "atencao") {
      detalhes.push(
        contagemSelecionada.criticos +
          (contagemSelecionada.criticos === 1 ? " crítico" : " críticos"),
      );
    }
    if (severidade !== "critico") {
      detalhes.push(contagemSelecionada.atencao + " de atenção");
    }
    document.getElementById("detalheMapaCalor").textContent =
      diasSemana[diaSelecionado].nome +
      " · " +
      TURNOS[turnoSelecionado].nome +
      " (" +
      TURNOS[turnoSelecionado].faixa +
      "): " +
      detalhes.join(", ");
  }
  document.querySelectorAll("#mapaCalor .celulaMapa").forEach(function (celula) {
    celula.addEventListener("click", function () {
      celulaMapaSelecionada = this.dataset.celula;
      document
        .querySelectorAll("#mapaCalor .celulaMapa")
        .forEach(function (outraCelula) {
          var selecionada = outraCelula.dataset.celula === celulaMapaSelecionada;
          outraCelula.classList.toggle("selecionada", selecionada);
          outraCelula.setAttribute("aria-pressed", selecionada);
        });
      atualizarDetalheMapa();
    });
  });
  atualizarDetalheMapa();
}

function renderizarKpis(dias, severidade) {
  var janelaAtual = obterJanelaPeriodo(dias, 0);
  var janelaAnterior = obterJanelaPeriodo(dias, 1);
  var atual = calcularIndicadores(
    selecionarIncidentes(janelaAtual.inicio, janelaAtual.fim, severidade),
  );
  var anterior = calcularIndicadores(
    selecionarIncidentes(
      janelaAnterior.inicio,
      janelaAnterior.fim,
      severidade,
    ),
  );
  var taxaAtual = atual.total ? (atual.reincidentes / atual.total) * 100 : null;
  var taxaAnterior = anterior.total
    ? (anterior.reincidentes / anterior.total) * 100
    : null;
  var faixas = calcularFaixasEsperadas(dias, severidade, atual, taxaAtual);
  var minutosEstadoAtual =
    severidade === "atencao" ? atual.minutosAtencao : atual.minutosCriticos;
  var minutosEstadoAnterior =
    severidade === "atencao"
      ? anterior.minutosAtencao
      : anterior.minutosCriticos;
  var rotuloHoras =
    severidade === "atencao"
      ? "Horas em estado de atenção"
      : "Horas em estado crítico";
  var detalheHoras =
    severidade === "atencao"
      ? "Duração em atenção sem sobreposição"
      : "Duração crítica sem sobreposição";
  var cartoes = [
    {
      rotulo: "Incidentes no período",
      valor: atual.total,
      faixa: faixas.total,
      formatarFaixa: function (valor) {
        return valor;
      },
      variacao: montarVariacao(
        atual.total,
        anterior.total,
        "percentual",
      ),
      detalhe: atual.criticos + " críticos e " + atual.atencao + " de atenção",
    },
    {
      rotulo: "Tempo mediano para encerrar",
      valor: formatarDuracao(atual.mediana),
      faixa: faixas.tempoMediano,
      formatarFaixa: formatarDuracao,
      variacao: montarVariacao(
        atual.mediana,
        anterior.mediana,
        "minutos",
      ),
      detalhe:
        "Encerrados: " +
        atual.encerrados +
        " · em aberto: " +
        atual.abertos +
        " · P90: " +
        formatarDuracao(
          atual.p90 === null ? null : Math.round(atual.p90 / 10) * 10,
        ) +
        ' <span class="iconeInfo" tabindex="0" aria-describedby="dicaP90">i<span class="dicaInfo" id="dicaP90" role="tooltip">9 em cada 10 incidentes encerrados são resolvidos em até esse tempo. Incidentes em aberto não entram nesta mediana.</span></span>',
    },
    {
      rotulo: rotuloHoras,
      valor: Math.round(minutosEstadoAtual / 60) + "h",
      faixa: faixas.horasEstado,
      formatarFaixa: function (valor) {
        return valor + "h";
      },
      variacao: montarVariacao(
        minutosEstadoAtual,
        minutosEstadoAnterior,
        "percentual",
      ),
      detalhe:
        detalheHoras + "; inclui tempo em aberto",
    },
    {
      rotulo: "Incidentes reincidentes",
      valor: taxaAtual === null ? "—" : Math.round(taxaAtual) + "%",
      faixa: faixas.reincidencia,
      formatarFaixa: function (valor) {
        return valor + "%";
      },
      variacao: montarVariacao(
        taxaAtual,
        taxaAnterior,
        "percentual",
      ),
      detalhe:
        atual.reincidentes +
        " de " +
        atual.total +
        " reincidiram em até 24 horas",
    },
  ];
  document.getElementById("gradeKpis").innerHTML = cartoes
    .map(function (cartao, posicao) {
      var classe = classeDoEstado(cartao.faixa.estado);
      var classeCartao =
        cartao.faixa.estado === "semBase"
          ? cartao.variacao.classe
          : classe;
      var idDica = "dicaFaixaKpi" + posicao;
      return (
        '<div class="cartaoKpi ' +
        classeCartao +
        '"><div class="kpiTopo"><div class="kpiRotulo">' +
        cartao.rotulo +
        '</div><span class="seloKpi ' +
        classe +
        '" tabindex="0" aria-describedby="' +
        idDica +
        '">' +
        TEXTO_SELO_KPI[cartao.faixa.estado] +
        '<span class="dicaInfo" id="' +
        idDica +
        '" role="tooltip">' +
        textoDaFaixa(cartao.faixa, cartao.formatarFaixa, dias) +
        "</span></span></div><div class=\"kpiValor\">" +
        cartao.valor +
        "</div>" +
        cartao.variacao.html +
        ' <span class="kpiComparacao">vs período anterior</span>' +
        '<div class="kpiDetalhe">' +
        cartao.detalhe +
        "</div></div>"
      );
    })
    .join("");
}
function renderizarTudo() {
  if (!dashboardCarregada) return;

  var filtros = lerFiltros();
  var janelaAtual = obterJanelaPeriodo(filtros.dias, 0);
  var janelaAnterior = obterJanelaPeriodo(filtros.dias, 1);
  var seloServidores = document.getElementById("seloServidores");
  seloServidores.textContent =
    quantidadeServidores +
    (quantidadeServidores === 1 ? " servidor" : " servidores");
  document.getElementById("subtituloPagina").textContent =
    nomeAeroportoAtual +
    " · " +
    formatarIntervaloDatas(janelaAtual.inicio, janelaAtual.fim) +
    " · comparado aos " +
    filtros.dias +
    " dias anteriores (" +
    formatarIntervaloDatas(janelaAnterior.inicio, janelaAnterior.fim) +
    ")";
  renderizarKpis(filtros.dias, filtros.severidade);
  desenharCartaDeControle(filtros.dias, filtros.severidade);
  desenharMapaDeCalor(filtros.dias, filtros.severidade);
  desenharGraficoDeTurnos(filtros.dias, filtros.severidade);
}
function renderizarTempoDesdeUltimaBusca() {
  document
    .querySelector(".statusAtualizacao")
    .classList.toggle("erro", Boolean(erroAtualizacao));

  if (ULTIMA_BUSCA_DADOS === null) {
    document.getElementById("tempoAtualizacao").textContent =
      requisicaoEmAndamento
        ? "Carregando dados..."
        : erroAtualizacao
          ? "Falha ao carregar dados"
          : "Aguardando carregamento";
    return;
  }

  var minutos = Math.floor(
    Math.max(0, Date.now() - ULTIMA_BUSCA_DADOS) / (60 * 1000),
  );
  var tempo;
  if (minutos < 1) {
    tempo = "menos de 1 minuto";
  } else if (minutos < 60) {
    tempo = minutos + (minutos === 1 ? " minuto" : " minutos");
  } else {
    var horas = Math.floor(minutos / 60);
    tempo = horas + (horas === 1 ? " hora" : " horas");
  }

  document.getElementById("tempoAtualizacao").textContent = erroAtualizacao
    ? "Falha ao atualizar · dados de " + tempo + " atrás"
    : requisicaoEmAndamento
      ? "Atualizando dados · última atualização há " + tempo
      : "Dashboard atualizada há " + tempo;
}

function criarErroDashboard(tipo) {
  var erro = new Error(tipo);
  erro.tipoDashboard = tipo;
  return erro;
}

function mostrarEstadoNosGraficos(mensagem, erro) {
  document.querySelectorAll(".cartaoGrafico").forEach(function (cartao) {
    var estadoGrafico = cartao.querySelector(
      ".mensagemGraficoIndisponivel",
    );
    if (!estadoGrafico) return;

    estadoGrafico.textContent = mensagem || "";
    estadoGrafico.hidden = !mensagem;
    cartao.classList.toggle("indisponivel", Boolean(mensagem));
    cartao.classList.toggle(
      "falhaDados",
      Boolean(mensagem) && Boolean(erro),
    );
  });
  document.getElementById("gradeKpis").hidden = !dashboardCarregada;
}

function normalizarRespostaAPI(resposta) {
  if (
    !resposta ||
    !Array.isArray(resposta.incidentes) ||
    !Array.isArray(resposta.servidores) ||
    !Number.isSafeInteger(resposta.atualizadoEm) ||
    !Number.isSafeInteger(resposta.totalServidores) ||
    resposta.totalServidores < 0 ||
    !Number.isSafeInteger(resposta.idAeroporto) ||
    resposta.idAeroporto <= 0 ||
    (resposta.nomeAeroporto !== null &&
      typeof resposta.nomeAeroporto !== "string")
  ) {
    throw criarErroDashboard("dados");
  }

  var idsServidores = new Set();
  var servidoresNormalizados = resposta.servidores.map(function (servidor) {
    if (
      !servidor ||
      !Number.isSafeInteger(servidor.idServidor) ||
      servidor.idServidor <= 0 ||
      typeof servidor.nomeServidor !== "string" ||
      !servidor.nomeServidor.trim() ||
      idsServidores.has(servidor.idServidor)
    ) {
      throw criarErroDashboard("dados");
    }

    idsServidores.add(servidor.idServidor);
    return {
      idServidor: servidor.idServidor,
      nomeServidor: servidor.nomeServidor,
    };
  });
  if (servidoresNormalizados.length !== resposta.totalServidores) {
    throw criarErroDashboard("dados");
  }

  var dadosNormalizados = resposta.incidentes.map(function (incidente) {
    if (
      !incidente ||
      !Number.isSafeInteger(incidente.idServidor) ||
      incidente.idServidor <= 0 ||
      !idsServidores.has(incidente.idServidor) ||
      !Number.isSafeInteger(incidente.dtInicio) ||
      (incidente.dtFim !== null &&
        (!Number.isSafeInteger(incidente.dtFim) ||
          incidente.dtFim < incidente.dtInicio)) ||
      !["atencao", "critico"].includes(incidente.severidade) ||
      !["ABERTO", "FECHADO"].includes(incidente.statusChamado) ||
      typeof incidente.reincidente !== "boolean"
    ) {
      throw criarErroDashboard("dados");
    }

    if (
      (incidente.statusChamado === "ABERTO" &&
        incidente.dtFim !== null) ||
      (incidente.statusChamado === "FECHADO" &&
        incidente.dtFim === null)
    ) {
      throw criarErroDashboard("dados");
    }

    var instanteFinal =
      incidente.dtFim === null
        ? resposta.atualizadoEm
        : incidente.dtFim;

    if (instanteFinal < incidente.dtInicio) {
      throw criarErroDashboard("dados");
    }

    return {
      idServidor: incidente.idServidor,
      inicio: new Date(incidente.dtInicio),
      duracaoMinutos: (instanteFinal - incidente.dtInicio) / 60000,
      severidade: incidente.severidade,
      statusChamado: incidente.statusChamado,
      reincidente: incidente.reincidente
    };
  });

  return {
    incidentes: dadosNormalizados,
    servidores: servidoresNormalizados,
    atualizadoEm: resposta.atualizadoEm,
    totalServidores: resposta.totalServidores,
    nomeAeroporto:
      resposta.nomeAeroporto ||
      "Aeroporto " + resposta.idAeroporto
  };
}

async function atualizarDadosDashboard() {
  if (requisicaoEmAndamento) return;
  requisicaoEmAndamento = true;
  var carregamento = document.getElementById("carregandoDashboard");
  var aviso = document.getElementById("erroDashboard");
  var mensagemErro = document.getElementById("mensagemErroDashboard");
  var botaoTentarNovamente = document.getElementById(
    "tentarNovamenteDashboard",
  );
  var controlador = new AbortController();
  var temporizador = setTimeout(function () {
    controlador.abort();
  }, TEMPO_LIMITE_CONSULTA);

  erroAtualizacao = null;
  aviso.hidden = true;
  carregamento.hidden = dashboardCarregada;
  if (!dashboardCarregada) {
    mostrarEstadoNosGraficos("Carregando os dados da dashboard...", false);
  }
  botaoTentarNovamente.disabled = true;
  document.getElementById("dashboardPrincipal").setAttribute(
    "aria-busy",
    "true",
  );
  renderizarTempoDesdeUltimaBusca();

  try {
    var resposta = await fetch("/respostaIncidentes/dados", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controlador.signal
    });
    var dadosAPI = await resposta.json().catch(function () {
      return null;
    });

    if (resposta.status === 401) {
      throw criarErroDashboard("sessao");
    }
    if (resposta.status === 403) {
      throw criarErroDashboard("acesso");
    }
    if (!resposta.ok) {
      throw criarErroDashboard("servico");
    }

    var dados = normalizarRespostaAPI(dadosAPI);
    incidentes = dados.incidentes;
    atualizarFiltroServidores(dados.servidores);
    DATA_FIM = new Date(dados.atualizadoEm);
    ULTIMA_BUSCA_DADOS = dados.atualizadoEm;
    quantidadeServidores = dados.totalServidores;
    nomeAeroportoAtual = dados.nomeAeroporto;
    dashboardCarregada = true;
    erroAtualizacao = null;
    carregamento.hidden = true;
    aviso.hidden = true;
    mostrarEstadoNosGraficos(null, false);
    renderizarTudo();
  } catch (erro) {
    erroAtualizacao = erro.tipoDashboard || erro.name;
    var acao = dashboardCarregada ? "atualizar" : "carregar";
    var mensagem;

    if (erro.tipoDashboard === "sessao") {
      mensagem = "Sua sessão expirou. Entre novamente para ver os dados.";
    } else if (erro.tipoDashboard === "acesso") {
      mensagem = "Você não tem permissão para visualizar estes dados.";
    } else if (erro.tipoDashboard === "dados") {
      mensagem =
        "Os dados recebidos não puderam ser processados. Tente novamente.";
    } else {
      mensagem = MENSAGEM_SERVICO_INDISPONIVEL;
    }

    mensagemErro.textContent =
      mensagem +
      (dashboardCarregada
        ? " Os dados da última atualização continuam exibidos."
        : "");
    if (!dashboardCarregada) {
      mostrarEstadoNosGraficos(mensagem, true);
    }
    carregamento.hidden = true;
    aviso.hidden = false;
    console.error("Falha ao " + acao + " dados da dashboard:", erro.name);
  } finally {
    clearTimeout(temporizador);
    requisicaoEmAndamento = false;
    botaoTentarNovamente.disabled = false;
    document.getElementById("dashboardPrincipal").setAttribute(
      "aria-busy",
      "false",
    );
    renderizarTempoDesdeUltimaBusca();
  }
}

document
  .getElementById("filtroPeriodo")
  .addEventListener("change", renderizarTudo);
document
  .getElementById("filtroSeveridade")
  .addEventListener("change", renderizarTudo);
document
  .getElementById("filtroServidor")
  .addEventListener("change", function () {
    idServidorSelecionado =
      this.value === "todos" ? null : Number(this.value);
    renderizarTudo();
  });
document
  .getElementById("tentarNovamenteDashboard")
  .addEventListener("click", atualizarDadosDashboard);
setInterval(renderizarTempoDesdeUltimaBusca, 60 * 1000);
setInterval(atualizarDadosDashboard, INTERVALO_ATUALIZACAO);
atualizarDadosDashboard();
