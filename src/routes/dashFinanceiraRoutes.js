var express = require("express");
var router = express.Router();
var dashFinanceiraController = require("../controllers/dashFinanceiraController");

router.get("/:idEmpresa/:idAeroporto", function (req, res) {
  dashFinanceiraController.buscarDados(req, res);
});

router.get("/:idEmpresa/:idAeroporto/relatorios/:periodo", function (req, res) {
  dashFinanceiraController.baixarRelatorio(req, res);
});

module.exports = router;
