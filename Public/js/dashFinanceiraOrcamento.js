function inicializarDashFinanceiraOrcamento(configuracao) {
  const obterIdentificadoresSessao = configuracao.obterIdentificadoresSessao;
  const mostrarErro = configuracao.mostrarErro;
  const alternarModal = configuracao.alternarModal;
  const aoAtualizarOrcamento = configuracao.aoAtualizarOrcamento;

  const pegarElemento = (id) => document.getElementById(id);

  async function atualizarOrcamentoNoBanco(orcamentoMensalBrl) {
    const { idEmpresa, idAeroporto } = obterIdentificadoresSessao();
    const url = `/dashFinanceira/${encodeURIComponent(idEmpresa)}/${encodeURIComponent(idAeroporto)}/orcamento`;

    const resposta = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orcamentoMensalBrl: orcamentoMensalBrl }),
    });

    if (!resposta.ok) {
      const mensagem = (await resposta.text()) || `HTTP ${resposta.status}`;
      throw new Error(mensagem);
    }

    return resposta.json();
  }

  function abrirModalOrcamento() {
    const campoPrincipal = pegarElemento("budget-input");
    const campoModal = pegarElemento("budget-modal-input");
    const valorAtual = Number(campoPrincipal.value);

    campoModal.value = Number.isFinite(valorAtual) ? valorAtual.toFixed(2) : "";
    alternarModal("budget-modal", true);
    campoModal.focus();
    campoModal.select();
  }

  function fecharModalOrcamento() {
    alternarModal("budget-modal", false);
  }

  async function salvarNovoOrcamento() {
    const botaoSalvar = pegarElemento("budget-save");
    const campoModal = pegarElemento("budget-modal-input");
    const valor = Number(campoModal.value);

    if (!Number.isFinite(valor) || valor <= 0) {
      mostrarErro("Informe um orçamento válido maior que zero.");
      return;
    }

    botaoSalvar.disabled = true;
    botaoSalvar.textContent = "Salvando...";

    try {
      const resposta = await atualizarOrcamentoNoBanco(valor);
      const novoOrcamento = Number(resposta.orcamentoMensalBrl);

      if (Number.isFinite(novoOrcamento)) {
        pegarElemento("budget-input").value = novoOrcamento;
        aoAtualizarOrcamento(novoOrcamento);
      }

      fecharModalOrcamento();
    } catch (erro) {
      mostrarErro("Nao foi possivel atualizar o orçamento: " + erro.message);
    } finally {
      botaoSalvar.disabled = false;
      botaoSalvar.textContent = "Salvar";
    }
  }

  pegarElemento("btn-edit-budget").addEventListener("click", abrirModalOrcamento);
  pegarElemento("budget-close").addEventListener("click", fecharModalOrcamento);
  pegarElemento("budget-cancel").addEventListener("click", fecharModalOrcamento);
  pegarElemento("budget-save").addEventListener("click", salvarNovoOrcamento);

  pegarElemento("budget-modal").addEventListener("click", (evento) => {
    if (evento.target === pegarElemento("budget-modal")) fecharModalOrcamento();
  });
}
