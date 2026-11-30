	// Identificar episódios de desvio e calcular as KPIs.
"use strict";

const PASSO_MS = 10000;
const DURACAO_MINIMA_MS = 60000;

// Somente leituras validas e nao imputadas
// podem confirmar um episodio.
function leituraConfirmada(ponto) {
    return (
        Number.isFinite(ponto.valor) &&
        ponto.qualidade === "confirmada"
    );
}

// Identifica episodios de desvio continuo.
function identificarEpisodios(
    pontos,
    limite,
    recurso,
    fimObservacao
) {
    if (!Number.isFinite(limite)) {
        return [];
    }

    const ordenados = [...pontos]
        .filter(ponto =>
            Number.isSafeInteger(ponto.timestamp) &&
            ponto.timestamp < fimObservacao
        )
        .sort((a, b) => a.timestamp - b.timestamp);

    const episodios = [];

    let sequencia = [];

    function finalizar(status) {
        if (!sequencia.length) {
            return;
        }

        const inicio = sequencia[0].timestamp;

        const fim =
            sequencia[sequencia.length - 1].timestamp +
            PASSO_MS;

        const duracaoMs = fim - inicio;

        if (duracaoMs >= DURACAO_MINIMA_MS) {
            episodios.push({
                id: `${recurso}-${inicio}`,
                recurso,
                inicio,
                fim,
                duracao: duracaoMs / 1000,
                pico: Math.max(
                    ...sequencia.map(p => p.valor)
                ),
                limite,
                status,
                ativo: false,
                interrompido:
                    status === "interrompido"
            });
        }

        sequencia = [];
    }

    for (const ponto of ordenados) {
        const anterior =
            sequencia[sequencia.length - 1];

        // Uma lacuna encerra a sequencia.
        if (
            anterior &&
            ponto.timestamp - anterior.timestamp !== PASSO_MS
        ) {
            finalizar("interrompido");
        }

        // Dados ausentes, imputados ou nao verificados
        // nao confirmam continuidade.
        if (!leituraConfirmada(ponto)) {
            finalizar("interrompido");
            continue;
        }

        // Igual ao limite nao constitui ultrapassagem.
        if (ponto.valor <= limite) {
            finalizar("encerrado");
            continue;
        }

        sequencia.push(ponto);
    }

    // O fim dos dados nao comprova normalizacao.
    if (sequencia.length) {
        const ultima =
            sequencia[sequencia.length - 1];

        finalizar(
            ultima.timestamp + PASSO_MS < fimObservacao
                ? "interrompido"
                : "fim_da_observacao"
        );
    }

    return episodios;
}

// Considera somente a parte do episodio
// dentro do periodo solicitado.
function episodiosNoPeriodo(
    episodios,
    pontos,
    inicio,
    fim
) {
    return episodios
        .filter(episodio =>
            episodio.inicio < fim &&
            episodio.fim > inicio
        )
        .map(episodio => {
            const inicioPeriodo = Math.max(
                episodio.inicio,
                inicio
            );

            const fimPeriodo = Math.min(
                episodio.fim,
                fim
            );

            const leituras = pontos.filter(ponto =>
                ponto.timestamp < fimPeriodo &&
                ponto.timestamp + PASSO_MS > inicioPeriodo &&
                leituraConfirmada(ponto) &&
                ponto.valor > episodio.limite
            );

            return {
                ...episodio,
                inicioPeriodo,
                fimPeriodo,
                duracaoPeriodo:
                    (fimPeriodo - inicioPeriodo) / 1000,
                picoPeriodo: leituras.length
                    ? Math.max(
                        ...leituras.map(p => p.valor)
                    )
                    : null
            };
        });
}

// Calcula os quatro indicadores da dashboard.
function calcularKpis(episodios, limite) {
    const tempoTotalEmDesvio = episodios.reduce(
        (total, episodio) =>
            total + episodio.duracaoPeriodo,
        0
    );

    const picos = episodios
        .map(episodio => episodio.picoPeriodo)
        .filter(Number.isFinite);

    const maiorPico = picos.length
        ? Math.max(...picos)
        : null;

    const maiorUltrapassagem =
        maiorPico === null ||
        !Number.isFinite(limite)
            ? null
            : Math.max(0, maiorPico - limite);

    const maisLongo = episodios.reduce(
        (maior, episodio) => {
            if (
                maior === null ||
                episodio.duracaoPeriodo >
                    maior.duracaoPeriodo
            ) {
                return episodio;
            }

            return maior;
        },
        null
    );

    return {
        tempoTotalEmDesvio,
        episodiosIdentificados: episodios.length,
        maiorUltrapassagem,
        maiorPico,
        episodioMaisLongo: maisLongo
            ? maisLongo.duracaoPeriodo
            : null,
        episodioMaisLongoDetalhes: maisLongo
    };
}

// Analisa um recurso dentro do periodo selecionado.
function analisarRecurso({
    pontos,
    recurso,
    limite,
    inicio,
    fim,
    fimObservacao = fim
}) {
    if (
        !Number.isSafeInteger(inicio) ||
        !Number.isSafeInteger(fim) ||
        !Number.isSafeInteger(fimObservacao) ||
        inicio >= fim ||
        fimObservacao < fim
    ) {
        throw new Error("Intervalo invalido.");
    }

    const leiturasPeriodo = pontos.filter(ponto =>
        ponto.timestamp < fim &&
        ponto.timestamp + PASSO_MS > inicio
    );

    const confirmadas = leiturasPeriodo.filter(
        leituraConfirmada
    );

    const segundosConfirmados = confirmadas.reduce(
        (total, ponto) => {
            const inicioLeitura = Math.max(
                ponto.timestamp,
                inicio
            );

            const fimLeitura = Math.min(
                ponto.timestamp + PASSO_MS,
                fim
            );

            return total +
                (fimLeitura - inicioLeitura) / 1000;
        },
        0
    );

    const cobertura = Math.min(
        1,
        segundosConfirmados / ((fim - inicio) / 1000)
    );

    let status;

    if (!Number.isFinite(limite)) {
        status = "sem_limite";
    } else if (!leiturasPeriodo.length) {
        status = "sem_dados";
    } else if (!confirmadas.length) {
        status = "qualidade_nao_verificada";
    } else if (cobertura < 1) {
        status = "cobertura_parcial";
    } else {
        status = "ok";
    }

    if (
        status === "sem_limite" ||
        status === "sem_dados" ||
        status === "qualidade_nao_verificada"
    ) {
        return {
            recurso,
            limite: limite ?? null,
            status,
            cobertura,
            episodios: [],
            kpis: {
                tempoTotalEmDesvio: null,
                episodiosIdentificados: null,
                maiorUltrapassagem: null,
                maiorPico: null,
                episodioMaisLongo: null,
                episodioMaisLongoDetalhes: null
            }
        };
    }

    const todosEpisodios = identificarEpisodios(
        pontos,
        limite,
        recurso,
        fimObservacao
    );

    const episodios = episodiosNoPeriodo(
        todosEpisodios,
        pontos,
        inicio,
        fim
    );

    return {
        recurso,
        limite,
        status,
        cobertura,
        episodios,
        kpis: calcularKpis(episodios, limite)
    };
}

module.exports = {
    identificarEpisodios,
    episodiosNoPeriodo,
    calcularKpis,
    analisarRecurso
};
