	// Validar sessão, permissões e vínculos de acesso.
"use strict";

const diagnosticoModel = require(
    "../models/diagnosticoTecnicoModel"
);

const PERMISSAO_DIAGNOSTICO =
    "VISUALIZAR_DASHBOARD";

async function verificarSessao(req, res, next) {
    res.set("Cache-Control", "no-store");

    const usuarioId = req.session?.usuarioId;

    // Verifica a identidade armazenada na sessao.
    if (
        !Number.isSafeInteger(usuarioId) ||
        usuarioId <= 0
    ) {
        return res.status(401).json({
            erro: "Usuario nao autenticado."
        });
    }

    try {
        const contexto =
            await diagnosticoModel
                .buscarContextoAutorizacao(usuarioId);

        // Verifica se o contexto continua autorizado.
        if (
            !contexto ||
            !contexto.usuarioAtivo ||
            !contexto.aeroportoAtivo ||
            !contexto.cargoAtivo ||
            !contexto.cargoDaEmpresa
        ) {
            return res.status(403).json({
                erro: "Usuario sem acesso autorizado."
            });
        }

        // Verifica a permissao real cadastrada no MySQL.
        if (
            !Array.isArray(contexto.permissoes) ||
            !contexto.permissoes.includes(
                PERMISSAO_DIAGNOSTICO
            )
        ) {
            return res.status(403).json({
                erro: "Usuario sem permissao de visualizacao."
            });
        }

        if (
            !Number.isSafeInteger(contexto.idAeroporto) ||
            contexto.idAeroporto <= 0 ||
            !Number.isSafeInteger(contexto.idEmpresa) ||
            contexto.idEmpresa <= 0 ||
            !Array.isArray(contexto.servidoresVinculados)
        ) {
            return res.status(403).json({
                erro: "Contexto de acesso invalido."
            });
        }

        // Informacoes recuperadas exclusivamente
        // da sessao e do banco de dados.
        req.usuarioId = usuarioId;
        req.idAeroporto = contexto.idAeroporto;
        req.idEmpresa = contexto.idEmpresa;
        req.idCargo = contexto.idCargo;

        req.servidoresAutorizados = new Set(
            contexto.servidoresVinculados.filter(
                id => Number.isSafeInteger(id) && id > 0
            )
        );

        return next();

    } catch (erro) {
        console.error(
            "Erro na autorizacao do Diagnostico:",
            erro.code || erro.name
        );

        return res.status(500).json({
            erro: "Nao foi possivel verificar a autorizacao."
        });
    }
}

module.exports = {
    verificarSessao
};
