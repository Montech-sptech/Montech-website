
/**
 * Processamento do Diagnóstico Técnico.
 *
 * Recupera séries Gold, agrega os seis recursos,
 * organiza os limites operacionais e delega
 * a validação da qualidade e a identificação dos episódios.
 */

"use strict";

const {
    lerSerieDiaria,
    cacheGold
} = require("./cacheDiagnosticoService");


const PASSO_MS = 10000;


const RECURSOS = [
    "cpu",
    "temperatura",
    "ram",
    "disco",
    "swap",
    "rede"
];


const PERIODOS = {
    "1h": {
        duracaoMs: 60 * 60 * 1000,
        resolucaoMs: 60 * 1000
    },
    "6h": {
        duracaoMs: 6 * 60 * 60 * 1000,
        resolucaoMs: 5 * 60 * 1000
    },
    "24h": {
        duracaoMs: 24 * 60 * 60 * 1000,
        resolucaoMs: 15 * 60 * 1000
    },
    "3d": {
        duracaoMs: 3 * 24 * 60 * 60 * 1000,
        resolucaoMs: 30 * 60 * 1000
    },
    "7d": {
        duracaoMs: 7 * 24 * 60 * 60 * 1000,
        resolucaoMs: 45 * 60 * 1000
    }
};


// Define duração máxima e resolução temporal.
function obterPeriodo(periodo) {

    if (!Object.hasOwn(PERIODOS, periodo)) {
        throw new Error("Periodo invalido.");
    }

    return { ...PERIODOS[periodo] };
}


// Usa o fuso de São Paulo para localizar os arquivos Gold.
function obterDataLocal(timestamp) {

    const partes = new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).formatToParts(new Date(timestamp));

    const valores = Object.fromEntries(
        partes.map(parte => [
            parte.type,
            parte.value
        ])
    );

    return `${valores.year}-${valores.month}-${valores.day}`;
}


// Enumera as datas pertencentes ao intervalo [início, fim).
function obterDatasDoPeriodo(inicio, fim) {

    validarIntervalo(inicio, fim);

    const primeiraData = obterDataLocal(inicio);
    const ultimaData = obterDataLocal(fim - 1);

    const datas = [];

    let atual = Date.parse(
        `${primeiraData}T00:00:00Z`
    );

    const ultima = Date.parse(
        `${ultimaData}T00:00:00Z`
    );

    while (atual <= ultima) {

        datas.push(
            new Date(atual)
                .toISOString()
                .slice(0, 10)
        );

        atual += 86400000;
    }

    return datas;
}


function validarIntervalo(inicio, fim) {

    if (
        !Number.isSafeInteger(inicio) ||
        !Number.isSafeInteger(fim) ||
        inicio >= fim ||
        fim - inicio > PERIODOS["7d"].duracaoMs
    ) {
        throw new Error("Intervalo invalido.");
    }
}


// Reconstrói os timestamps das séries Gold.
function normalizarSeries(arquivos, inicio, fim) {

    validarIntervalo(inicio, fim);

    const mapas = Object.fromEntries(
        RECURSOS.map(recurso => [
            recurso,
            new Map()
        ])
    );

    for (const arquivo of arquivos) {

        if (arquivo === null) {
            continue;
        }

        if (
            !Number.isSafeInteger(arquivo.inicio) ||
            arquivo.passoMs !== PASSO_MS ||
            !arquivo.series
        ) {
            throw new Error(
                "Formato de serie Gold invalido."
            );
        }

        for (const recurso of RECURSOS) {

            const valores = arquivo.series[recurso];

            if (!Array.isArray(valores)) {
                throw new Error(
                    `Serie invalida: ${recurso}`
                );
            }

            for (let i = 0; i < valores.length; i++) {

                const timestamp =
                    arquivo.inicio +
                    i * arquivo.passoMs;

                if (
                    timestamp < inicio ||
                    timestamp >= fim
                ) {
                    continue;
                }

                const valor = valores[i];

                // Null representa lacuna; zero é válido.
                if (!Number.isFinite(valor)) {
                    continue;
                }

                const mapa = mapas[recurso];

                // Rejeita duplicatas com valores conflitantes.
                if (
                    mapa.has(timestamp) &&
                    mapa.get(timestamp).valor !== valor
                ) {
                    throw new Error(
                        `Leituras conflitantes: ${recurso}`
                    );
                }

                mapa.set(timestamp, {
                    timestamp,
                    valor,
                    qualidade: "desconhecida"
                });
            }
        }
    }

    return Object.fromEntries(
        RECURSOS.map(recurso => [
            recurso,
            [...mapas[recurso].values()].sort(
                (a, b) => a.timestamp - b.timestamp
            )
        ])
    );
}


