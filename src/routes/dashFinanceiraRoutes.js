var express = require("express");
var router = express.Router();
var dashFinanceiraController = require("../controllers/dashFinanceiraController");

router.get("/:idEmpresa/:idAeroporto", function (req, res) {
  dashFinanceiraController.buscarDados(req, res);
});

router.get("/:idEmpresa/:idAeroporto/relatorios/:periodo", function (req, res) {
  dashFinanceiraController.baixarRelatorio(req, res);
});

router.put("/:idEmpresa/:idAeroporto/orcamento", function (req, res) {
  dashFinanceiraController.atualizarOrcamento(req, res);
});

module.exports = router;
