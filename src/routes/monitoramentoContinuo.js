var express = require("express");
var router = express.Router();
var monitoramentoContinuoController = require("../controllers/monitoramentoContinuoController");

router.get("/gold/:idAeroporto", function (req, res) {
  monitoramentoContinuoController.obterMonitoramentoGold(req, res);
});

module.exports = router;