// Recupera séries Gold com dois níveis de reaproveitamento:
// cache da requisição e cache interno entre requisições.
async function carregarSeries({
    idEmpresa,
    idAeroporto,
    token,
    inicio,
    fim,
    cacheSeries = new Map(),
    metricasGold = {}
}) {

    const datas = obterDatasDoPeriodo(inicio, fim);

    const arquivos = await Promise.all(

        datas.map(data => {

            const chave =
                `${idEmpresa}/${idAeroporto}/${token}/${data}`;

            if (!cacheSeries.has(chave)) {

                cacheSeries.set(

                    chave,

                    lerSerieDiaria({
                        idEmpresa,
                        idAeroporto,
                        token,
                        data
                    }, metricasGold)
                );
            }

            return cacheSeries.get(chave);
        })
    );

    // Preserva a validação da identificação do arquivo.
    arquivos.forEach((arquivo, indice) => {

        if (
            arquivo !== null &&
            (
                arquivo.data !== datas[indice] ||
                arquivo.servidor !== token ||
                Number(arquivo.aeroporto) !== Number(idAeroporto)
            )
        ) {
            throw new Error(
                "Identificacao da serie Gold divergente."
            );
        }
    });

    return {
        inicio,
        fim,
        passoMs: PASSO_MS,

        datasEncontradas: datas.filter(
            (_, i) => arquivos[i] !== null
        ),

        datasAusentes: datas.filter(
            (_, i) => arquivos[i] === null
        ),

        recursos: normalizarSeries(
            arquivos,
            inicio,
            fim
        )
    };
}


// Calcula percentis por interpolação linear.
function calcularPercentil(valores, percentil) {

    if (
        valores.length === 0 ||
        !Number.isFinite(percentil) ||
        percentil < 0 ||
        percentil > 1
    ) {
        return null;
    }

    const ordenados = [...valores].sort(
        (a, b) => a - b
    );

    const posicao =
        (ordenados.length - 1) * percentil;

    const inferior = Math.floor(posicao);
    const superior = Math.ceil(posicao);

    if (inferior === superior) {
        return ordenados[inferior];
    }

    const peso = posicao - inferior;

    return (
        ordenados[inferior] +
        (
            ordenados[superior] -
            ordenados[inferior]
        ) * peso
    );
}


// Estatísticas utilizadas no gráfico principal.
function calcularEstatisticas(valores) {

    const validos = valores.filter(Number.isFinite);

    if (validos.length === 0) {

        return {
            p10: null,
            mediana: null,
            p90: null,
            maximo: null,
            quantidade: 0
        };
    }

    return {
        p10: calcularPercentil(validos, 0.10),
        mediana: calcularPercentil(validos, 0.50),
        p90: calcularPercentil(validos, 0.90),
        maximo: Math.max(...validos),
        quantidade: validos.length
    };
}


// Agrupa as leituras pelas respectivas janelas temporais.
function agregarSerie(
    pontos,
    resolucaoMs,
    inicio,
    fim
) {

    validarIntervalo(inicio, fim);

    const resolucoesValidas = Object.values(
        PERIODOS
    ).map(periodo => periodo.resolucaoMs);

    if (!resolucoesValidas.includes(resolucaoMs)) {
        throw new Error("Resolucao invalida.");
    }

    const grupos = new Map();

    const primeiraJanela =
        Math.floor(inicio / resolucaoMs) *
        resolucaoMs;

    for (
        let janela = primeiraJanela;
        janela < fim;
        janela += resolucaoMs
    ) {
        grupos.set(janela, []);
    }

    for (const ponto of pontos) {

        if (
            ponto.timestamp < inicio ||
            ponto.timestamp >= fim ||
            !Number.isFinite(ponto.valor)
        ) {
            continue;
        }

        const janela =
            Math.floor(
                ponto.timestamp / resolucaoMs
            ) * resolucaoMs;

        grupos.get(janela).push(ponto.valor);
    }

    return [...grupos.entries()].map(
        ([timestamp, valores]) => ({
            timestamp,
            ...calcularEstatisticas(valores)
        })
    );
}


