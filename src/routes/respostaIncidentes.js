"use strict";

const express = require("express");
const controller = require("../controllers/respostaIncidentesController");
const {
  verificarPermissaoDashboard,
  PERMISSAO_GERENCIAL,
} = require("../middleware/autenticacaoDiagnostico");

const router = express.Router();
router.use(verificarPermissaoDashboard(PERMISSAO_GERENCIAL));

router.get("/dados", controller.listar);

module.exports = router;
