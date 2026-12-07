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
    statusChamado,
    nomeCodigo,
    limiteAtencao,
    limiteCritico,
    unidadeMedida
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
        reincidente: false,
        limiteAtencao: limiteAtencao ?? null,
        limiteCritico: limiteCritico ?? null,
        unidadeMedida: unidadeMedida ?? null,
        ...(nomeCodigo ? { nomeCodigo } : {})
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
    assert.deepEqual(
        Object.keys(resultado.incidentes[0]),
        [
            "dtInicio",
            "dtFim",
            "severidade",
            "statusChamado",
            "reincidente"
        ]
    );
    assert.equal(
        Object.prototype.hasOwnProperty.call(
            resultado.incidentes[0],
            "token"
        ),
        false
    );
});

test("analise de alertas recebe componente validado e identidade do servidor", async t => {
    const chave =
        "03-gold/chamados/1/2/TOKEN_TESTE_INCIDENTES/TEST-6.json";
    const chamado = criarChamado({
        chaveJira: "TEST-6",
        tipoChamado: "ATENCAO",
        dtInicio: Date.now(),
        dtFim: null,
        statusChamado: "ABERTO",
        nomeCodigo: "UsoDisco",
        limiteAtencao: 80,
        limiteCritico: 95,
        unidadeMedida: "porcentagem"
    });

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

    const resultado = await incidentesService.listarIncidentes({
        idEmpresa: 1,
        idAeroporto: 2,
        servidores: [{
            idServidor: 7,
            nomeServidor: "Servidor de teste",
            token: "TOKEN_TESTE_INCIDENTES"
        }],
        historicoMs: 365 * 24 * 60 * 60 * 1000,
        incluirContexto: true
    });

    assert.deepEqual(resultado.incidentes[0], {
        idServidor: 7,
        nomeServidor: "Servidor de teste",
        dtInicio: chamado.dtInicio,
        dtFim: null,
        severidade: "atencao",
        tipoChamado: "ATENCAO",
        statusChamado: "ABERTO",
        reincidente: false,
        componente: "Disco",
        limiteAtencao: 80,
        limiteCritico: 95,
        unidadeMedida: "porcentagem"
    });
});

test("mapeia todos os codigos Gold para as tres categorias da dashboard", async t => {
    const codigos = [
        ["UsoCPU_Geral", "CPU"],
        ["Temperatura_CPU", "CPU"],
        ["UsoRAM", "RAM"],
        ["Swap_In", "RAM"],
        ["Swap_Out", "RAM"],
        ["Qtd_Processos", "RAM"],
        ["UsoDisco", "Disco"],
        ["Disco_Read_Bytes", "Disco"],
        ["Disco_Write_Bytes", "Disco"]
    ];
    const objetos = new Map(codigos.map(([nomeCodigo], indice) => {
        const chave =
            `03-gold/chamados/1/2/TOKEN_TESTE_MAPEAMENTO/TEST-${indice}.json`;
        const chamado = criarChamado({
            chaveJira: `TEST-${indice}`,
            tipoChamado: "ATENCAO",
            dtInicio: Date.now() + indice,
            dtFim: null,
            statusChamado: "ABERTO",
            nomeCodigo
        });
        chamado.token = "TOKEN_TESTE_MAPEAMENTO";
        return [chave, chamado];
    }));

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
        servidores: [{
            idServidor: 7,
            nomeServidor: "Servidor de teste",
            token: "TOKEN_TESTE_MAPEAMENTO"
        }],
        incluirContexto: true
    });

    assert.deepEqual(
        resultado.incidentes.map(({ componente }) => componente),
        codigos.map(([, categoria]) => categoria)
    );
});

test("nao inventa categoria para codigo de componente nao mapeado", async t => {
    const chave =
        "03-gold/chamados/1/2/TOKEN_TESTE_INCIDENTES/TEST-7.json";
    const chamado = criarChamado({
        chaveJira: "TEST-7",
        tipoChamado: "ATENCAO",
        dtInicio: Date.now(),
        dtFim: null,
        statusChamado: "ABERTO",
        nomeCodigo: "UsoCPU_Por_Core"
    });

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

    const resultado = await incidentesService.listarIncidentes({
        idEmpresa: 1,
        idAeroporto: 2,
        servidores: [{
            idServidor: 7,
            nomeServidor: "Servidor de teste",
            token: "TOKEN_TESTE_INCIDENTES"
        }],
        incluirContexto: true
    });

    assert.equal(resultado.incidentes[0].componente, null);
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
            incidentes: [{
                idServidor: 7,
                nomeServidor: "Servidor autorizado",
                dtInicio: Date.now(),
                dtFim: null,
                severidade: "atencao",
                tipoChamado: "ATENCAO",
                statusChamado: "ABERTO",
                reincidente: false,
                componente: "CPU",
                limiteAtencao: 80,
                limiteCritico: 95,
                unidadeMedida: "porcentagem"
            }],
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
    assert.equal(
        listarIncidentes.mock.calls[0].arguments[0].incluirContexto,
        true
    );
    assert.deepEqual(resposta.body.servidores, [{
        idServidor: 7,
        nomeServidor: "Servidor autorizado"
    }]);
    assert.equal(resposta.body.incidentes[0].idServidor, 7);
    assert.equal(resposta.body.incidentes[0].nomeServidor, "Servidor autorizado");
    assert.equal(
        JSON.stringify(resposta.body).includes("TOKEN_PRIVADO"),
        false
    );
});
