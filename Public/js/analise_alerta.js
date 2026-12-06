// ============================================================
// MONTECH — Análise Gerencial de Alertas
// ============================================================

let SERVIDORES = [];
const COMPONENTES = ["CPU", "RAM", "Disco"];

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

const PALETA_SERVIDORES = ["#c3a0ff", "#72d5f5", "#55d7b1", "#f0c766", "#ff934f"];
let CORES_SERVIDORES = {};

let periodoSelecionado = 7;
let servidorSelecionado = "Todos";
let modoHistorico = "origem";
let alertas = [];
let historicoDias = 0;
let dashboardCarregada = false;

let graficoComponentes = null;
let graficoHistorico = null;
const INTERVALO_ATUALIZACAO = 15 * 60 * 1000;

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
// 1. NORMALIZAÇÃO DOS DADOS RECEBIDOS PELA API
//
// ------------------------------------------------------------

// ------------------------------------------------------------
// 2. FUNÇÕES DE DATA, FILTRO E AGRUPAMENTO
// ------------------------------------------------------------

function mapearAlertasApi(lista) {
  if (!Array.isArray(lista)) {
    throw new Error("A API retornou uma lista de alertas inválida.");
  }

  return lista.map((item) => {
    const data = new Date(item.data);
    const nomeServidor = item.servidor?.nomeServidor;

    if (
      Number.isNaN(data.getTime()) ||
      typeof nomeServidor !== "string" ||
      !TIPOS_ALERTA.includes(item.tipo)
    ) {
      throw new Error("A API retornou um alerta com campos inválidos.");
    }

    return {
      data,
      servidor: nomeServidor,
      componente: COMPONENTES.includes(item.componente) ? item.componente : null,
      tipo: item.tipo,
      limiteAtencao: item.limiteAtencao,
      limiteCritico: item.limiteCritico,
      unidadeMedida: item.unidadeMedida
    };
  }).sort((a, b) => a.data - b.data);
}

