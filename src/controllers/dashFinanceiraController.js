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

      if (erro && erro.code === "CredentialsError") {
        res.status(500).json(
          "Credenciais AWS nao configuradas para consultar os dados financeiros.",
        );
        return;
      }

      res.status(500).json(erro.message || erro.sqlMessage || "Erro interno do servidor.");
    });
}

module.exports = {
  buscarDados,
};
