// ============================================================
// MONTECH — Análise Gerencial de Alertas
// Os dados abaixo são fictícios. Substitua a criação de dados
// pela resposta da API/nuvem quando integrar ao projeto real.
// ============================================================

const SERVIDORES = ["SPA", "SDV", "AIS"];
const COMPONENTES = ["CPU", "RAM", "Armazenamento"];

// Valores INTERNOS (iguais aos usados pelo backend/banco). Não renomear.
const TIPOS_ALERTA = ["Acompanhamento", "Progressivo", "Crítico"];

// Texto exibido ao usuário para cada tipo interno.
const ROTULOS_TIPO = {
  "Acompanhamento": "Atenção",
  "Progressivo": "Progressivo",
  "Crítico": "Crítico"
};

function rotuloTipo(tipo) {
  return ROTULOS_TIPO[tipo] || tipo;
}

const CORES_SERVIDORES = {
  SPA: "#c3a0ff",
  SDV: "#72d5f5",
  AIS: "#55d7b1"
};

const CORES_COMPONENTES = {
  "CPU": "#86c5ff",
  "RAM": "#72d5f5",
  "Armazenamento": "#c3a0ff"
};

let periodoSelecionado = 182;
let servidorSelecionado = "Todos";
let modoHistorico = "origem";

let graficoComponentes = null;
let graficoHistorico = null;

// ------------------------------------------------------------
// 0. ÍCONES (Lucide, inline — mesmo estilo dos ícones da sidebar)
// ------------------------------------------------------------

const ICONES = {
  servidor:
    '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
  history:
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  subir: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  descer: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
  igual: '<path d="M5 12h14"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'
};

function icone(nome) {
  return (
    '<svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
    `aria-hidden="true">${ICONES[nome] || ""}</svg>`
  );
}

// Preenche os ícones declarados no HTML com data-icone="nome".
function hidratarIcones() {
  document.querySelectorAll("[data-icone]").forEach((elemento) => {
    elemento.innerHTML = icone(elemento.dataset.icone);
  });
}

// ------------------------------------------------------------
// 1. LIMITES CONFIGURADOS (servidorcomponente) E CLASSIFICAÇÃO
// Cada item espelha um registro de servidorcomponente:
// servidor, componente, limiteAtencao e limiteCritico (em %).
//
// Dados de demonstração. Ao integrar, substitua o retorno desta
// função pelos registros reais vindos da API/banco; o restante da
// tela (classificação, legenda, filtros) já lê apenas este formato.
// ------------------------------------------------------------

function obterLimitesServidorComponente() {
  const limitesDemo = {
    "CPU": { limiteAtencao: 80, limiteCritico: 95 },
    "RAM": { limiteAtencao: 85, limiteCritico: 95 },
    "Armazenamento": { limiteAtencao: 85, limiteCritico: 95 }
  };

  const registros = [];

  SERVIDORES.forEach((servidor) => {
    COMPONENTES.forEach((componente) => {
      registros.push({
        servidor: servidor,
        componente: componente,
        limiteAtencao: limitesDemo[componente].limiteAtencao,
        limiteCritico: limitesDemo[componente].limiteCritico
      });
    });
  });

  return registros;
}

const limitesServidorComponente = obterLimitesServidorComponente();

function obterLimiteComponente(servidor, componente) {
  return limitesServidorComponente.find(
    (limite) => limite.servidor === servidor && limite.componente === componente
  ) || null;
}

function normalizarTipo(tipo) {
  if (!tipo) return null;
  const texto = String(tipo)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (texto === "progressivo") return "Progressivo";
  if (texto === "critico") return "Crítico";
  if (texto === "acompanhamento" || texto === "atencao") return "Acompanhamento";
  return null;
}

// Classifica um alerta entre Acompanhamento (Atenção), Progressivo e Crítico:
// - valorAnterior < limiteAtencao e limiteAtencao <= valorAtual < limiteCritico => Acompanhamento (Atenção)
// - valorAnterior < limiteAtencao e valorAtual >= limiteCritico => Crítico (direto)
// - limiteAtencao <= valorAnterior < limiteCritico e valorAtual >= limiteCritico => Progressivo
// Preserva registros históricos que já venham classificados sem leituras detalhadas.
function classificarAlerta(alerta) {
  const tipoExplicito = normalizarTipo(alerta.tipo);
  if (tipoExplicito === "Progressivo") return "Progressivo";

  const limiteConfigurado = obterLimiteComponente(alerta.servidor, alerta.componente);
  const limiteAtencao = alerta.limiteAtencao ?? limiteConfigurado?.limiteAtencao;
  const limiteCritico = alerta.limiteCritico ?? limiteConfigurado?.limiteCritico;

  const temLeituras =
    alerta.valorAnterior !== undefined &&
    alerta.valorAnterior !== null &&
    alerta.valorAtual !== undefined &&
    alerta.valorAtual !== null &&
    limiteAtencao !== undefined &&
    limiteAtencao !== null &&
    limiteCritico !== undefined &&
    limiteCritico !== null;

  if (temLeituras) {
    const anterior = Number(alerta.valorAnterior);
    const atual = Number(alerta.valorAtual);

    if (atual >= limiteCritico) {
      if (anterior >= limiteAtencao && anterior < limiteCritico) {
        return "Progressivo";
      }
      return "Crítico";
    }

    if (atual >= limiteAtencao) {
      return "Acompanhamento";
    }
  }

  const estadoAnterior = normalizarTipo(alerta.estadoAnterior);
  const estadoAtual = normalizarTipo(alerta.estadoAtual) || tipoExplicito;
  if (estadoAnterior === "Acompanhamento" && estadoAtual === "Crítico") {
    return "Progressivo";
  }

  return tipoExplicito || "Acompanhamento";
}

