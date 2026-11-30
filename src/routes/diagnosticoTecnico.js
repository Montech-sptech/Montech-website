/**
 * Rotas do Diagnóstico Técnico — expõe listagem, configuração e diagnóstico dos servidores.
 * Todas as rotas passam pelo middleware de autorização antes de chegar ao controller.
 */

"use strict";

const express = require("express");

const controller = require(
  "../controllers/diagnosticoTecnicoController"
);
const { verificarSessao } = require(
  "../middleware/autenticacaoDiagnostico"
);

const router = express.Router();
router.use(verificarSessao);

// Lista os servidores vinculados ao usuário.
router.get(
  "/servidores",
  controller.listarServidores
);

// Configuração do servidor e limites dos componentes.
router.get(
  "/servidores/:idServidor/configuracao",
  controller.obterConfiguracao
);

// Diagnóstico das séries Gold com validação de qualidade pela Silver.
router.get(
  "/servidores/:idServidor/diagnostico",
  controller.obterDiagnostico
);

module.exports = router;
