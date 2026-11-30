/**
 * Processamento do Diagnóstico Técnico — recupera séries Gold, agrega os seis recursos
 * e organiza os limites operacionais. Delega à Silver a validação da qualidade das leituras
 * e ao episodiosService a identificação dos episódios e o cálculo das KPIs.
 */
"use strict";

const {
    lerSerieDiaria
} = require("./s3Service");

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

// Cada período define a duração máxima da consulta e a resolução das agregações.
function obterPeriodo(periodo) {
    if (!Object.hasOwn(PERIODOS, periodo)) {
        throw new Error("Periodo invalido.");
    }

    return { ...PERIODOS[periodo] };
}

// Usa a data de São Paulo para localizar os arquivos diários da Gold.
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

// Enumera as datas que intersectam [início, fim), sem incluir o instante final.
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

// Reconstrói timestamps a partir do início e do passo de 10 s de cada série Gold.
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

                // Null representa uma lacuna; zero é uma leitura válida.
                if (!Number.isFinite(valor)) {
                    continue;
                }

                const mapa = mapas[recurso];

                // Duplicatas idênticas são consolidadas; valores conflitantes invalidam a série.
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

// Busca os arquivos diários e compartilha as Promises pelo cache da requisição.

async function carregarSeries({
    idEmpresa,
    idAeroporto,
    token,
    inicio,
    fim,
    cacheSeries = new Map()
}) {
    const datas = obterDatasDoPeriodo(inicio, fim);

    const arquivos = await Promise.all(
        datas.map(data => {
            const chave = `${idEmpresa}/${idAeroporto}/${token}/${data}`;

            if (!cacheSeries.has(chave)) {
                cacheSeries.set(
                    chave,
                    lerSerieDiaria({
                        idEmpresa,
                        idAeroporto,
                        token,
                        data
                    })
                );
            }

            return cacheSeries.get(chave);
        })
    );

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


// Interpola entre os valores ordenados na posição (n - 1) × percentil.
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

// Janelas sem leituras válidas mantêm as estatísticas nulas, não iguais a zero.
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

// Alinha as janelas ao timestamp e preserva as parciais e vazias.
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

// Mantém os seis recursos na mesma escala para permitir comparação.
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

// Relaciona os recursos aos códigos do MySQL. Sem código, não há limite mapeado.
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

// Converte limites DECIMAL do MySQL sem transformar um limite ausente em zero.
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

// Usa o limite de atenção para os episódios; o crítico permanece na configuração.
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

// Orquestra o diagnóstico de um servidor previamente autorizado pelo controller.

async function obterDiagnostico({
    servidor,
    componentes,
    recurso,
    periodo,
    inicio,
    fim
}) {
    const inicioProcessamento = performance.now();

    // Registra a latência de cada etapa para localizar gargalos.
    async function medir(etapa, executar) {
        const inicioEtapa = performance.now();

        try {
            return await executar();
        } finally {
            console.log(
                `[Diagnostico] ${etapa}:`,
                `${Math.round(performance.now() - inicioEtapa)} ms`
            );
        }
    }

    // 1. Valida os filtros e exige início e fim alinhados ao passo de 10 s.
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

    // 2. Configura os recursos e cria um cache restrito a esta requisição.
    const configuracoes = configurarRecursos(componentes);

    const parametros = {
        idEmpresa: servidor.idEmpresa,
        idAeroporto: servidor.fkAeroporto,
        token: servidor.token,
        cacheSeries: new Map()
    };


    // 3. Consulta até 60 s extras em cada borda para avaliar a continuidade dos episódios.
    const configuracao = configuracoes[recurso];
    const possuiLimite = Number.isFinite(configuracao.limite);

    const contextoInicio = possuiLimite
        ? inicio - 60000
        : inicio;

    const contextoFim = possuiLimite
        ? Math.min(fim + 60000, agora)
        : fim;

    // 4. Busca o período e o contexto em paralelo; o cache evita repetir downloads diários.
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

    const [dados, contextoAnterior, contextoPosterior] =
        await medir("Gold e contexto em paralelo", () =>
            Promise.all(
                consultas.map(intervalo =>
                    carregarSeries({
                        ...parametros,
                        ...intervalo
                    })
                )
            )
        );

    // 5. Agrega apenas o período solicitado, sem incluir o contexto dos episódios.
    const agregacoes = await medir("Agregacoes", () =>
        agregarRecursos(dados, periodo)
    );

    let pontos = dados.recursos[recurso];

    // 6. Verifica a Silver apenas para o recurso selecionado quando há limite operacional.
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

    // 7. Identifica episódios com o contexto, mas calcula as KPIs no período solicitado.
    const analise = await medir("Episodios e KPIs", () =>
        analisarRecurso({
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

    // 8. Retorna dados do período e a identificação pública do servidor, sem o token.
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

    // 9. Registra volume consultado e tempo total para diagnóstico de desempenho.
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
        `${Math.round(performance.now() - inicioProcessamento)} ms\n`
    );

    return resultado;
}


module.exports.configurarRecursos =
    configurarRecursos;

module.exports.obterDiagnostico =
    obterDiagnostico;
