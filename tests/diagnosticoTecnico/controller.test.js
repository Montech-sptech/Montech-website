// Testa respostas da API e isolamento entre servidores, aeroportos e empresas, com dependências simuladas.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const model = require(
    "../../src/models/diagnosticoTecnicoModel"
);

const service = require(
    "../../src/services/diagnosticoTecnicoService"
);

const controller = require(
    "../../src/controllers/diagnosticoTecnicoController"
);

// Dados fictícios usados para testar vínculos e isolamento entre aeroportos e empresas.
const servidores = [
    {
        idServidor: 1,
        nomeServidor: "SDV-GRU-01",
        fkAeroporto: 1,
        idEmpresa: 1,
        nomeAeroporto: "Guarulhos",
        intervaloColeta: 10,
        token: "TOKEN_SIMULADO_1"
    },
    {
        idServidor: 2,
        nomeServidor: "SPA-GRU-01",
        fkAeroporto: 1,
        idEmpresa: 1,
        nomeAeroporto: "Guarulhos",
        intervaloColeta: 10,
        token: "TOKEN_SIMULADO_2"
    },
    {
        idServidor: 3,
        nomeServidor: "AIS-CGH-01",
        fkAeroporto: 2,
        idEmpresa: 1,
        token: "TOKEN_SIMULADO_3"
    },
    {
        idServidor: 4,
        nomeServidor: "SPA-VCP-01",
        fkAeroporto: 3,
        idEmpresa: 2,
        token: "TOKEN_SIMULADO_4"
    }
];

const cenarios = [
    {
        nome: "Lista apenas servidor 1",
        funcao: "listarServidores",
        vinculos: [1],
        esperado: 200,
        lista: [1]
    },
    {
        nome: "Lista apenas servidor 2",
        funcao: "listarServidores",
        vinculos: [2],
        esperado: 200,
        lista: [2]
    },
    {
        nome: "Lista vazia quando nao possui vinculos",
        funcao: "listarServidores",
        vinculos: [],
        esperado: 200,
        lista: []
    },
    {
        nome: "Lista todos os servidores vinculados",
        funcao: "listarServidores",
        vinculos: [1, 2],
        esperado: 200,
        lista: [1, 2]
    },
    {
        nome: "Permite configuracao autorizada",
        funcao: "obterConfiguracao",
        vinculos: [1],
        id: 1,
        esperado: 200
    },
    {
        nome: "Permite diagnostico autorizado",
        funcao: "obterDiagnostico",
        vinculos: [1],
        id: 1,
        esperado: 200
    },
    {
        nome: "Bloqueia configuracao sem vinculo",
        funcao: "obterConfiguracao",
        vinculos: [1],
        id: 2,
        esperado: 404,
        semBusca: true
    },
    {
        nome: "Bloqueia diagnostico sem vinculo",
        funcao: "obterDiagnostico",
        vinculos: [1],
        id: 2,
        esperado: 404,
        semBusca: true
    },
    {
        nome: "Bloqueia configuracao sem nenhum vinculo",
        funcao: "obterConfiguracao",
        vinculos: [],
        id: 1,
        esperado: 404,
        semBusca: true
    },
    {
        nome: "Bloqueia diagnostico sem nenhum vinculo",
        funcao: "obterDiagnostico",
        vinculos: [],
        id: 1,
        esperado: 404,
        semBusca: true
    },
    {
        nome: "Bloqueia configuracao de outro aeroporto",
        funcao: "obterConfiguracao",
        vinculos: [1, 3],
        id: 3,
        esperado: 404
    },
    {
        nome: "Bloqueia diagnostico de outro aeroporto",
        funcao: "obterDiagnostico",
        vinculos: [1, 3],
        id: 3,
        esperado: 404
    },
    {
        nome: "Bloqueia diagnostico de outra empresa",
        funcao: "obterDiagnostico",
        vinculos: [4],
        id: 4,
        aeroporto: 3,
        empresa: 1,
        esperado: 404
    },
    {
        nome: "Bloqueia listagem de outro aeroporto",
        funcao: "listarServidores",
        vinculos: [1, 2],
        queryExtra: { idAeroporto: "2" },
        esperado: 403
    },
    {
        nome: "Retorna 404 para servidor inexistente",
        funcao: "obterConfiguracao",
        vinculos: [999999],
        id: 999999,
        esperado: 404
    },
    {
        nome: "Rejeita identificador invalido",
        funcao: "obterDiagnostico",
        vinculos: [1],
        id: "abc",
        esperado: 400
    }
];

for (const cenario of cenarios) {
    test(cenario.nome, async t => {
        const listar = t.mock.method(
            model,
            "listarServidores",
            async aeroporto => servidores
                .filter(s => s.fkAeroporto === aeroporto)
                .map(s => ({
                    idServidor: s.idServidor,
                    nomeServidor: s.nomeServidor,
                    fkAeroporto: s.fkAeroporto
                }))
        );

        const buscar = t.mock.method(
            model,
            "buscarServidor",
            async id => servidores.find(
                s => s.idServidor === id
            ) || null
        );

        const componentes = t.mock.method(
            model,
            "listarComponentes",
            async () => []
        );

        const diagnostico = t.mock.method(
            service,
            "obterDiagnostico",
            async ({ servidor }) => ({
                servidor: {
                    idServidor: servidor.idServidor,
                    nomeServidor: servidor.nomeServidor
                }
            })
        );

        const req = {
            usuarioId: 1,
            idAeroporto: cenario.aeroporto ?? 1,
            idEmpresa: cenario.empresa ?? 1,

            servidoresAutorizados: new Set(
                cenario.vinculos
            ),

            params: {
                idServidor: String(cenario.id ?? 1)
            },

            query: {
                recurso: "ram",
                periodo: "1h",
                ...cenario.queryExtra
            }
        };

        let status = null;
        let corpo = null;

        const headers = {};

        const res = {
            set(chave, valor) {
                headers[chave] = valor;
                return this;
            },

            status(codigo) {
                status = codigo;
                return this;
            },

            json(dados) {
                corpo = dados;
                return this;
            }
        };

        await controller[cenario.funcao](req, res);

        assert.equal(status, cenario.esperado);

        if (cenario.lista !== undefined) {
            assert.deepEqual(
                corpo.servidores.map(s => s.idServidor),
                cenario.lista
            );

            assert.equal(
                corpo.total,
                cenario.lista.length
            );

            assert.equal(listar.mock.callCount(), 1);
        }

        if (cenario.esperado !== 200) {
            assert.equal(componentes.mock.callCount(), 0);
            assert.equal(diagnostico.mock.callCount(), 0);
        }

        if (cenario.semBusca) {
            assert.equal(buscar.mock.callCount(), 0);
        }

        if (cenario.esperado === 404) {
            assert.deepEqual(corpo, {
                erro: "Servidor ativo nao encontrado."
            });
        }

        if (cenario.esperado === 200) {
            assert.equal(
                headers["Cache-Control"],
                "no-store"
            );

            if (cenario.funcao === "obterConfiguracao") {
                assert.equal(componentes.mock.callCount(), 1);
                assert.equal(diagnostico.mock.callCount(), 0);

                assert.equal(
                    corpo.servidor.idServidor,
                    cenario.id
                );
            }

            if (cenario.funcao === "obterDiagnostico") {
                assert.equal(componentes.mock.callCount(), 1);
                assert.equal(diagnostico.mock.callCount(), 1);

                assert.equal(
                    corpo.servidor.idServidor,
                    cenario.id
                );
            }
        }

        assert.equal(
            JSON.stringify(corpo).includes("TOKEN_SIMULADO"),
            false
        );
    });
}
