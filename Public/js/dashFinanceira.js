/* ========== Utilitários ========== */
const $ = (id) => document.getElementById(id);

/* ========== Formatadores (apenas exibição) ========== */
const SEM_DADO = "—";
const ehNumero = (valor) => typeof valor === "number" && Number.isFinite(valor);

const formatarBrl = (valor) =>
  ehNumero(valor) ? "R$ " + valor.toLocaleString("pt-BR", { maximumFractionDigits: 0 }) : SEM_DADO;

const formatarBrlCentavos = (valor) =>
  ehNumero(valor)
    ? "R$ " + valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : SEM_DADO;

const formatarBrlComSinal = (valor) =>
  ehNumero(valor) ? (valor >= 0 ? "+" : "−") + formatarBrl(Math.abs(valor)) : SEM_DADO;

const formatarPct = (valor) =>
  ehNumero(valor) ? valor.toFixed(1).replace(".", ",") + "%" : SEM_DADO;

const formatarPctComSinal = (valor) =>
  ehNumero(valor) ? (valor >= 0 ? "+" : "") + formatarPct(valor) : SEM_DADO;

const formatarInteiro = (valor) => (ehNumero(valor) ? valor.toLocaleString("pt-BR") : SEM_DADO);

/* Níveis visuais dos chips (verde / amarelo / vermelho) */
const nivelOrcamento = (pct) => (pct >= 100 ? "bad" : pct >= 85 ? "warn" : "good");
const nivelVariacao = (pct) => {
  const absoluto = Math.abs(pct ?? 0);
  return absoluto >= 15 ? "bad" : absoluto >= 5 ? "warn" : "good";
};

/* ========== Estado ========== */
const estado = {
  registros: [], // um registro por mês, em ordem crescente de período
  atual: null, // registro do mês mais recente
};

/* ========== Dados ========== */
function obterIdentificadoresSessao() {
  const idEmpresa = sessionStorage.getItem("EMPRESA_ID");
  const idAeroporto = sessionStorage.getItem("AEROPORTO_ID");

  if (!idEmpresa || !idAeroporto) {
    throw new Error("Sessao invalida: EMPRESA_ID ou AEROPORTO_ID nao encontrados.");
  }

  return { idEmpresa, idAeroporto };
}