// Normaliza e processa lotes vindos de API ou de demonstração.
// Se os registros contiverem apenas `valor`/`percentualUso` sem `valorAnterior`,
// deriva a leitura anterior cronologicamente por servidor e componente.
function normalizarAlertas(listaBruta) {
  const copiaOrdenada = listaBruta
    .map((item, indiceOriginal) => ({
      ...item,
      indiceOriginal,
      data: item.data instanceof Date ? new Date(item.data) : new Date(item.data)
    }))
    .sort((a, b) => a.data - b.data || a.indiceOriginal - b.indiceOriginal);

  const ultimaLeitura = {};

  const processados = copiaOrdenada.map((item) => {
    const chaveRecurso = `${item.servidor}|${item.componente}`;
    const leituraAtual = item.valorAtual ?? item.percentualUso ?? item.valor ?? null;
    const leituraAnterior =
      item.valorAnterior !== undefined && item.valorAnterior !== null
        ? item.valorAnterior
        : ultimaLeitura[chaveRecurso] ?? null;

    if (leituraAtual !== null) {
      ultimaLeitura[chaveRecurso] = Number(leituraAtual);
    }

    const registroNormalizado = {
      ...item,
      valorAnterior: leituraAnterior !== null ? Number(leituraAnterior) : null,
      valorAtual: leituraAtual !== null ? Number(leituraAtual) : null
    };

    registroNormalizado.tipo = classificarAlerta(registroNormalizado);
    delete registroNormalizado.indiceOriginal;
    return registroNormalizado;
  });

  return processados;
}

// ------------------------------------------------------------
// 1.1 DADOS DE DEMONSTRAÇÃO
// Cada item representa uma ocorrência de alerta.
// Estrutura: data, servidor, componente, valorAnterior, valorAtual e tipo.
// ------------------------------------------------------------

const DIAS_BASE_DEMO = 364;

function gerarDadosDemonstrativos() {
  const alertasBrutos = [];
  const hoje = new Date();
  hoje.setHours(12, 0, 0, 0);

  // Gera um conjunto de dados para os últimos 364 dias com transições reais de uso.
  for (let dia = DIAS_BASE_DEMO - 1; dia >= 0; dia--) {
    const data = new Date(hoje);
    data.setDate(hoje.getDate() - dia);

    SERVIDORES.forEach((servidor, indiceServidor) => {
      COMPONENTES.forEach((componente, indiceComponente) => {
        const limite = obterLimiteComponente(servidor, componente) || {
          limiteAtencao: 80,
          limiteCritico: 95
        };

        // A fórmula cria quantidades variadas, mas repetíveis.
        const base = (dia * 7 + indiceServidor * 13 + indiceComponente * 19) % 11;
        let quantidade = base < 3 ? 0 : base < 7 ? 1 : base < 10 ? 2 : 3;

        // Pequenas diferenças entre os servidores.
        if (servidor === "SPA" && componente === "RAM") quantidade += 1;
        if (servidor === "SDV" && componente === "Armazenamento") quantidade += 1;
        if (servidor === "AIS" && componente === "CPU" && base % 3 === 0) quantidade += 1;

        for (let i = 0; i < quantidade; i++) {
          const faixaAtencao = Math.max(1, limite.limiteCritico - limite.limiteAtencao - 1);
          const perfil = (base + i + indiceComponente + indiceServidor) % 6;
          const horario = new Date(data);
          horario.setHours(8 + ((i * 4 + indiceComponente) % 14), (base * 7 + i * 11) % 60, 0, 0);

          let valorAnterior;
          let valorAtual;

          if (perfil === 0) {
            // Salto direto abaixo de atenção para crítico -> Crítico
            valorAnterior = limite.limiteAtencao - 6 - ((base + i) % 7);
            valorAtual = Math.min(100, limite.limiteCritico + 1 + ((base + i) % 4));
          } else if (perfil === 1) {
            // Evolução de estado já em atenção para crítico -> Progressivo
            valorAnterior = limite.limiteAtencao + 1 + ((base + i) % faixaAtencao);
            valorAtual = Math.min(100, limite.limiteCritico + 1 + ((base + i) % 4));
          } else {
            // Entrada/permanência na faixa de atenção -> Atenção (Acompanhamento)
            valorAnterior = limite.limiteAtencao - 3 - ((base + i) % 6);
            valorAtual = limite.limiteAtencao + ((base + i) % faixaAtencao);
          }

          alertasBrutos.push({
            data: horario,
            servidor: servidor,
            componente: componente,
            valorAnterior: valorAnterior,
            valorAtual: valorAtual
          });
        }
      });
    });
  }

  return normalizarAlertas(alertasBrutos);
}

const alertas = gerarDadosDemonstrativos();

// Primeiro dia coberto pela base de dados. Serve para saber se o período
// anterior tem histórico suficiente para a comparação.
// Com a API real, use a data do registro mais antigo disponível.
const INICIO_BASE_DADOS = (() => {
  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  inicio.setDate(inicio.getDate() - (DIAS_BASE_DEMO - 1));
  return inicio;
})();

// ------------------------------------------------------------
// 2. FUNÇÕES DE DATA, FILTRO E AGRUPAMENTO
// ------------------------------------------------------------

function inicioDoDia(data) {
  const copia = new Date(data);
  copia.setHours(0, 0, 0, 0);
  return copia;
}

function fimDoDia(data) {
  const copia = new Date(data);
  copia.setHours(23, 59, 59, 999);
  return copia;
}