// Mantém os seis recursos alinhados temporalmente.
function agregarRecursos(dados, periodo) {

    const configuracao = obterPeriodo(periodo);

    return Object.fromEntries(
        RECURSOS.map(recurso => [
            recurso,
            agregarSerie(
                dados.recursos[recurso],
                configuracao.resolucaoMs,
                dados.inicio,
                dados.fim
            )
        ])
    );
}


module.exports = {
    RECURSOS,
    PASSO_MS,
    obterPeriodo,
    obterDatasDoPeriodo,
    normalizarSeries,
    carregarSeries,
    calcularPercentil,
    calcularEstatisticas,
    agregarSerie,
    agregarRecursos
};


const {
    validarQualidade
} = require("./qualidadeService");


const {
    analisarRecurso
} = require("./episodiosService");


// Mapeamento dos recursos para os códigos cadastrados no MySQL.
const CONFIGURACAO_RECURSOS = {
    cpu: {
        nome: "CPU",
        codigo: "UsoCPU_Geral",
        unidade: "%"
    },
    temperatura: {
        nome: "Temperatura CPU",
        codigo: null,
        unidade: "°C"
    },
    ram: {
        nome: "RAM",
        codigo: "UsoRAM",
        unidade: "%"
    },
    disco: {
        nome: "Disco",
        codigo: "UsoDisco",
        unidade: "%"
    },
    swap: {
        nome: "Swap",
        codigo: null,
        unidade: "bytes"
    },
    rede: {
        nome: "Rede",
        codigo: null,
        unidade: "MiB/s"
    }
};


// Converte limites sem transformar valores ausentes em zero.
function converterLimite(valor) {

    if (
        valor === null ||
        valor === undefined ||
        String(valor).trim() === ""
    ) {
        return null;
    }

    const numero = Number(valor);

    return Number.isFinite(numero) &&
        numero >= 0 &&
        numero <= 100
        ? numero
        : null;
}


// Usa o limite de atenção para identificar episódios.
function configurarRecursos(componentes) {

    return Object.fromEntries(

        Object.entries(CONFIGURACAO_RECURSOS).map(
            ([recurso, config]) => {

                const componente = config.codigo
                    ? componentes.find(
                        c =>
                            c.nomeCodigo === config.codigo &&
                            c.unidadeMedida === "porcentagem"
                    )
                    : null;

                const limiteAtencao = converterLimite(
                    componente?.limiteAtencao
                );

                const limiteCritico = converterLimite(
                    componente?.limiteCritico
                );

                return [
                    recurso,
                    {
                        ...config,
                        configurado: Boolean(componente),
                        limite: limiteAtencao,
                        limiteAtencao,
                        limiteCritico
                    }
                ];
            }
        )
    );
}


