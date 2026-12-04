/**
 * API de Diagnóstico Técnico — valida parâmetros e autoriza o acesso a cada servidor.
 * Consulta configurações no model, delega os cálculos ao service e retorna dados à interface.
 */
"use strict";

const diagnosticoModel = require(
    "../models/diagnosticoTecnicoModel"
);

const diagnosticoService = require(
    "../services/diagnosticoTecnicoService"
);

const {
    RECURSOS,
    PASSO_MS,
    obterPeriodo
} = diagnosticoService;

// Aceita somente IDs inteiros positivos.
function validarId(valor) {
    if (
        typeof valor !== "number" &&
        typeof valor !== "string"
    ) {
        return null;
    }

    if (!/^\d+$/.test(String(valor))) {
        return null;
    }

    const numero = Number(valor);

    return Number.isSafeInteger(numero) &&
        numero > 0
        ? numero
        : null;
}

// O aeroporto autorizado vem do middleware, nunca de parâmetros do navegador.
function obterAeroportoAutorizado(req) {
    return validarId(req.idAeroporto);
}

function tratarErro(res, erro) {
    console.error(
        "Erro no Diagnostico Tecnico:",
        erro.code || erro.name
    );

    return res.status(500).json({
        erro: "Erro interno ao consultar os dados."
    });
}

function acessoNegado(res) {
    return res.status(403).json({
        erro: "Usuario sem acesso autorizado ao aeroporto."
    });
}

// Exige vínculo com o servidor e confirma seu pertencimento ao aeroporto e à empresa.

async function buscarServidorAutorizado(
    idServidor,
    idAeroporto,
    req
) {
    // Rejeita servidores sem vínculo antes de consultar o model.
    if (
        !(req.servidoresAutorizados instanceof Set) ||
        !req.servidoresAutorizados.has(idServidor)
    ) {
        return null;
    }

    const servidor = await diagnosticoModel
        .buscarServidor(idServidor);

    if (
        !servidor ||
        Number(servidor.fkAeroporto) !== idAeroporto ||
        Number(servidor.idEmpresa) !== req.idEmpresa
    ) {
        return null;
    }

    return servidor;
}


// GET /diagnosticoTecnico/servidores
async function listarServidores(req, res) {
    const idAeroporto =
        obterAeroportoAutorizado(req);

    if (!idAeroporto) {
        return acessoNegado(res);
    }

    // Aceita o filtro legado apenas se coincidir com o aeroporto autorizado.
    if (req.query.idAeroporto !== undefined) {
        const solicitado = validarId(
            req.query.idAeroporto
        );

        if (!solicitado) {
            return res.status(400).json({
                erro: "Informe um idAeroporto valido."
            });
        }

        if (solicitado !== idAeroporto) {
            return acessoNegado(res);
        }
    }

    try {
        const servidoresDoAeroporto = await diagnosticoModel
            .listarServidores(idAeroporto);

        // Pertencer ao aeroporto não basta: o usuário também precisa de vínculo individual.
        const servidores = servidoresDoAeroporto.filter(
            servidor =>
                req.servidoresAutorizados instanceof Set &&
                req.servidoresAutorizados.has(
                    Number(servidor.idServidor)
                )
        );

        res.set("Cache-Control", "no-store");

        return res.status(200).json({
            idAeroporto,
            total: servidores.length,
            servidores
        });

    } catch (erro) {
        return tratarErro(res, erro);
    }
}

