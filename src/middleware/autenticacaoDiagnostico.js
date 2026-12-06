/**
 * Autorização do Diagnóstico Técnico — valida a sessão e consulta as permissões no MySQL.
 * Entrega ao controller a empresa, o aeroporto e os servidores autorizados para o usuário.
 */
"use strict";

const diagnosticoModel = require(
    "../models/diagnosticoTecnicoModel"
);

const PERMISSAO_DIAGNOSTICO =
    "VISUALIZAR_DASHBOARD";
const PERMISSAO_GERENCIAL =
    "VISUALIZAR_DASHBOARD_GESTOR";
const PERMISSOES_DASHBOARD = new Set([
    PERMISSAO_DIAGNOSTICO,
    PERMISSAO_GERENCIAL
]);

async function verificarAcessoDashboard(
    req,
    res,
    next,
    permissaoRequerida
) {
    res.set("Cache-Control", "no-store");

    const usuarioId = req.session?.usuarioId;

    // A identidade vem da sessão criada no login.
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

        // Revalida o contexto no banco a cada requisição, inclusive após alterações de acesso.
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

        // Exige a permissão cadastrada para o cargo, não apenas uma sessão válida.
        if (
            !Array.isArray(contexto.permissoes) ||
            !contexto.permissoes.includes(
                permissaoRequerida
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

        // O controller recebe apenas o contexto de autorização validado no backend.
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
            "Erro na autorizacao da dashboard:",
            erro.code || erro.name
        );

        return res.status(500).json({
            erro: "Nao foi possivel verificar a autorizacao."
        });
    }
}

function verificarSessao(req, res, next) {
    return verificarAcessoDashboard(
        req,
        res,
        next,
        PERMISSAO_DIAGNOSTICO
    );
}

function verificarPermissaoDashboard(permissaoRequerida) {
    if (!PERMISSOES_DASHBOARD.has(permissaoRequerida)) {
        throw new Error("Permissao de dashboard invalida.");
    }

    return function (req, res, next) {
        return verificarAcessoDashboard(
            req,
            res,
            next,
            permissaoRequerida
        );
    };
}

function verificarEscopoDashboard(req, res, next) {
    const idEmpresa = Number(req.params.idEmpresa);
    const idAeroporto = Number(req.params.idAeroporto);

    if (
        !Number.isSafeInteger(idEmpresa) ||
        !Number.isSafeInteger(idAeroporto) ||
        idEmpresa !== req.idEmpresa ||
        idAeroporto !== req.idAeroporto
    ) {
        return res.status(403).json({
            erro: "Usuario sem acesso autorizado ao aeroporto."
        });
    }

    return next();
}

function verificarEscopoAeroporto(req, res, next) {
    const idAeroporto = Number(req.params.idAeroporto);

    if (
        !Number.isSafeInteger(idAeroporto) ||
        idAeroporto !== req.idAeroporto
    ) {
        return res.status(403).json({
            erro: "Usuario sem acesso autorizado ao aeroporto."
        });
    }

    return next();
}

module.exports = {
    verificarSessao,
    verificarPermissaoDashboard,
    verificarEscopoDashboard,
    verificarEscopoAeroporto,
    PERMISSAO_DIAGNOSTICO,
    PERMISSAO_GERENCIAL
};