// Orquestra a consulta de um servidor autorizado.
async function obterDiagnostico({
    servidor,
    componentes,
    recurso,
    periodo,
    inicio,
    fim
}) {

    const inicioProcessamento = performance.now();


    // Mede o desempenho individual das etapas.
    async function medir(etapa, executar) {

        const inicioEtapa = performance.now();

        try {
            return await executar();

        } finally {

            console.log(
                `[Diagnostico] ${etapa}:`,
                `${Math.round(
                    performance.now() - inicioEtapa
                )} ms`
            );
        }
    }


    // 1. Validação dos filtros.
    if (!RECURSOS.includes(recurso)) {
        throw new Error("Recurso invalido.");
    }

    const configuracaoPeriodo = obterPeriodo(periodo);

    validarIntervalo(inicio, fim);

    const agora =
        Math.floor(Date.now() / PASSO_MS) * PASSO_MS;

    if (
        inicio % PASSO_MS !== 0 ||
        fim % PASSO_MS !== 0 ||
        fim > agora ||
        fim - inicio > configuracaoPeriodo.duracaoMs
    ) {
        throw new Error("Periodo de observacao invalido.");
    }

    console.log(
        `\n[Diagnostico] Servidor: ${servidor.idServidor}` +
        ` | Recurso: ${recurso} | Periodo: ${periodo}`
    );


    // 2. Configuração dos recursos e cache da requisição.
    const configuracoes = configurarRecursos(componentes);

    const parametros = {
        idEmpresa: servidor.idEmpresa,
        idAeroporto: servidor.fkAeroporto,
        token: servidor.token,

        cacheSeries: new Map(),

        metricasGold: {
            hits: 0,
            misses: 0,
            compartilhados: 0
        }
    };


    // 3. Contexto temporal necessário aos episódios.
    const configuracao = configuracoes[recurso];

    const possuiLimite = Number.isFinite(
        configuracao.limite
    );

    const contextoInicio = possuiLimite
        ? inicio - 60000
        : inicio;

    const contextoFim = possuiLimite
        ? Math.min(fim + 60000, agora)
        : fim;


    // 4. Recuperação paralela dos arquivos Gold.
    const consultas = [
        {
            inicio,
            fim
        }
    ];

    if (possuiLimite) {

        consultas.push({
            inicio: contextoInicio,
            fim: inicio
        });

        if (contextoFim > fim) {

            consultas.push({
                inicio: fim,
                fim: contextoFim
            });
        }
    }

    const [
        dados,
        contextoAnterior,
        contextoPosterior
    ] = await medir(

        "Gold e contexto em paralelo",

        () => Promise.all(

            consultas.map(intervalo =>
                carregarSeries({
                    ...parametros,
                    ...intervalo
                })
            )
        )
    );


    // 5. Agregação dos seis recursos.
    const agregacoes = await medir(

        "Agregacoes",

        () => agregarRecursos(dados, periodo)
    );

    let pontos = dados.recursos[recurso];


    // 6. Validação da qualidade pela Silver.
    if (possuiLimite) {

        const pontosComContexto = [
            ...(contextoAnterior?.recursos[recurso] || []),
            ...pontos,
            ...(contextoPosterior?.recursos[recurso] || [])
        ];

        if (pontosComContexto.length > 0) {

            const dadosValidados = await medir(

                "Validacao Silver",

                () => validarQualidade({
                    ...parametros,
                    dados: {
                        recursos: {
                            [recurso]: pontosComContexto
                        }
                    }
                })
            );

            pontos = dadosValidados.recursos[recurso];
        }
    }


    // 7. Identificação de episódios e cálculo dos KPIs.
    const analise = await medir(

        "Episodios e KPIs",

        () => analisarRecurso({
            pontos,
            recurso,
            limite: configuracao.limite,
            inicio,
            fim,
            fimObservacao: contextoFim
        })
    );

    for (const episodio of analise.episodios) {

        episodio.inicioTruncado =
            episodio.inicio === contextoInicio;

        episodio.fimTruncado =
            episodio.status === "fim_da_observacao";
    }


    // 8. Construção da resposta.
    // Mantém o contrato original da API.
    const resultado = {

        servidor: {
            idServidor: servidor.idServidor,
            nomeServidor: servidor.nomeServidor,
            idAeroporto: servidor.fkAeroporto
        },

        recurso,
        periodo,

        intervalo: {
            inicio,
            fim,
            passoMs: PASSO_MS,
            resolucaoMs: configuracaoPeriodo.resolucaoMs
        },

        configuracoes,

        cobertura: analise.cobertura,
        status: analise.status,

        kpis: analise.kpis,
        episodios: analise.episodios,
        agregacoes,

        leituras: pontos.filter(ponto =>
            ponto.timestamp >= inicio &&
            ponto.timestamp < fim
        ),

        datasEncontradas: dados.datasEncontradas,
        datasAusentes: dados.datasAusentes
    };


    // 9. Métricas do cache Gold.
    console.info("[Diagnostico] Cache Gold:", {
        ...parametros.metricasGold,
        ...cacheGold.resumo()
    });

    console.log(
        "[Diagnostico] Arquivos Gold consultados:",
        parametros.cacheSeries.size
    );

    console.log(
        "[Diagnostico] Leituras no periodo:",
        resultado.leituras.length
    );

    console.log(
        "[Diagnostico] Tempo total do servico:",
        `${Math.round(
            performance.now() - inicioProcessamento
        )} ms\n`
    );

    return resultado;
}


module.exports.configurarRecursos =
    configurarRecursos;

module.exports.obterDiagnostico =
    obterDiagnostico;