function escaparHtml(valor) {
  return String(valor).replace(/[&<>"']/g, (caractere) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[caractere]);
}

function atualizarCoresServidores() {
  CORES_SERVIDORES = Object.fromEntries(
    SERVIDORES.map((servidor, indice) => [
      servidor,
      PALETA_SERVIDORES[indice % PALETA_SERVIDORES.length]
    ])
  );
}

function renderizarFiltrosServidores() {
  const container = document.getElementById("serverFilters");
  container.replaceChildren();

  ["Todos", ...SERVIDORES].forEach((servidor, indice) => {
    const botao = document.createElement("button");
    botao.className = `segment${servidor === servidorSelecionado ? " active" : ""}`;
    botao.type = "button";
    botao.dataset.server = servidor;
    botao.textContent = servidor;
    container.appendChild(botao);
  });
}

function obterLimitesDosAlertas(lista) {
  const limites = new Map();

  lista.forEach((alerta) => {
    if (
      !alerta.componente ||
      !Number.isFinite(alerta.limiteAtencao) ||
      !Number.isFinite(alerta.limiteCritico)
    ) {
      return;
    }

    const chave = [
      alerta.servidor,
      alerta.componente,
      alerta.limiteAtencao,
      alerta.limiteCritico,
      alerta.unidadeMedida || ""
    ].join("|");
    limites.set(chave, {
      servidor: alerta.servidor,
      componente: alerta.componente,
      limiteAtencao: alerta.limiteAtencao,
      limiteCritico: alerta.limiteCritico,
      unidadeMedida: alerta.unidadeMedida
    });
  });

  return Array.from(limites.values());
}

const ORDEM_METRICAS_LIMITES = [
  ["RAM", "porcentagem"],
  ["RAM", "processos"],
  ["CPU", "porcentagem"],
  ["CPU", "celsius"],
  ["Disco", "porcentagem"]
];

const ORDEM_CATEGORIAS_LIMITES = ["RAM", "CPU", "Disco"];

function normalizarUnidadeLimite(unidade) {
  if (typeof unidade !== "string") return "";

  const normalizada = unidade.trim().toLocaleLowerCase("pt-BR");
  if (normalizada === "%") return "porcentagem";
  if (normalizada === "°c") return "celsius";
  return normalizada;
}

function ordenarLimites(limites) {
  return [...limites].sort((a, b) => {
    const unidadeA = normalizarUnidadeLimite(a.unidadeMedida);
    const unidadeB = normalizarUnidadeLimite(b.unidadeMedida);
    const ordemA = ORDEM_METRICAS_LIMITES.findIndex(
      ([componente, unidade]) =>
        componente === a.componente && unidade === unidadeA
    );
    const ordemB = ORDEM_METRICAS_LIMITES.findIndex(
      ([componente, unidade]) =>
        componente === b.componente && unidade === unidadeB
    );

    if (ordemA !== ordemB) {
      if (ordemA === -1) return 1;
      if (ordemB === -1) return -1;
      return ordemA - ordemB;
    }

    const categoriaA = ORDEM_CATEGORIAS_LIMITES.indexOf(a.componente);
    const categoriaB = ORDEM_CATEGORIAS_LIMITES.indexOf(b.componente);
    if (categoriaA !== categoriaB) return categoriaA - categoriaB;

    const unidadeCompare = unidadeA.localeCompare(unidadeB);
    if (unidadeCompare !== 0) return unidadeCompare;

    return (
      a.limiteAtencao - b.limiteAtencao ||
      a.limiteCritico - b.limiteCritico
    );
  });
}

function formatarValorLimite(valor, unidadeMedida) {
  const numero = formatarNumero(valor);
  const unidade = normalizarUnidadeLimite(unidadeMedida);
  const unidadeOriginal = typeof unidadeMedida === "string"
    ? unidadeMedida.trim()
    : "";

  if (unidade === "porcentagem") return `${numero}&nbsp;%`;
  if (unidade === "celsius") return `${numero}°C`;
  if (unidade === "processos") return `${numero} processos`;
  if (!unidade) return numero;

  return `${numero} ${escaparHtml(unidadeOriginal)}`;
}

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
function calcularJanela(dias, deslocamento = 0, referencia = new Date()) {
  const fim = fimDoDia(referencia);
  fim.setDate(fim.getDate() - (deslocamento * dias));

  const inicio = new Date(fim);
  inicio.setDate(inicio.getDate() - dias + 1);

  return { inicio: inicioDoDia(inicio), fim: fim };
}

function obterAlertasDoPeriodo(dias, deslocamento = 0, referencia = new Date()) {
  const { inicio, fim } = calcularJanela(dias, deslocamento, referencia);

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
  return componente;
}

function obterTextoPeriodo(dias) {
  if (dias === 7) return "Últimos 7 dias";
  if (dias === 15) return "Últimos 15 dias";
  if (dias === 30) return "Últimos 30 dias";
  return `Últimos ${dias} dias`;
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

function atualizarDescricao(referencia) {
  const textoPeriodo = obterTextoPeriodo(periodoSelecionado);
  const textoServidor = obterTextoServidor();

  const janelaAtual = calcularJanela(periodoSelecionado, 0, referencia);
  const janelaAnterior = calcularJanela(periodoSelecionado, 1, referencia);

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
  const baseAnteriorCompleta = periodoSelecionado * 2 <= historicoDias;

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
    if (!alerta.componente) return;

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

  if (!servidorLider || servidorLider.total === 0) {
    definirTexto("leaderTitle", "Servidor com mais alertas");
    definirTexto("leaderValue", "—");
    definirTexto("leaderTotal", "—");
    definirTexto("leaderWarning", "—");
    definirTexto("leaderProgressive", "—");
    definirTexto("leaderCritical", "—");
    document.getElementById("leaderValue").style.color = "";
    document.getElementById("mainComponentTitle").textContent =
      "Principal componente gerador de alertas";
    definirTexto("mainComponentName", "—");
    definirTexto("mainComponentServer", "—");
    definirServidorKpi("mainComponentPill", "");
    definirTexto("mainComponentValue", "—");
    definirTexto("mainComponentWarning", "—");
    definirTexto("mainComponentProgressive", "—");
    definirTexto("mainComponentCritical", "—");
    return;
  }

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
    definirTexto("mainComponentValue", "—");
    definirTexto("mainComponentCritical", "—");
    definirTexto("mainComponentProgressive", "—");
    definirTexto("mainComponentWarning", "—");
  }
}

function atualizarKpiServidorIndividual(lista) {
  if (lista.length === 0) {
    definirTexto("leaderTitle", "Componente com mais alertas");
    definirTexto("leaderValue", "—");
    definirTexto("leaderTotal", "—");
    definirTexto("leaderWarning", "—");
    definirTexto("leaderProgressive", "—");
    definirTexto("leaderCritical", "—");
    definirTexto("mainComponentTitle", "Tipo de alerta predominante");
    definirTexto("mainComponentName", "—");
    definirTexto("mainComponentServer", `Servidor ${servidorSelecionado}`);
    definirServidorKpi("mainComponentPill", servidorSelecionado);
    definirTexto("mainComponentValue", 0);
    definirTexto("mainComponentWarning", 0);
    definirTexto("mainComponentProgressive", 0);
    definirTexto("mainComponentCritical", 0);
    return;
  }

  const porComponente = contarPor(lista, "componente");
  const componenteLider = COMPONENTES
    .map((componente) => ({ nome: componente, total: porComponente[componente] || 0 }))
    .sort((a, b) => b.total - a.total)[0];

  definirTexto("leaderTitle", "Componente com mais alertas");
  document.getElementById("leaderIcon").innerHTML = icone("servidor");
  document.getElementById("leaderValue").style.color = "";
  if (componenteLider.total > 0) {
    const alertasComponente = lista.filter(
      (item) => item.componente === componenteLider.nome
    );
    const tiposComponente = contarTipos(alertasComponente);
    definirTexto("leaderValue", obterNomeCurtoComponente(componenteLider.nome));
    definirTexto("leaderCritical", tiposComponente.critico);
    definirTexto("leaderProgressive", tiposComponente.progressivo);
    definirTexto("leaderWarning", tiposComponente.acompanhamento);
    definirTexto("leaderTotal", componenteLider.total);
  } else {
    definirTexto("leaderValue", "—");
    definirTexto("leaderCritical", "—");
    definirTexto("leaderProgressive", "—");
    definirTexto("leaderWarning", "—");
    definirTexto("leaderTotal", "—");
  }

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
          ${icone("servidor")}Servidor ${escaparHtml(item.servidor)}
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
    container.innerHTML = `<p class="empty-message">${
      lista.some((alerta) => !alerta.componente)
        ? "Não há componentes classificáveis para os alertas deste período."
        : "Nenhum alerta encontrado para os filtros selecionados."
    }</p>`;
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
  const alertasClassificaveis = lista.filter((item) => item.componente);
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

  definirTexto("componentTotal", alertasClassificaveis.length);
  const semComponente = lista.length - alertasClassificaveis.length;
  definirTexto(
    "componentDescription",
    semComponente > 0
      ? `${obterTextoServidor()}, ${obterTextoPeriodo(periodoSelecionado).toLowerCase()}: ${semComponente} alerta(s) sem componente classificável.`
      : `${obterTextoServidor()}, ${obterTextoPeriodo(periodoSelecionado).toLowerCase()}`
  );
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
      labels: COMPONENTES,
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

function criarIntervalos(dias, referencia = new Date()) {
  const { inicio } = calcularJanela(dias, 0, referencia);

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
    dataFim.setHours(23, 59, 59, 999);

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
      `Evolução dos alertas por classificação em ${obterTextoServidor().toLowerCase()}, ${obterTextoPeriodo(periodoSelecionado).toLowerCase()}.`
    );
    return;
  }

  if (servidorSelecionado === "Todos") {
    legenda.innerHTML = SERVIDORES.map((servidor) => `
      <span><i class="legend-line" style="background: ${CORES_SERVIDORES[servidor]}"></i> ${escaparHtml(servidor)}</span>
    `).join("");

    definirTexto(
      "historyDescription",
      `Comparação da quantidade de alertas gerados por servidor, ${obterTextoPeriodo(periodoSelecionado).toLowerCase()}.`
    );
  } else {
    legenda.innerHTML = COMPONENTES.map((componente, indice) => `
      <span><i class="legend-line" style="background: ${PALETA_SERVIDORES[indice % PALETA_SERVIDORES.length]}"></i> ${escaparHtml(obterNomeCurtoComponente(componente))}</span>
    `).join("");

    definirTexto(
      "historyDescription",
      `Evolução dos alertas por componente do servidor ${servidorSelecionado}, ${obterTextoPeriodo(periodoSelecionado).toLowerCase()}.`
    );
  }
}

function atualizarGraficoHistorico(lista, referencia = new Date()) {
  const intervalos = criarIntervalos(periodoSelecionado, referencia);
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
        borderColor: CORES_SERVIDORES[servidor] || PALETA_SERVIDORES[0],
        backgroundColor: CORES_SERVIDORES[servidor] || PALETA_SERVIDORES[0],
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
// 6.1 LIMITES REGISTRADOS NOS CHAMADOS DO PERÍODO SELECIONADO
// ------------------------------------------------------------

function atualizarLegendaLimites(alertasDoPeriodo) {
  const grade = document.getElementById("limitsGrid");
  const servidores = servidorSelecionado === "Todos" ? SERVIDORES : [servidorSelecionado];
  const limites = obterLimitesDosAlertas(alertasDoPeriodo);

  definirTexto(
    "limitsContext",
    `${obterTextoServidor()} · ${obterTextoPeriodo(periodoSelecionado).toLowerCase()}`
  );

  grade.innerHTML = servidores.map((servidor) => {
    const cor = CORES_SERVIDORES[servidor] || "";

    const linhas = ordenarLimites(
      limites.filter((limite) => limite.servidor === servidor)
    ).map((limite) => {
      const atencao = formatarValorLimite(
        limite.limiteAtencao,
        limite.unidadeMedida
      );
      const critico = formatarValorLimite(
        limite.limiteCritico,
        limite.unidadeMedida
      );

      return `
        <tr>
          <th scope="row">${escaparHtml(limite.componente)}</th>
          <td><span class="limit-value warning">${atencao}</span></td>
          <td><span class="limit-value progressive">${atencao} → ${critico}</span></td>
          <td><span class="limit-value critical">${critico}</span></td>
        </tr>
      `;
    });

    const tabela = linhas.length
      ? `
        <div class="limits-table-wrap">
          <table class="limits-table">
            <thead>
              <tr>
                <th scope="col">Categoria</th>
                <th scope="col">Atenção</th>
                <th scope="col">Progressivo</th>
                <th scope="col">Crítico</th>
              </tr>
            </thead>
            <tbody>${linhas.join("")}</tbody>
          </table>
        </div>
      `
      : '<p class="empty-message">Sem limites disponíveis nos chamados Gold deste servidor.</p>';

    return `
      <div class="limits-server" style="--pill-color: ${cor}">
        <h4 class="limits-server-title">${icone("servidor")}Servidor ${escaparHtml(servidor)}</h4>
        ${tabela}
      </div>
    `;
  }).join("");
}

// ------------------------------------------------------------
// 7. FUNÇÃO PRINCIPAL: ATUALIZA TODA A DASHBOARD
// ------------------------------------------------------------

function atualizarDashboard() {
  const referencia = new Date();
  const alertasAtuais = obterAlertasDoPeriodo(periodoSelecionado, 0, referencia);
  const alertasAnteriores = obterAlertasDoPeriodo(periodoSelecionado, 1, referencia);

  atualizarDescricao(referencia);
  atualizarKpis(alertasAtuais, alertasAnteriores);
  atualizarRanking(alertasAtuais);
  atualizarGraficoComponentes(alertasAtuais);
  atualizarGraficoHistorico(alertasAtuais, referencia);
  atualizarLegendaLimites(alertasAtuais);
}

function atualizarStatusDashboard(mensagem, estado = "info") {
  const status = document.getElementById("dashboardStatus");
  if (!status) return;

  status.textContent = mensagem;
  status.dataset.state = estado;
  status.hidden = !mensagem;
}

function atualizarFiltrosPeriodo() {
  document.querySelectorAll("#periodFilters .segment").forEach((botao) => {
    const dias = Number(botao.dataset.days);
    botao.disabled = dias > historicoDias;
    botao.classList.toggle("active", dias === periodoSelecionado);
  });
}

async function atualizarDadosDashboard() {
  if (!dashboardCarregada) {
    atualizarStatusDashboard("Carregando alertas Gold...", "loading");
  }

  try {
    const resposta = await fetch("/analiseAlertas/dados", {
      credentials: "same-origin",
      cache: "no-store"
    });
    const corpo = await resposta.json();

    if (!resposta.ok) {
      throw new Error(corpo.erro || "Não foi possível consultar os alertas.");
    }

    if (
      !Array.isArray(corpo.servidores) ||
      corpo.servidores.some(
        (servidor) =>
          !servidor ||
          typeof servidor.nomeServidor !== "string" ||
          servidor.nomeServidor.length === 0
      ) ||
      !Number.isSafeInteger(corpo.historicoDias) ||
      corpo.historicoDias <= 0 ||
      !Number.isFinite(corpo.atualizadoEm)
    ) {
      throw new Error("A API retornou metadados inválidos para a dashboard.");
    }

    const novosAlertas = mapearAlertasApi(corpo.alertas);
    SERVIDORES = Array.from(new Set(
      corpo.servidores.map((servidor) => servidor.nomeServidor)
    ));
    if (novosAlertas.some((alerta) => !SERVIDORES.includes(alerta.servidor))) {
      throw new Error("A API retornou alertas fora dos servidores autorizados.");
    }

    if (
      servidorSelecionado !== "Todos" &&
      !SERVIDORES.includes(servidorSelecionado)
    ) {
      servidorSelecionado = "Todos";
    }

    alertas = novosAlertas;
    historicoDias = corpo.historicoDias;
    atualizarCoresServidores();
    renderizarFiltrosServidores();
    atualizarFiltrosPeriodo();
    dashboardCarregada = true;
    atualizarDashboard();

    const semComponente = alertas.filter((alerta) => !alerta.componente).length;
    if (alertas.length === 0) {
      atualizarStatusDashboard(
        "Nenhum alerta Gold encontrado para os servidores autorizados.",
        "info"
      );
    } else if (semComponente > 0) {
      atualizarStatusDashboard(
        `Dados atualizados. ${semComponente} alerta(s) não possuem componente classificável; os indicadores por componente são parciais.`,
        "warning"
      );
    } else {
      atualizarStatusDashboard(
        `Dados atualizados em ${new Date(corpo.atualizadoEm).toLocaleString("pt-BR")}.`,
        "success"
      );
    }
  } catch (erro) {
    console.error("Erro ao atualizar a dashboard de alertas:", erro);
    atualizarStatusDashboard(
      dashboardCarregada
        ? "Falha ao atualizar os alertas. Exibindo os últimos dados recebidos."
        : "Não foi possível carregar os alertas. Tente novamente mais tarde.",
      "error"
    );
  }
}

function configurarPopoverClassificacoes() {
  const botao = document.getElementById("classificationInfo");
  const popover = document.getElementById("classificationPopover");

  if (!botao || !popover) return;

  let timerFechamento = null;
  let origemToque = false;
  let ponteiroNoPopover = false;

  function estaAberto() {
    return popover.classList.contains("is-open");
  }

  function cancelarFechamento() {
    if (timerFechamento !== null) {
      clearTimeout(timerFechamento);
      timerFechamento = null;
    }
  }

  function posicionarPopover() {
    if (!estaAberto()) return;

    const margem = 8;
    const espaco = 8;
    const areaBotao = botao.getBoundingClientRect();
    const largura = popover.offsetWidth;
    const altura = popover.offsetHeight;

    let esquerda = areaBotao.left + areaBotao.width / 2 - largura / 2;
    esquerda = Math.max(margem, Math.min(esquerda, window.innerWidth - largura - margem));

    let topo = areaBotao.bottom + espaco;

    if (topo + altura > window.innerHeight - margem && areaBotao.top - espaco - altura >= margem) {
      topo = areaBotao.top - espaco - altura;
    }

    topo = Math.max(margem, Math.min(topo, window.innerHeight - altura - margem));

    popover.style.left = `${esquerda}px`;
    popover.style.top = `${topo}px`;
  }

  function abrirPopover() {
    cancelarFechamento();

    if (estaAberto()) {
      posicionarPopover();
      return;
    }

    popover.classList.add("is-open");
    popover.setAttribute("aria-hidden", "false");
    botao.setAttribute("aria-expanded", "true");
    posicionarPopover();
  }

  function fecharPopover() {
    cancelarFechamento();

    if (!estaAberto()) return;

    popover.classList.remove("is-open");
    popover.setAttribute("aria-hidden", "true");
    botao.setAttribute("aria-expanded", "false");
  }

  function agendarFechamento() {
    cancelarFechamento();

    timerFechamento = setTimeout(() => {
      timerFechamento = null;
      fecharPopover();
    }, 140);
  }

  botao.addEventListener("pointerdown", (event) => {
    origemToque = event.pointerType === "touch";
  });

  botao.addEventListener("keydown", () => {
    origemToque = false;
  });

  botao.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    abrirPopover();
  });

  botao.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    agendarFechamento();
  });

  popover.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "touch") return;
    ponteiroNoPopover = true;
    cancelarFechamento();
  });

  popover.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "touch") return;
    ponteiroNoPopover = false;
    agendarFechamento();
  });

  popover.addEventListener("pointerdown", cancelarFechamento);
  popover.addEventListener("click", (event) => {
    event.stopPropagation();
    cancelarFechamento();
  });

  botao.addEventListener("focus", () => {
    if (!origemToque) abrirPopover();
  });

  botao.addEventListener("blur", () => {
    if (!ponteiroNoPopover) agendarFechamento();
  });

  botao.addEventListener("click", (event) => {
    event.stopPropagation();

    if (event.detail === 0 && !origemToque) return;

    if (origemToque) {
      if (estaAberto()) {
        fecharPopover();
      } else {
        abrirPopover();
      }
      return;
    }

    abrirPopover();
  });

  document.addEventListener("click", (event) => {
    if (!estaAberto()) return;
    if (botao.contains(event.target) || popover.contains(event.target)) return;
    fecharPopover();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !estaAberto()) return;
    fecharPopover();
  });

  window.addEventListener("resize", posicionarPopover);
  window.addEventListener("scroll", posicionarPopover, true);
}

