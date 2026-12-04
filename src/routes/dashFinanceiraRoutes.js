var express = require("express");
var router = express.Router();
var dashFinanceiraController = require("../controllers/dashFinanceiraController");
var {
  verificarPermissaoDashboard,
  verificarEscopoDashboard,
  PERMISSAO_GERENCIAL,
} = require("../middleware/autenticacaoDiagnostico");

var autorizarDashboardFinanceira =
  verificarPermissaoDashboard(PERMISSAO_GERENCIAL);

router.get(
  "/:idEmpresa/:idAeroporto",
  autorizarDashboardFinanceira,
  verificarEscopoDashboard,
  function (req, res) {
    dashFinanceiraController.buscarDados(req, res);
  },
);

router.get(
  "/:idEmpresa/:idAeroporto/relatorios/:periodo",
  autorizarDashboardFinanceira,
  verificarEscopoDashboard,
  function (req, res) {
    dashFinanceiraController.baixarRelatorio(req, res);
  },
);

router.put(
  "/:idEmpresa/:idAeroporto/orcamento",
  autorizarDashboardFinanceira,
  verificarEscopoDashboard,
  function (req, res) {
    dashFinanceiraController.atualizarOrcamento(req, res);
  },
);

module.exports = router;
