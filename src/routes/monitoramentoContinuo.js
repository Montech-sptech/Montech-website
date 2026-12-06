var express = require("express");
var router = express.Router();
var monitoramentoContinuoController = require("../controllers/monitoramentoContinuoController");
var {
  verificarPermissaoDashboard,
  verificarEscopoAeroporto,
  PERMISSAO_DIAGNOSTICO,
} = require("../middleware/autenticacaoDiagnostico");

router.get(
  "/gold/:idAeroporto",
  verificarPermissaoDashboard(PERMISSAO_DIAGNOSTICO),
  verificarEscopoAeroporto,
  function (req, res) {
    monitoramentoContinuoController.obterMonitoramentoGold(req, res);
  },
);

module.exports = router;
