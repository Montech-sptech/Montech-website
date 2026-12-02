"use strict";

const express = require("express");
const controller = require("../controllers/respostaIncidentesController");
const { verificarSessao } = require("../middleware/autenticacaoDiagnostico");

const router = express.Router();
router.use(verificarSessao);

router.get("/dados", controller.listar);

module.exports = router;
