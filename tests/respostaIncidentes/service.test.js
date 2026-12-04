"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const s3Service = require("../../src/services/s3Service");
const incidentesService = require(
    "../../src/services/respostaIncidentesService"
);
const diagnosticoModel = require(
    "../../src/models/diagnosticoTecnicoModel"
);
const controller = require(
    "../../src/controllers/respostaIncidentesController"
);
const somarDuracoesSemSobreposicao = require(
    "../../Public/js/incidentes_intervalos"
);

function criarChamado({
    chaveJira,
    tipoChamado,
    dtInicio,
    dtFim,
    statusChamado
}) {
    return {
        versao: 1,
        chaveJira,
        statusChamado,
        tipoChamado,
        idEmpresa: 1,
        idAeroporto: 2,
        idServidor: 7,
        token: "TOKEN_TESTE_INCIDENTES",
        dtInicio,
        dtFim,
        reincidente: false
    };
}

test("mapeia severidades e limita os chamados aos ultimos 90 dias", async t => {
    const servidor = {
        idServidor: 7,
        nomeServidor: "Servidor de teste",
        token: "TOKEN_TESTE_INCIDENTES"
    };
    const agora = Date.now();
    const objetos = new Map([
        [
            "03-gold/chamados/1/2/TOKEN_TESTE_INCIDENTES/TEST-1.json",
            criarChamado({
                chaveJira: "TEST-1",
                tipoChamado: "ATENCAO",
                dtInicio: agora - 60 * 60 * 1000,
                dtFim: null,
                statusChamado: "ABERTO"
            })
        ],
        [
            "03-gold/chamados/1/2/TOKEN_TESTE_INCIDENTES/TEST-2.json",
            criarChamado({
                chaveJira: "TEST-2",
                tipoChamado: "CRITICO",
                dtInicio: agora - 2 * 60 * 60 * 1000,
                dtFim: agora - 60 * 60 * 1000,
                statusChamado: "FECHADO"
            })
        ],
        [
            "03-gold/chamados/1/2/TOKEN_TESTE_INCIDENTES/TEST-3.json",
            criarChamado({
                chaveJira: "TEST-3",
                tipoChamado: "PROGRESSIVO",
                dtInicio: agora - 3 * 60 * 60 * 1000,
                dtFim: agora - 2 * 60 * 60 * 1000,
                statusChamado: "FECHADO"
            })
        ],
        [
            "03-gold/chamados/1/2/TOKEN_TESTE_INCIDENTES/TEST-4.json",
            criarChamado({
                chaveJira: "TEST-4",
                tipoChamado: "CRITICO",
                dtInicio: agora - 91 * 24 * 60 * 60 * 1000,
                dtFim: agora - 90 * 24 * 60 * 60 * 1000,
                statusChamado: "FECHADO"
            })
        ]
    ]);

    t.mock.method(
        s3Service,
        "listarChavesJsonChamados",
        async () => Array.from(objetos.keys())
    );
    t.mock.method(
        s3Service,
        "lerJsonS3",
        async chave => objetos.get(chave)
    );

    const resultado = await incidentesService.listarIncidentes({
        idEmpresa: 1,
        idAeroporto: 2,
        servidores: [servidor]
    });

    assert.equal(resultado.totalServidores, 1);
    assert.deepEqual(
        resultado.incidentes.map(incidente => incidente.severidade),
        ["critico", "critico", "atencao"]
    );
    assert.equal(
        resultado.incidentes.find(incidente =>
            incidente.dtInicio === agora - 3 * 60 * 60 * 1000
        ).severidade,
        "critico"
    );
    assert.equal(resultado.incidentes.length, 3);
    assert.ok(
        resultado.incidentes.every(incidente => incidente.idServidor === 7)
    );
    assert.equal(
        Object.prototype.hasOwnProperty.call(
            resultado.incidentes[0],
            "token"
        ),
        false
    );
});

test("soma a uniao dos intervalos entre servidores e respeita a selecao", () => {
    const inicio = new Date("2026-12-03T13:00:00Z");
    const incidente = (idServidor, inicioMinuto, fimMinuto) => ({
        idServidor,
        inicio: new Date(inicio.getTime() + inicioMinuto * 60000),
        duracaoMinutos: fimMinuto - inicioMinuto
    });

    const incidentes = [
        incidente(7, 0, 120),
        incidente(7, 0, 120),
        incidente(8, 0, 120),
        incidente(8, 180, 240)
    ];

    assert.equal(
        somarDuracoesSemSobreposicao(incidentes),
        180
    );
    assert.equal(
        somarDuracoesSemSobreposicao(
            incidentes.filter(incidente => incidente.idServidor === 7)
        ),
        120
    );
    assert.equal(
        somarDuracoesSemSobreposicao(
            incidentes.filter(incidente => incidente.idServidor === 8)
        ),
        180
    );
});

test("rejeita chamado que nao corresponde a particao autorizada", async t => {
    const chave =
        "03-gold/chamados/1/2/TOKEN_TESTE_PARTICAO/TEST-5.json";
    const chamado = criarChamado({
        chaveJira: "TEST-5",
        tipoChamado: "ATENCAO",
        dtInicio: Date.now(),
        dtFim: null,
        statusChamado: "ABERTO"
    });
    chamado.idEmpresa = 9;

    t.mock.method(
        s3Service,
        "listarChavesJsonChamados",
        async () => [chave]
    );
    t.mock.method(
        s3Service,
        "lerJsonS3",
        async () => chamado
    );

    await assert.rejects(
        incidentesService.listarIncidentes({
            idEmpresa: 1,
            idAeroporto: 2,
            servidores: [{
                idServidor: 7,
                nomeServidor: "Servidor de teste",
                token: "TOKEN_TESTE_PARTICAO"
            }]
        }),
        /particao S3/
    );
});

test("controller consulta somente servidores autorizados e nao retorna tokens", async t => {
    const servidorAutorizado = {
        idServidor: 7,
        nomeServidor: "Servidor autorizado",
        nomeAeroporto: "Aeroporto de teste",
        token: "TOKEN_PRIVADO",
        fkAeroporto: 2,
        idEmpresa: 1
    };
    const buscarServidor = t.mock.method(
        diagnosticoModel,
        "buscarServidor",
        async idServidor =>
            idServidor === 7
                ? servidorAutorizado
                : {
                    ...servidorAutorizado,
                    idServidor,
                    idEmpresa: 9
                }
    );
    const listarIncidentes = t.mock.method(
        incidentesService,
        "listarIncidentes",
        async () => ({
            incidentes: [],
            totalServidores: 1,
            atualizadoEm: Date.now()
        })
    );
    const resposta = {};
    const res = {
        set() {
            return this;
        },
        status(status) {
            resposta.status = status;
            return this;
        },
        json(body) {
            resposta.body = body;
            return this;
        }
    };

    await controller.listar(
        {
            idEmpresa: 1,
            idAeroporto: 2,
            servidoresAutorizados: new Set([7, 8])
        },
        res
    );

    assert.equal(resposta.status, 200);
    assert.equal(buscarServidor.mock.calls.length, 2);
    assert.deepEqual(
        listarIncidentes.mock.calls[0].arguments[0].servidores.map(
            servidor => servidor.idServidor
        ),
        [7]
    );
    assert.deepEqual(resposta.body.servidores, [{
        idServidor: 7,
        nomeServidor: "Servidor autorizado"
    }]);
    assert.equal(
        JSON.stringify(resposta.body).includes("TOKEN_PRIVADO"),
        false
    );
});
