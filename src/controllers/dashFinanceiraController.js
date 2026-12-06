var dashFinanceiraModel = require("../models/dashFinanceiraModel");

function buscarDados(req, res) {
  var idEmpresa = req.params.idEmpresa;
  var idAeroporto = req.params.idAeroporto;

  if (!idEmpresa) {
    res.status(400).send("O idEmpresa nao foi informado.");
    return;
  }

  if (!idAeroporto) {
    res.status(400).send("O idAeroporto nao foi informado.");
    return;
  }

  dashFinanceiraModel
    .buscarDashboardFinanceira(idEmpresa, idAeroporto)
    .then(function (resultado) {
      res.status(200).json(resultado);
    })
    .catch(function (erro) {
      console.log("Erro ao buscar dados da dashboard financeira:", erro);

      if (erro && erro.code === "ORCAMENTO_NAO_ENCONTRADO") {
        res.status(404).json(erro.message);
        return;
      }

      if (erro && erro.code === "ORCAMENTO_INVALIDO") {
        res.status(500).json(erro.message);
        return;
      }

      if (erro && erro.code === "CredentialsError") {
        res.status(500).json(
          "Credenciais AWS nao configuradas para consultar os dados financeiros.",
        );
        return;
      }

      res.status(500).json(erro.message || erro.sqlMessage || "Erro interno do servidor.");
    });
}

function baixarRelatorio(req, res) {
  var idEmpresa = req.params.idEmpresa;
  var idAeroporto = req.params.idAeroporto;
  var periodo = req.params.periodo;

  if (!idEmpresa) {
    res.status(400).send("O idEmpresa nao foi informado.");
    return;
  }

  if (!idAeroporto) {
    res.status(400).send("O idAeroporto nao foi informado.");
    return;
  }

  if (!periodo) {
    res.status(400).send("O periodo nao foi informado.");
    return;
  }

  dashFinanceiraModel
    .buscarRelatorioFinanceiro(idEmpresa, idAeroporto, periodo)
    .then(function (arquivo) {
      res.setHeader("Content-Type", arquivo.tipoConteudo);
      res.setHeader("Content-Disposition", 'attachment; filename="' + arquivo.nomeArquivo + '"');

      if (arquivo.tamanho != null) {
        res.setHeader("Content-Length", arquivo.tamanho);
      }

      res.status(200).send(arquivo.conteudo);
    })
    .catch(function (erro) {
      console.log("Erro ao baixar relatorio financeiro:", erro);

      if (erro && erro.code === "INVALID_PERIOD") {
        res.status(400).send(erro.message);
        return;
      }

      if (
        erro &&
        (erro.code === "NoSuchKey" ||
          erro.code === "NotFound" ||
          erro.name === "NoSuchKey" ||
          erro.statusCode === 404 ||
          erro.$metadata?.httpStatusCode === 404)
      ) {
        res.status(404).send("Relatorio nao encontrado para o periodo solicitado.");
        return;
      }

      if (erro && erro.code === "CredentialsError") {
        res.status(500).send("Credenciais AWS nao configuradas para consultar os relatorios.");
        return;
      }

      res.status(500).send(erro.message || "Erro interno do servidor.");
    });
}

function atualizarOrcamento(req, res) {
  var idEmpresa = req.params.idEmpresa;
  var idAeroporto = req.params.idAeroporto;
  var orcamentoMensalBrl = req.body.orcamentoMensalBrl;

  if (!idEmpresa) {
    console.log("Erro: idEmpresa nao informado.");
    res.status(400).send("O idEmpresa nao foi informado.");
    return;
  }

  if (!idAeroporto) {
    console.log("Erro: idAeroporto nao informado.");
    res.status(400).send("O idAeroporto nao foi informado.");
    return;
  }

  var valorNumerico = Number(orcamentoMensalBrl);
  if (!Number.isFinite(valorNumerico) || valorNumerico <= 0) {
    console.log("Erro: orcamentoMensalBrl invalido.");
    res.status(400).send("O orcamentoMensalBrl deve ser um numero maior que zero.");
    return;
  }

  dashFinanceiraModel
    .atualizarOrcamentoMensal(idEmpresa, idAeroporto, valorNumerico)
    .then(function (resultado) {
      if (!resultado || !resultado.affectedRows) {
        console.log("Erro: Aeroporto nao encontrado para a empresa informada.");
        res.status(404).send("Aeroporto nao encontrado para a empresa informada.");
        return;
      }

      res.status(200).json({
        mensagem: "Orcamento atualizado com sucesso.",
        orcamentoMensalBrl: Number(valorNumerico.toFixed(2)),
      });
    })
    .catch(function (erro) {
      console.log("Erro ao atualizar orcamento financeiro:", erro);
      res.status(500).send(erro.message || erro.sqlMessage || "Erro interno do servidor.");
    });
}

module.exports = {
  buscarDados,
  baixarRelatorio,
  atualizarOrcamento,
};