// Chave de dia no fuso local (evita deslocar o dia por causa do UTC).
function chaveDia(data) {
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  const dia = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${mes}-${dia}`;
}

// Janela de datas de um período.
// deslocamento 0 = período selecionado.
// deslocamento 1 = período imediatamente anterior, com a MESMA duração.
// Fonte única usada pelos filtros, pelos KPIs e pelas descrições.
function calcularJanela(dias, deslocamento = 0) {
  const fim = fimDoDia(new Date());
  fim.setDate(fim.getDate() - (deslocamento * dias));

  const inicio = new Date(fim);
  inicio.setDate(inicio.getDate() - dias + 1);

  return { inicio: inicioDoDia(inicio), fim: fim };
}

function obterAlertasDoPeriodo(dias, deslocamento = 0) {
  const { inicio, fim } = calcularJanela(dias, deslocamento);

  return alertas.filter((alerta) => {
    const dataValida = alerta.data >= inicio && alerta.data <= fim;
    const servidorValido =
      servidorSelecionado === "Todos" ||
      alerta.servidor === servidorSelecionado;

    return dataValida && servidorValido;
  });
}

function contarPor(lista, propriedade) {
  const resultado = {};

  lista.forEach((item) => {
    const chave = item[propriedade];
    resultado[chave] = (resultado[chave] || 0) + 1;
  });

  return resultado;
}

function contarTipos(lista) {
  return {
    acompanhamento: lista.filter((item) => item.tipo === "Acompanhamento").length,
    progressivo: lista.filter((item) => item.tipo === "Progressivo").length,
    critico: lista.filter((item) => item.tipo === "Crítico").length
  };
}

function obterDiasComAlertas(lista) {
  const dias = new Set();

  lista.forEach((alerta) => {
    dias.add(chaveDia(alerta.data));
  });

  return dias.size;
}

function obterNomeCurtoComponente(componente) {
  if (componente === "Armazenamento") return "Disco";
  return componente;
}

function obterTextoPeriodo(dias) {
  if (dias === 7) return "Últimos 7 dias";
  if (dias === 30) return "Últimos 30 dias";
  if (dias === 90) return "Últimos 90 dias";
  return "Últimos 6 meses";
}

function obterTextoServidor() {
  return servidorSelecionado === "Todos"
    ? "Todos os servidores"
    : `Servidor ${servidorSelecionado}`;
}

const formatadorNumero = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

function formatarNumero(valor) {
  return formatadorNumero.format(valor);
}

function formatarData(data) {
  return data.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

function formatarIntervalo(janela) {
  return `${formatarData(janela.inicio)} a ${formatarData(janela.fim)}`;
}

function definirTexto(id, texto) {
  const elemento = document.getElementById(id);
  if (elemento) elemento.textContent = texto;
}

function lerCorCss(variavel, reserva) {
  const valor = getComputedStyle(document.documentElement)
    .getPropertyValue(variavel)
    .trim();
  return valor || reserva;
}

// ------------------------------------------------------------
// 3. ATUALIZAÇÃO DO CABEÇALHO E DOS INDICADORES (KPIs)
// ------------------------------------------------------------

function atualizarDescricao() {
  const textoPeriodo = obterTextoPeriodo(periodoSelecionado);
  const textoServidor = obterTextoServidor();

  const janelaAtual = calcularJanela(periodoSelecionado, 0);
  const janelaAnterior = calcularJanela(periodoSelecionado, 1);

  // Cabeçalho: período analisado e período anterior (datas reais).
  definirTexto("periodName", textoPeriodo);
  definirTexto("periodDescription", formatarIntervalo(janelaAtual));
  definirTexto("previousPeriodDescription", formatarIntervalo(janelaAnterior));

  definirTexto(
    "scopeChip",
    servidorSelecionado === "Todos"
      ? `${SERVIDORES.length} servidores`
      : `Servidor ${servidorSelecionado}`
  );

  // Gráficos.
  definirTexto(
    "componentDescription",
    `${textoServidor}, ${textoPeriodo.toLowerCase()}`
  );
}

function ajustarTendencia(tendencia, nomeIcone, texto) {
  const caixa = document.getElementById("daysTrend");
  caixa.dataset.trend = tendencia;
  document.getElementById("daysTrendIcon").innerHTML = nomeIcone ? icone(nomeIcone) : "";
  definirTexto("daysTrendText", texto);
}

function atualizarKpis(alertasAtuais, alertasAnteriores) {
  const janelaAnterior = calcularJanela(periodoSelecionado, 1);

  // O período anterior só é comparável se a base de dados o cobre por inteiro.
  const baseAnteriorCompleta = janelaAnterior.inicio >= INICIO_BASE_DADOS;

  const totalAtual = alertasAtuais.length;
  const totalAnterior = alertasAnteriores.length;

  // KPI 1: comparação com o período anterior de mesma duração.
  let variacao = null;

  if (baseAnteriorCompleta) {
    if (totalAnterior > 0) {
      variacao = ((totalAtual - totalAnterior) / totalAnterior) * 100;
    } else if (totalAtual === 0) {
      variacao = 0;
    }
  }

  const cartaoVariacao = document.getElementById("kpiComparison");
  const valorVariacao = document.getElementById("comparisonValue");

  if (variacao === null) {
    valorVariacao.textContent = "—";
    valorVariacao.className = "kpi-value";
    definirTexto(
      "comparisonUnit",
      baseAnteriorCompleta ? "período anterior sem registros" : "sem dados do período anterior"
    );
    cartaoVariacao.dataset.tone = "neutral";
  } else {
    valorVariacao.textContent = `${variacao > 0 ? "+" : ""}${formatarNumero(variacao)}%`;
    valorVariacao.className = `kpi-value ${variacao > 0 ? "negative" : variacao < 0 ? "positive" : ""}`;
    definirTexto(
      "comparisonUnit",
      variacao > 0 ? "de aumento" : variacao < 0 ? "de redução" : "sem variação"
    );
    cartaoVariacao.dataset.tone = variacao > 0 ? "negative" : variacao < 0 ? "positive" : "neutral";
  }

  definirTexto("comparisonTitle", "Relação dos alertas ao período anterior");
  definirTexto("currentTotal", totalAtual);
  definirTexto("previousTotal", baseAnteriorCompleta ? totalAnterior : "—");

  // KPI 2: dias distintos com pelo menos um alerta, comparados ao período anterior.
  const diasAtuais = obterDiasComAlertas(alertasAtuais);
  const diasAnteriores = obterDiasComAlertas(alertasAnteriores);

  definirTexto("daysWithAlerts", diasAtuais);
  definirTexto("daysUnit", `de ${periodoSelecionado} dias`);

  const percentualDias = periodoSelecionado > 0
    ? Math.round((diasAtuais / periodoSelecionado) * 100)
    : 0;

  definirTexto("daysPercentage", `${percentualDias}%`);
  definirTexto("previousDays", baseAnteriorCompleta ? diasAnteriores : "—");

  const cartaoDias = document.getElementById("kpiDays");
  let tomDias = "neutral";

  if (!baseAnteriorCompleta) {
    ajustarTendencia("none", "info", "Sem dados suficientes do período anterior");
  } else if (diasAtuais === diasAnteriores) {
    ajustarTendencia("flat", "igual", "Sem alteração em relação ao período anterior");
  } else if (diasAnteriores === 0) {
    // Evita divisão por zero e percentuais sem sentido.
    ajustarTendencia("none", "info", "Período anterior sem dias com alertas");
  } else {
    const variacaoDias = ((diasAtuais - diasAnteriores) / diasAnteriores) * 100;
    const aumentou = variacaoDias > 0;

    tomDias = aumentou ? "negative" : "positive";
    ajustarTendencia(
      aumentou ? "up" : "down",
      aumentou ? "subir" : "descer",
      `${formatarNumero(Math.abs(variacaoDias))}% em relação ao período anterior`
    );
  }

  cartaoDias.dataset.tone = tomDias;

  // KPI 3 e KPI 4 mudam de significado conforme o filtro de servidor.
  if (servidorSelecionado === "Todos") {
    atualizarKpiTodosServidores(alertasAtuais);
  } else {
    atualizarKpiServidorIndividual(alertasAtuais);
  }
}

// Agrupa as ocorrências por componente (e por servidor, quando "Todos")
// e ordena pelo total. Usado pelo ranking e pelo KPI do principal componente.
function agruparComponentes(lista) {
  const agrupados = {};

  lista.forEach((alerta) => {
    const chave = servidorSelecionado === "Todos"
      ? `${alerta.componente}|${alerta.servidor}`
      : alerta.componente;

    if (!agrupados[chave]) {
      agrupados[chave] = {
        componente: alerta.componente,
        servidor: alerta.servidor,
        total: 0,
        acompanhamento: 0,
        progressivo: 0,
        critico: 0
      };
    }

    agrupados[chave].total++;

    if (alerta.tipo === "Crítico") agrupados[chave].critico++;
    else if (alerta.tipo === "Progressivo") agrupados[chave].progressivo++;
    else agrupados[chave].acompanhamento++;
  });

  return Object.values(agrupados)
    .sort((a, b) => b.total - a.total || b.critico - a.critico || b.progressivo - a.progressivo);
}

function definirServidorKpi(idIcone, nomeServidor) {
  const alvo = document.getElementById(idIcone);
  if (alvo) alvo.style.setProperty("--pill-color", CORES_SERVIDORES[nomeServidor] || "");
}

function atualizarKpiTodosServidores(lista) {
  const porServidor = contarPor(lista, "servidor");
  const servidorLider = SERVIDORES
    .map((servidor) => ({ nome: servidor, total: porServidor[servidor] || 0 }))
    .sort((a, b) => b.total - a.total)[0];

  const alertasServidor = lista.filter((item) => item.servidor === servidorLider.nome);
  const tiposServidor = contarTipos(alertasServidor);

  definirTexto("leaderTitle", "Servidor com mais alertas");
  document.getElementById("leaderIcon").innerHTML = icone("servidor");
  definirTexto("leaderValue", servidorLider.nome);
  document.getElementById("leaderValue").style.color = CORES_SERVIDORES[servidorLider.nome];
  definirTexto("leaderCritical", tiposServidor.critico);
  definirTexto("leaderProgressive", tiposServidor.progressivo);
  definirTexto("leaderWarning", tiposServidor.acompanhamento);
  definirTexto("leaderTotal", servidorLider.total);

  // Principal componente = primeiro do ranking (componente + servidor).
  const principal = agruparComponentes(lista)[0];

  definirTexto("mainComponentTitle", "Principal componente gerador de alertas");

  if (principal) {
    definirTexto("mainComponentName", obterNomeCurtoComponente(principal.componente));
    definirTexto("mainComponentServer", `Servidor ${principal.servidor}`);
    definirServidorKpi("mainComponentPill", principal.servidor);
    definirTexto("mainComponentValue", principal.total);
    definirTexto("mainComponentCritical", principal.critico);
    definirTexto("mainComponentProgressive", principal.progressivo);
    definirTexto("mainComponentWarning", principal.acompanhamento);
  } else {
    definirTexto("mainComponentName", "—");
    definirTexto("mainComponentServer", "—");
    definirServidorKpi("mainComponentPill", "");
    definirTexto("mainComponentValue", 0);
    definirTexto("mainComponentCritical", 0);
    definirTexto("mainComponentProgressive", 0);
    definirTexto("mainComponentWarning", 0);
  }
}

function atualizarKpiServidorIndividual(lista) {
  const porComponente = contarPor(lista, "componente");
  const componenteLider = COMPONENTES
    .map((componente) => ({ nome: componente, total: porComponente[componente] || 0 }))
    .sort((a, b) => b.total - a.total)[0];

  const alertasComponente = lista.filter(
    (item) => item.componente === componenteLider.nome
  );
  const tiposComponente = contarTipos(alertasComponente);

  definirTexto("leaderTitle", "Componente com mais alertas");
  document.getElementById("leaderIcon").innerHTML = icone("servidor");
  definirTexto("leaderValue", obterNomeCurtoComponente(componenteLider.nome));
  document.getElementById("leaderValue").style.color = "";
  definirTexto("leaderCritical", tiposComponente.critico);
  definirTexto("leaderProgressive", tiposComponente.progressivo);
  definirTexto("leaderWarning", tiposComponente.acompanhamento);
  definirTexto("leaderTotal", componenteLider.total);

  // Com um servidor filtrado, o componente líder já está no KPI anterior;
  // este card mostra o tipo de alerta predominante entre as três categorias.
  const tipos = contarTipos(lista);
  const tipoMaisFrequente = lista.length === 0
    ? null
    : [
      { tipo: "Crítico", total: tipos.critico },
      { tipo: "Progressivo", total: tipos.progressivo },
      { tipo: "Acompanhamento", total: tipos.acompanhamento }
    ].sort((a, b) => b.total - a.total)[0].tipo;

  definirTexto("mainComponentTitle", "Tipo de alerta predominante");
  definirTexto("mainComponentName", tipoMaisFrequente ? rotuloTipo(tipoMaisFrequente) : "—");
  definirTexto("mainComponentServer", `Servidor ${servidorSelecionado}`);
  definirServidorKpi("mainComponentPill", servidorSelecionado);
  definirTexto("mainComponentValue", lista.length);
  definirTexto("mainComponentCritical", tipos.critico);
  definirTexto("mainComponentProgressive", tipos.progressivo);
  definirTexto("mainComponentWarning", tipos.acompanhamento);
}

// ------------------------------------------------------------
// 4. RANKING DOS TRÊS COMPONENTES COM MAIS ALERTAS
// ------------------------------------------------------------

function atualizarRanking(lista) {
  const ranking = agruparComponentes(lista).slice(0, 3);

  const container = document.getElementById("rankingList");
  container.innerHTML = "";

  ranking.forEach((item, indice) => {
    const cartao = document.createElement("article");
    cartao.className = "ranking-item";

    const corServidor = CORES_SERVIDORES[item.servidor] || "";

    cartao.innerHTML = `
      <span class="ranking-position">0${indice + 1}</span>
      <div class="ranking-name">
        <strong>${obterNomeCurtoComponente(item.componente)}</strong>
        <span class="server-meta" style="--pill-color: ${corServidor}">
          ${icone("servidor")}Servidor ${item.servidor}
        </span>
      </div>
      <div class="ranking-count">
        <strong>${item.total}</strong>
        <span>${item.total === 1 ? "ocorrência" : "ocorrências"}</span>
      </div>
      <div class="ranking-types">
        <span class="type-pill warning">${rotuloTipo("Acompanhamento")} <b>${item.acompanhamento}</b></span>
        <span class="type-pill progressive">${rotuloTipo("Progressivo")} <b>${item.progressivo}</b></span>
        <span class="type-pill critical">${rotuloTipo("Crítico")} <b>${item.critico}</b></span>
      </div>
    `;

    container.appendChild(cartao);
  });

  if (ranking.length === 0) {
    container.innerHTML = '<p class="empty-message">Nenhum alerta encontrado para os filtros selecionados.</p>';
  }

  definirTexto(
    "rankingContext",
    servidorSelecionado === "Todos"
      ? "Componente e servidor"
      : `Componentes do ${servidorSelecionado}`
  );
}

// ------------------------------------------------------------
// 5. GRÁFICO DE ALERTAS POR COMPONENTE (BARRAS EMPILHADAS)
// ------------------------------------------------------------

function graficosDisponiveis() {
  if (typeof Chart === "undefined") {
    console.error("Chart.js não foi carregado; os gráficos não serão exibidos.");
    return false;
  }

  Chart.defaults.font.family = '"Inter", Arial, sans-serif';
  return true;
}

function atualizarGraficoComponentes(lista) {
  const acompanhamento = [];
  const progressivo = [];
  const criticos = [];

  COMPONENTES.forEach((componente) => {
    const alertasComponente = lista.filter(
      (item) => item.componente === componente
    );

    acompanhamento.push(
      alertasComponente.filter((item) => item.tipo === "Acompanhamento").length
    );

    progressivo.push(
      alertasComponente.filter((item) => item.tipo === "Progressivo").length
    );

    criticos.push(
      alertasComponente.filter((item) => item.tipo === "Crítico").length
    );
  });

  const totalAcompanhamento = acompanhamento.reduce((soma, valor) => soma + valor, 0);
  const totalProgressivo = progressivo.reduce((soma, valor) => soma + valor, 0);
  const totalCriticos = criticos.reduce((soma, valor) => soma + valor, 0);

  definirTexto("componentTotal", lista.length);
  definirTexto("warningLegend", totalAcompanhamento);
  definirTexto("progressiveLegend", totalProgressivo);
  definirTexto("criticalLegend", totalCriticos);

  if (!graficosDisponiveis()) return;

  const contexto = document.getElementById("componentChart").getContext("2d");

  if (graficoComponentes) {
    graficoComponentes.destroy();
  }

  graficoComponentes = new Chart(contexto, {
    type: "bar",
    data: {
      labels: ["CPU", "RAM", "Armazenamento"],
      datasets: [
        {
          label: rotuloTipo("Acompanhamento"),
          data: acompanhamento,
          backgroundColor: lerCorCss("--warning", "#ffcd71"),
          borderRadius: 4,
          borderSkipped: false,
          maxBarThickness: 40
        },
        {
          label: rotuloTipo("Progressivo"),
          data: progressivo,
          backgroundColor: lerCorCss("--progressive", "#ff934f"),
          borderRadius: 4,
          borderSkipped: false,
          maxBarThickness: 40
        },
        {
          label: rotuloTipo("Crítico"),
          data: criticos,
          backgroundColor: lerCorCss("--critical", "#ff6b7a"),
          borderRadius: 4,
          borderSkipped: false,
          maxBarThickness: 40
        }
      ]
    },
    options: {
      indexAxis: "y",
      maintainAspectRatio: false,
      responsive: true,
      interaction: {
        mode: "index",
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#071222",
          borderColor: "#334b68",
          borderWidth: 1,
          titleColor: "#edf3ff",
          bodyColor: "#c2d0e2",
          titleFont: { size: 13 },
          bodyFont: { size: 13 },
          padding: 10
        }
      },
      scales: {
        x: {
          stacked: true,
          beginAtZero: true,
          grid: { color: "rgba(125, 151, 181, 0.12)" },
          ticks: {
            color: "#9fb2cc",
            font: { size: 12 },
            precision: 0
          },
          border: { display: false }
        },
        y: {
          stacked: true,
          grid: { display: false },
          ticks: {
            color: "#e4e9f4",
            font: { size: 14, weight: 600 }
          },
          border: { display: false }
        }
      }
    }
  });
}

// ------------------------------------------------------------
// 6. GRÁFICO DE EVOLUÇÃO HISTÓRICA
// Todos: uma linha por servidor.
// Servidor individual: uma linha por tipo de alerta/componente.
// ------------------------------------------------------------

function criarIntervalos(lista, dias) {
  const hoje = new Date();
  hoje.setHours(23, 59, 59, 999);

  const inicio = new Date(hoje);
  inicio.setDate(inicio.getDate() - dias + 1);
  inicio.setHours(0, 0, 0, 0);

  let quantidadeIntervalos;

  if (dias <= 7) quantidadeIntervalos = 7;
  else if (dias <= 30) quantidadeIntervalos = 6;
  else if (dias <= 90) quantidadeIntervalos = 3;
  else quantidadeIntervalos = 6;

  const tamanhoIntervalo = dias / quantidadeIntervalos;
  const intervalos = [];

  for (let i = 0; i < quantidadeIntervalos; i++) {
    const dataInicio = new Date(inicio);
    dataInicio.setDate(inicio.getDate() + Math.floor(i * tamanhoIntervalo));

    const dataFim = new Date(inicio);
    dataFim.setDate(inicio.getDate() + Math.floor((i + 1) * tamanhoIntervalo) - 1);

    intervalos.push({
      inicio: dataInicio,
      fim: dataFim,
      rotulo: formatarRotuloIntervalo(dataInicio, dias)
    });
  }

  return intervalos;
}

function formatarRotuloIntervalo(data, dias) {
  if (dias > 90) {
    return data.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  }

  if (dias > 7) {
    return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  }

  return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

function contarAlertasNoIntervalo(lista, inicio, fim) {
  return lista.filter((alerta) =>
    alerta.data >= inicio && alerta.data <= fim
  ).length;
}

function atualizarLegendaHistorico() {
  const legenda = document.getElementById("historyLegend");

  if (modoHistorico === "categoria") {
    legenda.innerHTML = `
      <span><i class="legend-line warning"></i> Atenção</span>
      <span><i class="legend-line progressive"></i> Progressivo</span>
      <span><i class="legend-line critical"></i> Crítico</span>
    `;

    definirTexto(
      "historyDescription",
      `Evolução dos alertas por classificação em ${obterTextoServidor().toLowerCase()}.`
    );
    return;
  }

  if (servidorSelecionado === "Todos") {
    legenda.innerHTML = `
      <span><i class="legend-line spa"></i> SPA</span>
      <span><i class="legend-line sdv"></i> SDV</span>
      <span><i class="legend-line ais"></i> AIS</span>
    `;

    definirTexto(
      "historyDescription",
      "Comparação da quantidade de alertas gerados por servidor."
    );
  } else {
    legenda.innerHTML = `
      <span><i class="legend-line spa"></i> CPU</span>
      <span><i class="legend-line sdv"></i> RAM</span>
      <span><i class="legend-line ais"></i> Disco</span>
    `;

    definirTexto(
      "historyDescription",
      `Evolução dos alertas por componente do servidor ${servidorSelecionado}.`
    );
  }
}

function atualizarGraficoHistorico(lista) {
  const intervalos = criarIntervalos(lista, periodoSelecionado);
  const labels = intervalos.map((intervalo) => intervalo.rotulo);
  const datasets = [];

  if (modoHistorico === "categoria") {
    const coresPorTipo = {
      "Acompanhamento": lerCorCss("--warning", "#ffcd71"),
      "Progressivo": lerCorCss("--progressive", "#ff934f"),
      "Crítico": lerCorCss("--critical", "#ff6b7a")
    };

    TIPOS_ALERTA.forEach((tipo) => {
      const dados = intervalos.map((intervalo) => {
        const alertasTipo = lista.filter((alerta) => alerta.tipo === tipo);

        return contarAlertasNoIntervalo(
          alertasTipo,
          intervalo.inicio,
          intervalo.fim
        );
      });

      datasets.push({
        label: rotuloTipo(tipo),
        data: dados,
        borderColor: coresPorTipo[tipo],
        backgroundColor: coresPorTipo[tipo],
        tension: 0.25,
        borderWidth: 2.5,
        pointRadius: 3,
        pointHoverRadius: 6
      });
    });
  } else if (servidorSelecionado === "Todos") {
    SERVIDORES.forEach((servidor) => {
      const dados = intervalos.map((intervalo) => {
        const alertasServidor = lista.filter(
          (alerta) => alerta.servidor === servidor
        );

        return contarAlertasNoIntervalo(
          alertasServidor,
          intervalo.inicio,
          intervalo.fim
        );
      });

      datasets.push({
        label: servidor,
        data: dados,
        borderColor: CORES_SERVIDORES[servidor],
        backgroundColor: CORES_SERVIDORES[servidor],
        tension: 0.25,
        borderWidth: 2.5,
        pointRadius: 3,
        pointHoverRadius: 6
      });
    });
  } else {
    const cores = ["#c3a0ff", "#72d5f5", "#55d7b1", "#f0c766"];

    COMPONENTES.forEach((componente, indice) => {
      const dados = intervalos.map((intervalo) => {
        const alertasComponente = lista.filter(
          (alerta) => alerta.componente === componente
        );

        return contarAlertasNoIntervalo(
          alertasComponente,
          intervalo.inicio,
          intervalo.fim
        );
      });

      datasets.push({
        label: obterNomeCurtoComponente(componente),
        data: dados,
        borderColor: cores[indice],
        backgroundColor: cores[indice],
        tension: 0.25,
        borderWidth: 2.5,
        pointRadius: 3,
        pointHoverRadius: 6
      });
    });
  }

  atualizarLegendaHistorico();

  if (!graficosDisponiveis()) return;

  const contexto = document.getElementById("historyChart").getContext("2d");

  if (graficoHistorico) {
    graficoHistorico.destroy();
  }

  graficoHistorico = new Chart(contexto, {
    type: "line",
    data: {
      labels: labels,
      datasets: datasets
    },
    options: {
      maintainAspectRatio: false,
      responsive: true,
      interaction: {
        mode: "index",
        intersect: false
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: "#071222",
          borderColor: "#334b68",
          borderWidth: 1,
          titleColor: "#edf3ff",
          bodyColor: "#c2d0e2",
          titleFont: { size: 13 },
          bodyFont: { size: 13 },
          padding: 10
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: "#9fb2cc",
            font: { size: 12 }
          },
          border: { color: "rgba(125, 151, 181, 0.2)" }
        },
        y: {
          beginAtZero: true,
          grid: { color: "rgba(125, 151, 181, 0.15)" },
          ticks: {
            color: "#9fb2cc",
            font: { size: 12 },
            precision: 0
          },
          border: { display: false }
        }
      }
    }
  });
}

// ------------------------------------------------------------
// 6.1 LEGENDA DOS LIMITES DE ALERTA (por servidor e componente)
// Lê limiteAtencao e limiteCritico de cada registro de
// servidorcomponente. Nenhum percentual é fixo no HTML.
// ------------------------------------------------------------

function atualizarLegendaLimites() {
  const grade = document.getElementById("limitsGrid");
  const servidores = servidorSelecionado === "Todos" ? SERVIDORES : [servidorSelecionado];

  definirTexto("limitsContext", obterTextoServidor());

  grade.innerHTML = servidores.map((servidor) => {
    const cor = CORES_SERVIDORES[servidor] || "";

    const linhas = COMPONENTES
      .map((componente) => limitesServidorComponente.find(
        (limite) => limite.servidor === servidor && limite.componente === componente
      ))
      .filter(Boolean)
      .map((limite) => `
        <div class="limit-row">
          <span class="limit-component">${limite.componente}</span>
          <div class="limit-types">
            <span class="limit-chip warning">${rotuloTipo("Acompanhamento")} <b>${limite.limiteAtencao}%</b></span>
            <span class="limit-chip progressive">${rotuloTipo("Progressivo")} <b>${limite.limiteAtencao}% → ${limite.limiteCritico}%</b></span>
            <span class="limit-chip critical">${rotuloTipo("Crítico")} <b>${limite.limiteCritico}%</b></span>
          </div>
        </div>
      `)
      .join("");

    return `
      <div class="limits-server" style="--pill-color: ${cor}">
        <h4 class="limits-server-title">${icone("servidor")}Servidor ${servidor}</h4>
        ${linhas || '<p class="empty-message">Sem limites configurados para este servidor.</p>'}
      </div>
    `;
  }).join("");
}

// ------------------------------------------------------------
// 7. FUNÇÃO PRINCIPAL: ATUALIZA TODA A DASHBOARD
// ------------------------------------------------------------

function atualizarDashboard() {
  const alertasAtuais = obterAlertasDoPeriodo(periodoSelecionado, 0);
  const alertasAnteriores = obterAlertasDoPeriodo(periodoSelecionado, 1);

  atualizarDescricao();
  atualizarKpis(alertasAtuais, alertasAnteriores);
  atualizarRanking(alertasAtuais);
  atualizarGraficoComponentes(alertasAtuais);
  atualizarGraficoHistorico(alertasAtuais);
  atualizarLegendaLimites();
}

function configurarLegendaClassificacoes() {
  const itens = document.querySelectorAll(".classification-item");
  const tooltip = document.getElementById("classificationTooltip");
  const titulo = document.getElementById("classificationTooltipTitle");
  const texto = document.getElementById("classificationTooltipText");

  if (!itens.length || !tooltip || !titulo || !texto) return;

  let timerFechamento = null;
  let itemAtual = null;
  let origemToque = false;
  let ponteiroNoTooltip = false;

  function estaAberto() {
    return tooltip.classList.contains("is-open");
  }

  function cancelarFechamento() {
    if (timerFechamento !== null) {
      clearTimeout(timerFechamento);
      timerFechamento = null;
    }
  }

  function posicionarTooltip() {
    if (!estaAberto() || !itemAtual) return;

    const margem = 8;
    const espaco = 8;
    const areaItem = itemAtual.getBoundingClientRect();
    const largura = tooltip.offsetWidth;
    const altura = tooltip.offsetHeight;

    let esquerda = areaItem.left + areaItem.width / 2 - largura / 2;
    esquerda = Math.max(margem, Math.min(esquerda, window.innerWidth - largura - margem));

    let topo = areaItem.bottom + espaco;

    if (topo + altura > window.innerHeight - margem && areaItem.top - espaco - altura >= margem) {
      topo = areaItem.top - espaco - altura;
    }

    topo = Math.max(margem, Math.min(topo, window.innerHeight - altura - margem));

    tooltip.style.left = `${esquerda}px`;
    tooltip.style.top = `${topo}px`;
  }

  function abrirTooltip(item) {
    cancelarFechamento();

    itemAtual = item;
    titulo.textContent = item.dataset.name;
    texto.textContent = item.dataset.description;
    tooltip.dataset.tone = item.dataset.tone;
    tooltip.classList.add("is-open");
    tooltip.setAttribute("aria-hidden", "false");
    posicionarTooltip();
  }

  function fecharTooltip() {
    cancelarFechamento();

    if (!estaAberto()) return;

    tooltip.classList.remove("is-open");
    tooltip.setAttribute("aria-hidden", "true");
    itemAtual = null;
  }

  function agendarFechamento() {
    cancelarFechamento();

    timerFechamento = setTimeout(() => {
      timerFechamento = null;
      fecharTooltip();
    }, 140);
  }

  itens.forEach((item) => {
    item.addEventListener("pointerdown", (event) => {
      origemToque = event.pointerType === "touch";
    });

    item.addEventListener("keydown", () => {
      origemToque = false;
    });

    item.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "touch") return;
      abrirTooltip(item);
    });

    item.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "touch") return;
      agendarFechamento();
    });

    item.addEventListener("focus", () => {
      if (!origemToque) abrirTooltip(item);
    });

    item.addEventListener("blur", () => {
      if (!ponteiroNoTooltip) agendarFechamento();
    });

    item.addEventListener("click", (event) => {
      event.stopPropagation();

      if (event.detail === 0 && !origemToque) return;

      if (origemToque) {
        if (estaAberto() && itemAtual === item) {
          fecharTooltip();
        } else {
          abrirTooltip(item);
        }
        return;
      }

      abrirTooltip(item);
    });
  });

  tooltip.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    ponteiroNoTooltip = true;
    cancelarFechamento();
  });

  tooltip.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    ponteiroNoTooltip = false;
    agendarFechamento();
  });

  tooltip.addEventListener("pointerdown", cancelarFechamento);
  tooltip.addEventListener("click", (event) => {
    event.stopPropagation();
    cancelarFechamento();
  });

  document.addEventListener("click", () => {
    if (!estaAberto()) return;
    fecharTooltip();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !estaAberto()) return;
    fecharTooltip();
  });

  window.addEventListener("resize", posicionarTooltip);
  window.addEventListener("scroll", posicionarTooltip, true);
}

// ------------------------------------------------------------
// 8. EVENTOS DOS FILTROS
// ------------------------------------------------------------

function configurarFiltros() {
  const botoesPeriodo = document.querySelectorAll("#periodFilters .segment");
  const botoesServidor = document.querySelectorAll("#serverFilters .segment");
  const botoesModoHistorico = document.querySelectorAll("#historyModeFilters .segment");

  botoesPeriodo.forEach((botao) => {
    botao.addEventListener("click", () => {
      periodoSelecionado = Number(botao.dataset.days);

      botoesPeriodo.forEach((item) => item.classList.remove("active"));
      botao.classList.add("active");

      atualizarDashboard();
    });
  });

  botoesServidor.forEach((botao) => {
    botao.addEventListener("click", () => {
      servidorSelecionado = botao.dataset.server;

      botoesServidor.forEach((item) => item.classList.remove("active"));
      botao.classList.add("active");

      atualizarDashboard();
    });
  });

  botoesModoHistorico.forEach((botao) => {
    botao.addEventListener("click", () => {
      modoHistorico = botao.dataset.mode;

      botoesModoHistorico.forEach((item) => item.classList.remove("active"));
      botao.classList.add("active");

      const alertasAtuais = obterAlertasDoPeriodo(periodoSelecionado, 0);
      atualizarGraficoHistorico(alertasAtuais);
    });
  });
}

// ------------------------------------------------------------
// 9. INICIALIZAÇÃO
// ------------------------------------------------------------

function iniciarDashboard() {
  hidratarIcones();
  configurarLegendaClassificacoes();
  configurarFiltros();
  atualizarDashboard();
}

document.addEventListener("DOMContentLoaded", iniciarDashboard);