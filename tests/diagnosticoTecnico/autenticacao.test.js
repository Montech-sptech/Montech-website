// Testa sessão, permissões e vínculos de acesso com consultas ao model simuladas.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const model = require(
    "../../src/models/diagnosticoTecnicoModel"
);

const {
    verificarSessao,
    verificarPermissaoDashboard,
    PERMISSAO_GERENCIAL,
    verificarEscopoDashboard,
    verificarEscopoAeroporto
} = require(
    "../../src/middleware/autenticacaoDiagnostico"
);

const contextoBase = {
    idUsuario: 1,
    idAeroporto: 1,
    idEmpresa: 1,
    idCargo: 1,
    nomeCargo: "Perfil de teste",
    usuarioAtivo: true,
    aeroportoAtivo: true,
    cargoAtivo: true,
    cargoDaEmpresa: true,
    permissoes: ["VISUALIZAR_DASHBOARD"],
    servidoresVinculados: [1, 2]
};

const cenarios = [
    {
        nome: "Permite usuario autorizado",
        esperado: 200
    },
    {
        nome: "Permite permissao gerencial nas dashboards gerenciais",
        permissaoRequerida: PERMISSAO_GERENCIAL,
        alteracoes: {
            permissoes: [PERMISSAO_GERENCIAL]
        },
        esperado: 200
    },
    {
        nome: "Bloqueia permissao tecnica nas dashboards gerenciais",
        permissaoRequerida: PERMISSAO_GERENCIAL,
        esperado: 403
    },
    {
        nome: "Bloqueia permissao gerencial nas dashboards tecnicas",
        alteracoes: {
            permissoes: [PERMISSAO_GERENCIAL]
        },
        esperado: 403
    },
    {
        nome: "Bloqueia usuario sem permissao",
        alteracoes: { permissoes: [] },
        esperado: 403
    },
    {
        nome: "Bloqueia usuario inativo",
        alteracoes: { usuarioAtivo: false },
        esperado: 403
    },
    {
        nome: "Bloqueia aeroporto inativo",
        alteracoes: { aeroportoAtivo: false },
        esperado: 403
    },
    {
        nome: "Bloqueia cargo inativo",
        alteracoes: { cargoAtivo: false },
        esperado: 403
    },
    {
        nome: "Bloqueia cargo de outra empresa",
        alteracoes: { cargoDaEmpresa: false },
        esperado: 403
    },
    {
        nome: "Restringe vinculo ao servidor autorizado",
        alteracoes: { servidoresVinculados: [1] },
        servidoresEsperados: [1],
        esperado: 200
    },
    {
        nome: "Preserva conjunto vazio de servidores",
        alteracoes: { servidoresVinculados: [] },
        servidoresEsperados: [],
        esperado: 200
    },
    {
        nome: "Bloqueia usuario inexistente",
        contextoNulo: true,
        esperado: 403
    },
    {
        nome: "Bloqueia requisicao sem sessao",
        semSessao: true,
        esperado: 401
    },
    {
        nome: "Bloqueia acesso em caso de falha no banco",
        erroBanco: true,
        esperado: 500
    }
];

for (const cenario of cenarios) {
    test(cenario.nome, async t => {

        const consulta = t.mock.method(
            model,
            "buscarContextoAutorizacao",
            async () => {
                if (cenario.erroBanco) {
                    throw new Error("Falha simulada");
                }

                if (cenario.contextoNulo) {
                    return null;
                }

                return {
                    ...contextoBase,
                    ...cenario.alteracoes
                };
            }
        );

        if (cenario.erroBanco) {
            t.mock.method(console, "error", () => {});
        }

        const req = {
            session: cenario.semSessao
                ? {}
                : { usuarioId: 1 }
        };

        const headers = {};

        let status = null;
        let chamadasNext = 0;

        const res = {
            set(chave, valor) {
                headers[chave] = valor;
                return this;
            },

            status(codigo) {
                status = codigo;
                return this;
            },

            json() {
                return this;
            }
        };

        const verificar = cenario.permissaoRequerida
            ? verificarPermissaoDashboard(cenario.permissaoRequerida)
            : verificarSessao;

        await verificar(req, res, () => {
            chamadasNext++;
            status = 200;
        });

        assert.equal(status, cenario.esperado);

        assert.equal(
            chamadasNext,
            cenario.esperado === 200 ? 1 : 0
        );

        assert.equal(
            headers["Cache-Control"],
            "no-store"
        );

        assert.equal(
            consulta.mock.callCount(),
            cenario.semSessao ? 0 : 1
        );

        if (cenario.esperado === 200) {
            assert.equal(req.usuarioId, 1);
            assert.equal(req.idAeroporto, 1);
            assert.equal(req.idEmpresa, 1);

            assert.ok(
                req.servidoresAutorizados instanceof Set
            );

            assert.deepEqual(
                [...req.servidoresAutorizados],
                cenario.servidoresEsperados ?? [1, 2]
            );
        }
    });
}

test("Restringe a dashboard financeira a empresa e aeroporto autorizados", () => {
    const req = {
        params: {
            idEmpresa: "1",
            idAeroporto: "2"
        },
        idEmpresa: 1,
        idAeroporto: 1
    };
    let status = null;
    let chamadasNext = 0;
    const res = {
        status(codigo) {
            status = codigo;
            return this;
        },
        json() {
            return this;
        }
    };

    verificarEscopoDashboard(req, res, () => {
        chamadasNext++;
    });

    assert.equal(status, 403);
    assert.equal(chamadasNext, 0);
});

test("Restringe o monitoramento ao aeroporto autorizado", () => {
    const req = {
        params: {
            idAeroporto: "2"
        },
        idAeroporto: 1
    };
    let status = null;
    let chamadasNext = 0;
    const res = {
        status(codigo) {
            status = codigo;
            return this;
        },
        json() {
            return this;
        }
    };

    verificarEscopoAeroporto(req, res, () => {
        chamadasNext++;
    });

    assert.equal(status, 403);
    assert.equal(chamadasNext, 0);
});
