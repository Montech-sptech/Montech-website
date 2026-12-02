function inicializarDashFinanceiraRelatorios(configuracao) {
  const obterIdentificadoresSessao = configuracao.obterIdentificadoresSessao;
  const mostrarErro = configuracao.mostrarErro;
  const alternarModal = configuracao.alternarModal;
  const obterRegistros = configuracao.obterRegistros;
  const rotuloMes = configuracao.rotuloMes;

  const pegarElemento = (id) => document.getElementById(id);

  function criarElemento(tag, classe, texto) {
    const elemento = document.createElement(tag);
    if (classe) elemento.className = classe;
    if (texto != null) elemento.textContent = texto;
    return elemento;
  }

  function animarClique(botao) {
    if (!botao) return;
    botao.classList.remove("btn-click-anim");
    void botao.offsetWidth;
    botao.classList.add("btn-click-anim");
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

  const mesesFechados = () => obterRegistros().slice(0, -1).reverse().slice(0, 6);

  function renderizarHistorico() {
    pegarElemento("history-list").replaceChildren(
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

  function atualizarEstadoBotoes() {
    const temHistorico = obterRegistros().length > 1;
    pegarElemento("btn-download-report").disabled = !temHistorico;
    pegarElemento("btn-history").disabled = !temHistorico;
  }

  pegarElemento("btn-download-report").addEventListener("click", async () => {
    const ultimoFechado = mesesFechados()[0];
    if (!ultimoFechado) return;
    animarClique(pegarElemento("btn-download-report"));

    try {
      await baixarRelatorio(ultimoFechado.periodo);
    } catch (erro) {
      mostrarErro("Nao foi possivel baixar o relatorio do ultimo mes: " + erro.message);
    }
  });

  pegarElemento("btn-history").addEventListener("click", () => {
    renderizarHistorico();
    alternarModal("history-modal", true);
  });

  pegarElemento("history-close").addEventListener("click", () => alternarModal("history-modal", false));

  pegarElemento("history-modal").addEventListener("click", (evento) => {
    if (evento.target === pegarElemento("history-modal")) alternarModal("history-modal", false);
  });

  pegarElemento("history-list").addEventListener("click", async (evento) => {
    const botao = evento.target.closest("button[data-periodo]");
    const registro = botao && obterRegistros().find((r) => r.periodo === botao.dataset.periodo);
    if (!registro) return;
    animarClique(botao);

    try {
      await baixarRelatorio(registro.periodo);
    } catch (erro) {
      mostrarErro("Nao foi possivel baixar o relatorio selecionado: " + erro.message);
    }
  });

  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") {
      alternarModal("history-modal", false);
    }
  });

  atualizarEstadoBotoes();

  return {
    atualizarEstadoBotoes,
  };
}
