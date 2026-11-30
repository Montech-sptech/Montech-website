/**
 * Episódios e KPIs — identifica desvios contínuos acima do limite operacional.
 * Considera apenas leituras confirmadas e recorta os indicadores ao período solicitado.
 * Opera sobre dados recebidos, sem consultas ao banco ou ao S3.
 */
"use strict";

// Cada ponto representa um intervalo de 10 s; seis intervalos contínuos formam 60 s.
const PASSO_MS = 10000;
const DURACAO_MINIMA_MS = 60000;

// Somente valores finitos com qualidade confirmada sustentam um episódio.
function leituraConfirmada(ponto) {
    return (
        Number.isFinite(ponto.valor) &&
        ponto.qualidade === "confirmada"
    );
}

// Agrupa leituras consecutivas estritamente acima do limite operacional.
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

        // O último ponto também representa um intervalo completo de coleta.
        const fim =
            sequencia[sequencia.length - 1].timestamp +
            PASSO_MS;

        const duracaoMs = fim - inicio;

        // Exclui picos isolados e sequências com menos de 60 s.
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

        // Um salto no timestamp interrompe a continuidade, sem provar recuperação.
        if (
            anterior &&
            ponto.timestamp - anterior.timestamp !== PASSO_MS
        ) {
            finalizar("interrompido");
        }

        // Leituras imputadas ou não verificadas também interrompem a sequência.
        if (!leituraConfirmada(ponto)) {
            finalizar("interrompido");
            continue;
        }

        // Uma leitura confirmada no limite ou abaixo dele encerra o desvio.
        if (ponto.valor <= limite) {
            finalizar("encerrado");
            continue;
        }

        sequencia.push(ponto);
    }

    // Distingue uma lacuna antes do fim da observação de um desvio na borda final.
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

// Recorta duração e pico ao período solicitado, sem perder o contexto do episódio.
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

// Soma as durações recortadas e calcula quantidade, maior ultrapassagem e maior duração.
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

// Calcula cobertura e indicadores, distinguindo ausência de evidência de ausência de episódios.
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

    // Cobertura é a fração do tempo com leituras confirmadas, inclusive fora de desvio.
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

    // Sem limite ou evidência suficiente, os indicadores ficam indisponíveis (null).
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