async function carregarDados() {
  const { idEmpresa, idAeroporto } = obterIdentificadoresSessao();

  const url = `/dashFinanceira/${encodeURIComponent(idEmpresa)}/${encodeURIComponent(idAeroporto)}`;
  const resposta = await fetch(url, { cache: "no-store" });
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status} ao buscar ${url}`);
  return resposta.json();
}

const periodoDe = (registro) =>
  [registro.periodo, registro.mes_fechado, registro.data_referencia]
    .map((campo) => (typeof campo === "string" ? campo.slice(0, 7) : null))
    .find((campo) => /^\d{4}-\d{2}$/.test(campo));

// Aceita um objeto único ou uma lista; mantém um registro por mês (o último recebido vence)
function normalizarRegistros(resposta) {
  const lista = Array.isArray(resposta) ? resposta : [resposta];
  const porPeriodo = new Map();

  lista.forEach((registro) => {
    const periodo = registro && periodoDe(registro);
    if (periodo) porPeriodo.set(periodo, { ...registro, periodo });
  });

  return [...porPeriodo.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
}

const rotuloMes = (registro) => {
  const [ano, mes] = registro.periodo.split("-").map(Number);
  return new Date(ano, mes - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
};

const mostrarErro = (mensagem) => {
  const aviso = $("error-banner");
  aviso.textContent = mensagem;
  aviso.hidden = false;
};

/* ========== KPIs ========== */
function definirKpi(id, valor, textoChip, nivel, nota) {
  $(`${id}-value`).textContent = valor;
  const chip = $(`${id}-chip`);
  chip.textContent = textoChip;
  chip.className = "chip " + nivel;
  if (nota != null) $(`${id}-note`).textContent = nota;
}

function renderizarKpis(d) {
  $("period-subtitle").textContent = `Dia ${d.dias_decorridos} de ${rotuloMes(d)}`;
  $("budget-input").value = d.orcamento_mensal_brl ?? "";

  definirKpi(
    "kpi-spent",
    formatarBrl(d.gasto_mes_brl),
    formatarPct(d.orcamento_consumido_pct) + " do orçamento",
    nivelOrcamento(d.orcamento_consumido_pct),
    `com ${formatarPct(d.pct_mes_decorrido)} do mês decorrido (dia ${d.dias_decorridos} de ${d.dias_no_mes})`,
  );

  const folga = d.folga_projetada_brl;
  const textoFolga =
    folga >= 0
      ? `folga de ${formatarBrl(folga)} até o orçamento`
      : `${formatarBrl(Math.abs(folga))} acima do orçamento`;
  definirKpi(
    "kpi-projection",
    formatarBrl(d.projecao_fechamento_brl),
    formatarPct(d.projecao_consumo_pct) + " do orçamento",
    nivelOrcamento(d.projecao_consumo_pct),
    ehNumero(folga) ? `${textoFolga} · ${d.dias_restantes} dias para o fechamento` : "",
  );

  definirKpi(
    "kpi-variation",
    formatarPctComSinal(d.variacao_vs_mes_anterior_pct),
    formatarBrlComSinal(d.variacao_vs_mes_anterior_brl),
    nivelVariacao(d.variacao_vs_mes_anterior_pct),
    `vs. ${formatarBrl(d.gasto_mes_anterior_brl)} gastos no mês anterior`,
  );

  const notaVoos = ehNumero(d.voos_mes)
    ? `✈ ${formatarInteiro(d.voos_mes)} voos no mês` +
      (ehNumero(d.variacao_voos_pct) ? ` (${formatarPctComSinal(d.variacao_voos_pct)})` : "")
    : "";
  definirKpi(
    "kpi-daily",
    formatarBrl(d.gasto_medio_diario_brl) + " / dia",
    formatarPctComSinal(d.variacao_media_diaria_pct),
    nivelVariacao(d.variacao_media_diaria_pct),
    notaVoos,
  );
}

/* ========== Gráfico de custo acumulado ========== */
// Posiciona cada valor no índice (dia - 1) do eixo X
function serieNoEixo(itens, tamanho) {
  const dados = Array(tamanho).fill(null);
  itens.forEach(({ dia, valor }) => {
    if (dia >= 1 && dia <= tamanho) dados[dia - 1] = valor;
  });
  return dados;
}

// "mes_anterior_acumulado" pode vir como [numero] ou [{ dia, acumulado_brl }]
const acumuladoAnterior = (d) =>
  (d.mes_anterior_acumulado ?? []).map((item, indice) =>
    typeof item === "object" && item !== null
      ? { dia: item.dia, valor: item.acumulado_brl }
      : { dia: indice + 1, valor: item },
  );

function gradientePreenchimento({ chart }) {
  if (!chart.chartArea) return "rgba(139,141,255,.15)";
  const gradiente = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
  gradiente.addColorStop(0, "rgba(139,141,255,.3)");
  gradiente.addColorStop(1, "rgba(139,141,255,0)");
  return gradiente;
}

function montarDadosGrafico(d) {
  const anterior = acumuladoAnterior(d);
  const tamanho = Math.max(d.dias_no_mes ?? 0, anterior.length);
  const rotulos = Array.from({ length: tamanho }, (_v, i) => i + 1);
  const linha = { pointRadius: 0, pointHoverRadius: 4 };

  return {
    labels: rotulos,
    datasets: [
      {
        ...linha,
        label: "Mês anterior",
        data: serieNoEixo(anterior, tamanho),
        borderColor: "#8e93c9",
        borderWidth: 2,
        order: 3,
      },
      {
        ...linha,
        label: "Atual",
        data: serieNoEixo(
          (d.serie_diaria ?? []).map((i) => ({ dia: i.dia, valor: i.acumulado_brl })),
          tamanho,
        ),
        borderColor: "#8b8dff",
        borderWidth: 2.5,
        fill: "origin",
        backgroundColor: gradientePreenchimento,
        order: 1,
      },
      {
        ...linha,
        label: "Projeção",
        data: serieNoEixo(
          (d.projecao_serie ?? []).map((i) => ({ dia: i.dia, valor: i.acumulado_brl })),
          tamanho,
        ),
        borderColor: "#ffcd71",
        borderWidth: 2,
        borderDash: [6, 5],
        order: 2,
      },
      {
        ...linha,
        label: "Orçamento",
        data: rotulos.map(() => d.orcamento_mensal_brl),
        borderColor: "#ff6b7a",
        borderWidth: 1.5,
        borderDash: [2, 4],
        pointHoverRadius: 0,
        order: 4,
      },
    ],
  };
}

/* Marcações sobre o gráfico: linha de "Hoje", rótulo do orçamento e ponto do fechamento projetado */
const marcacoesGrafico = {
  id: "marcacoesMonTech",
  afterDatasetsDraw(grafico) {
    const { ctx, chartArea: area, scales } = grafico;
    const d = estado.atual;
    if (!area || !scales.x || !d) return;

    const xHoje = scales.x.getPixelForValue(d.dias_decorridos - 1);
    const xFim = scales.x.getPixelForValue(d.dias_no_mes - 1);
    const yProjetado = scales.y.getPixelForValue(d.projecao_fechamento_brl);
    const yOrcamento = scales.y.getPixelForValue(d.orcamento_mensal_brl);

    ctx.save();
    ctx.font = "600 12px Inter, system-ui, sans-serif";

    ctx.strokeStyle = "rgba(201,204,245,.4)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xHoje, area.top);
    ctx.lineTo(xHoje, area.bottom);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = "#ffffff";
    ctx.textAlign = xHoje > area.right - 90 ? "right" : "left";
    ctx.fillText(`Hoje · dia ${d.dias_decorridos}`, xHoje + (ctx.textAlign === "left" ? 6 : -6), area.bottom - 8);

    ctx.fillStyle = "#ff6b7a";
    ctx.textAlign = "left";
    ctx.fillText(`Orçamento ${formatarBrl(d.orcamento_mensal_brl)}`, area.left + 6, yOrcamento + 16);

    ctx.fillStyle = "#ffcd71";
    ctx.beginPath();
    ctx.arc(xFim, yProjetado, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  },
};

const estiloTooltip = {
  backgroundColor: "#0b1030",
  borderColor: "#1f2a63",
  borderWidth: 1,
  titleColor: "#ffffff",
  bodyColor: "#ffffff",
};

function renderizarGrafico(d) {
  new Chart($("main-chart"), {
    type: "line",
    data: montarDadosGrafico(d),
    plugins: [marcacoesGrafico],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 400 },
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 4, right: 12 } },
      scales: {
        x: {
          grid: { display: false },
          border: { color: "#1f2a63" },
          ticks: { color: "#c9ccf5", maxTicksLimit: 10, font: { size: 15 }, padding: 6 },
        },
        y: {
          min: 0,
          grid: { color: "#1f2a63" },
          border: { display: false },
          ticks: {
            color: "#c9ccf5",
            maxTicksLimit: 6,
            font: { size: 15 },
            padding: 8,
            callback: (valor) => (valor / 1000).toFixed(0) + "k",
          },
        },
      },
      plugins: {
        legend: { display: false }, // legenda customizada no HTML
        tooltip: {
          ...estiloTooltip,
          titleFont: { size: 16, weight: "600" },
          bodyFont: { size: 15 },
          padding: 12,
          boxPadding: 4,
          filter: (item) => item.raw != null && item.dataset.label !== "Orçamento",
          callbacks: {
            title: (itens) => "Dia " + itens[0].label,
            label: (item) => ` ${item.dataset.label}: ${formatarBrl(item.raw)}`,
          },
        },
      },
    },
  });
}

/* ========== Composição do custo (pizza) ========== */
const CORES_PIZZA = ["#8b8dff", "#b69cff", "#4fd1c5", "#ffcd71", "#34d77a", "#8e93c9"];
const corDaFatia = (indice) => CORES_PIZZA[indice % CORES_PIZZA.length];

function criarElemento(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto != null) elemento.textContent = texto;
  return elemento;
}

function criarPonto(indice) {
  const ponto = criarElemento("span", "pie-dot");
  ponto.style.background = corDaFatia(indice);
  return ponto;
}

function renderizarLegendaPizza(fatias) {
  const lista = $("pie-legend");
  lista.replaceChildren(
    ...fatias.map((fatia, indice) => {
      const item = criarElemento("li", "pie-item");
      item.append(criarPonto(indice), criarElemento("span", "pie-name", fatia.categoria));
      return item;
    }),
  );
}

function renderizarDetalhesPizza(d, fatias) {
  $("pie-modal-subtitle").textContent = `Gasto acumulado no mês até o dia ${d.dias_decorridos}`;

  const itens = fatias.map((fatia, indice) => {
    const item = criarElemento("li", "pie-item");
    const valor = criarElemento("div", "pie-valor", formatarBrlCentavos(fatia.valor_brl));
    valor.append(criarElemento("span", "pie-pct", formatarPct(fatia.pct)));
    item.append(criarPonto(indice), criarElemento("div", "pie-name", fatia.categoria), valor);
    return item;
  });

  const total = criarElemento("li", "pie-item total");
  total.append(
    criarElemento("span", "pie-name", "Total gasto no mês"),
    criarElemento("span", "pie-valor", formatarBrlCentavos(d.gasto_mes_brl)),
  );

  $("pie-detalhes").replaceChildren(...itens, total);
}

// Porcentagem desenhada sobre cada fatia
const rotulosPizza = (fatias) => ({
  id: "rotulosPizza",
  afterDatasetsDraw(grafico) {
    const { ctx } = grafico;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0, 0, 0, .55)";
    ctx.shadowBlur = 3;
    grafico.getDatasetMeta(0).data.forEach((arco, indice) => {
      const pct = fatias[indice].pct;
      const estreita = pct < 10;
      ctx.font = `700 ${estreita ? 11 : 14}px Inter, system-ui, sans-serif`;
      const angulo = (arco.startAngle + arco.endAngle) / 2;
      const distancia = arco.outerRadius * (estreita ? 0.78 : 0.68);
      ctx.fillText(
        formatarPct(pct),
        arco.x + Math.cos(angulo) * distancia,
        arco.y + Math.sin(angulo) * distancia,
      );
    });
    ctx.restore();
  },
});

function renderizarPizza(d) {
  const fatias = d.composicao ?? [];
  if (!fatias.length) return; // seção continua oculta (atributo hidden no HTML)

  $("pie-section").hidden = false;
  renderizarLegendaPizza(fatias);
  renderizarDetalhesPizza(d, fatias);

  new Chart($("pie-chart"), {
    type: "pie",
    plugins: [rotulosPizza(fatias)],
    data: {
      labels: fatias.map((f) => f.categoria),
      datasets: [
        {
          data: fatias.map((f) => f.valor_brl),
          backgroundColor: fatias.map((_f, i) => corDaFatia(i)),
          borderColor: "#080c26",
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 400 },
      plugins: {
        legend: { display: false }, // legenda customizada no HTML
        tooltip: {
          ...estiloTooltip,
          titleFont: { size: 15, weight: "600" },
          bodyFont: { size: 13 },
          padding: 12,
          callbacks: {
            label: (item) => {
              const fatia = fatias[item.dataIndex];
              return ` ${formatarBrl(fatia.valor_brl)} (${formatarPct(fatia.pct)})`;
            },
          },
        },
      },
    },
  });
}

function nomeArquivoDoHeader(contentDisposition) {
  if (!contentDisposition) return null;

  const nome = contentDisposition.match(/filename="?([^";]+)"?/i);
  return nome && nome[1] ? nome[1] : null;
}

async function baixarRelatorio(periodo) {
  const { idEmpresa, idAeroporto } = obterIdentificadoresSessao();
  const url = `/dashFinanceira/${encodeURIComponent(idEmpresa)}/${encodeURIComponent(idAeroporto)}/relatorios/${encodeURIComponent(periodo)}`;
  const resposta = await fetch(url, { cache: "no-store" });

  if (!resposta.ok) {
    throw new Error(`HTTP ${resposta.status} ao baixar relatorio.`);
  }

  const blob = await resposta.blob();
  const nomeArquivo =
    nomeArquivoDoHeader(resposta.headers.get("Content-Disposition")) ||
    `relatorio-servicos-montech-${String(periodo).replace(/[^0-9]/g, "")}.pdf`;

  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}

/* ========== Histórico (modal) ========== */
const mesesFechados = () => estado.registros.slice(0, -1).reverse().slice(0, 6);

function renderizarHistorico() {
  $("history-list").replaceChildren(
    ...mesesFechados().map((registro) => {
      const item = criarElemento("li", "history-item");

      const info = criarElemento("div");
      info.append(criarElemento("div", "history-name", rotuloMes(registro)));

      const botao = criarElemento("button", "btn small", "⬇ Baixar PDF");
      botao.type = "button";
      botao.dataset.periodo = registro.periodo;

      item.append(info, botao);
      return item;
    }),
  );
}

const alternarModal = (id, aberto) => $(id).classList.toggle("open", aberto);

/* ========== Eventos ========== */
function vincularEventos() {
  $("btn-download-report").addEventListener("click", async () => {
    const ultimoFechado = mesesFechados()[0];
    if (!ultimoFechado) return;

    try {
      await baixarRelatorio(ultimoFechado.periodo);
    } catch (erro) {
      mostrarErro("Nao foi possivel baixar o relatorio do ultimo mes: " + erro.message);
    }
  });
  $("btn-history").addEventListener("click", () => {
    renderizarHistorico();
    alternarModal("history-modal", true);
  });
  $("history-close").addEventListener("click", () => alternarModal("history-modal", false));
  $("pie-info-btn").addEventListener("click", () => alternarModal("pie-modal", true));
  $("pie-modal-close").addEventListener("click", () => alternarModal("pie-modal", false));

  ["history-modal", "pie-modal"].forEach((id) =>
    $(id).addEventListener("click", (evento) => {
      if (evento.target === $(id)) alternarModal(id, false);
    }),
  );

  $("history-list").addEventListener("click", async (evento) => {
    const botao = evento.target.closest("button[data-periodo]");
    const registro = botao && estado.registros.find((r) => r.periodo === botao.dataset.periodo);
    if (!registro) return;

    try {
      await baixarRelatorio(registro.periodo);
    } catch (erro) {
      mostrarErro("Nao foi possivel baixar o relatorio selecionado: " + erro.message);
    }
  });

  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") {
      alternarModal("history-modal", false);
      alternarModal("pie-modal", false);
    }
  });
}

/* ========== Inicialização ========== */
async function iniciar() {
  vincularEventos();
  try {
    estado.registros = normalizarRegistros(await carregarDados());
    console.log(`Dados financeiros carregados: ${estado.registros.length} registro(s) encontrado(s).`);
    if (!estado.registros.length) {
      throw new Error("Nenhum dado financeiro encontrado para esse aeroporto.");
    }

    estado.atual = estado.registros[estado.registros.length - 1];
    const temHistorico = estado.registros.length > 1;
    $("btn-download-report").disabled = !temHistorico;
    $("btn-history").disabled = !temHistorico;

    renderizarKpis(estado.atual);
    renderizarGrafico(estado.atual);
    renderizarPizza(estado.atual);
  } catch (erro) {
    console.error(erro);
    mostrarErro("Não foi possível carregar os dados de faturamento: " + erro.message);
  }
}

document.addEventListener("DOMContentLoaded", iniciar);