// GET /diagnosticoTecnico/servidores/:id/configuracao
async function obterConfiguracao(req, res) {
    const idServidor = validarId(
        req.params.idServidor
    );

    const idAeroporto =
        obterAeroportoAutorizado(req);

    if (!idAeroporto) {
        return acessoNegado(res);
    }

    if (!idServidor) {
        return res.status(400).json({
            erro: "Informe um idServidor valido."
        });
    }

    try {
        const servidor =
            await buscarServidorAutorizado(
                idServidor,
                idAeroporto,
                req
            );

        if (!servidor) {
            return res.status(404).json({
                erro: "Servidor ativo nao encontrado."
            });
        }

        const componentes = await diagnosticoModel
            .listarComponentes(idServidor);

        res.set("Cache-Control", "no-store");

        // Seleciona explicitamente os campos públicos; o token do S3 não é retornado.
        return res.status(200).json({
            servidor: {
                idServidor: servidor.idServidor,
                nomeServidor: servidor.nomeServidor,
                intervaloColeta: servidor.intervaloColeta,
                idAeroporto: servidor.fkAeroporto,
                nomeAeroporto: servidor.nomeAeroporto
            },

            componentes: componentes.map(
                componente => ({
                    idComponente:
                        componente.idComponente,

                    nome:
                        componente.nomeComponente,

                    codigo:
                        componente.nomeCodigo,

                    unidade:
                        componente.unidadeMedida,

                    limiteAtencao:
                        componente.limiteAtencao == null
                            ? null
                            : Number(
                                componente.limiteAtencao
                            ),

                    limiteCritico:
                        componente.limiteCritico == null
                            ? null
                            : Number(
                                componente.limiteCritico
                            )
                })
            ),

            recursos:
                diagnosticoService.configurarRecursos(
                    componentes
                )
        });

    } catch (erro) {
        return tratarErro(res, erro);
    }
}

// Valida recurso e período, restringe a duração e impede consultas futuras.

function validarFiltros(query) {
    const recurso = query.recurso ?? "cpu";
    const periodo = query.periodo ?? "24h";

    if (
        typeof recurso !== "string" ||
        !RECURSOS.includes(recurso)
    ) {
        throw new Error("Recurso invalido.");
    }

    if (typeof periodo !== "string") {
        throw new Error("Periodo invalido.");
    }

    const configuracao = obterPeriodo(periodo);

    // Usa o último limite temporal alinhado a 10 s como referência.
    const agora =
        Math.floor(Date.now() / PASSO_MS) * PASSO_MS;

    let fim = agora;

    if (query.fim !== undefined) {
        fim = validarId(query.fim);

        if (
            fim === null ||
            fim > agora ||
            fim % PASSO_MS !== 0
        ) {
            throw new Error("Data final invalida.");
        }
    }

    let inicio = fim - configuracao.duracaoMs;

    if (query.inicio !== undefined) {
        inicio = validarId(query.inicio);
    }

    if (
        inicio === null ||
        inicio <= 0 ||
        inicio >= fim ||
        inicio % PASSO_MS !== 0 ||
        fim - inicio > configuracao.duracaoMs
    ) {
        throw new Error(
            "Intervalo de observacao invalido."
        );
    }

    return {
        recurso,
        periodo,
        inicio,
        fim
    };
}


// GET /diagnosticoTecnico/servidores/:id/diagnostico
async function obterDiagnostico(req, res) {
    const idServidor = validarId(
        req.params.idServidor
    );

    const idAeroporto =
        obterAeroportoAutorizado(req);

    if (!idAeroporto) {
        return acessoNegado(res);
    }

    if (!idServidor) {
        return res.status(400).json({
            erro: "Informe um idServidor valido."
        });
    }

    let filtros;

    try {
        filtros = validarFiltros(req.query);

    } catch (erro) {
        return res.status(400).json({
            erro: erro.message
        });
    }

    try {
        const servidor =
            await buscarServidorAutorizado(
                idServidor,
                idAeroporto,
                req
            );

        if (!servidor) {
            return res.status(404).json({
                erro: "Servidor ativo nao encontrado."
            });
        }

        const componentes = await diagnosticoModel
            .listarComponentes(idServidor);

        const resultado =
            await diagnosticoService.obterDiagnostico({
                servidor,
                componentes,
                ...filtros
            });

        res.set("Cache-Control", "no-store");

        return res.status(200).json(resultado);

    } catch (erro) {
        return tratarErro(res, erro);
    }
}

module.exports = {
    listarServidores,
    obterConfiguracao,
    obterDiagnostico
};