// ------------------------------------------------------------
// 8. EVENTOS DOS FILTROS
// ------------------------------------------------------------

function configurarFiltros() {
  const botoesPeriodo = document.querySelectorAll("#periodFilters .segment");
  const filtroServidores = document.getElementById("serverFilters");
  const botoesModoHistorico = document.querySelectorAll("#historyModeFilters .segment");

  botoesPeriodo.forEach((botao) => {
    botao.addEventListener("click", () => {
      if (!dashboardCarregada) return;
      periodoSelecionado = Number(botao.dataset.days);

      botoesPeriodo.forEach((item) => item.classList.remove("active"));
      botao.classList.add("active");

      atualizarDashboard();
    });
  });

  filtroServidores.addEventListener("click", (evento) => {
    if (!dashboardCarregada) return;
    const botao = evento.target.closest(".segment");
    if (!botao || !filtroServidores.contains(botao)) return;

    servidorSelecionado = botao.dataset.server;
    filtroServidores.querySelectorAll(".segment").forEach((item) => {
      item.classList.toggle("active", item === botao);
    });

    atualizarDashboard();
  });

  botoesModoHistorico.forEach((botao) => {
    botao.addEventListener("click", () => {
      if (!dashboardCarregada) return;
      modoHistorico = botao.dataset.mode;

      botoesModoHistorico.forEach((item) => item.classList.remove("active"));
      botao.classList.add("active");

      const referencia = new Date();
      const alertasAtuais = obterAlertasDoPeriodo(
        periodoSelecionado,
        0,
        referencia
      );
      atualizarGraficoHistorico(alertasAtuais, referencia);
    });
  });
}

// ------------------------------------------------------------
// 9. INICIALIZAÇÃO
// ------------------------------------------------------------

function iniciarDashboard() {
  hidratarIcones();
  configurarPopoverClassificacoes();
  configurarFiltros();
  renderizarFiltrosServidores();
  atualizarFiltrosPeriodo();
  atualizarDadosDashboard();
  window.setInterval(atualizarDadosDashboard, INTERVALO_ATUALIZACAO);
}

document.addEventListener("DOMContentLoaded", iniciarDashboard);