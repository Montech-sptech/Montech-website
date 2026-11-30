	// Verificar a confiabilidade das leituras utilizando a camada Silver.
"use strict";

const {
    S3Client,
    GetObjectCommand
} = require("@aws-sdk/client-s3");

const clienteS3 = new S3Client({
    region: process.env.AWS_REGION || "us-east-1"
});

const COLUNAS = {
    cpu: "UsoCPU_Geral",
    ram: "UsoRAM",
    disco: "UsoDisco"
};

const formatador = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
});

// Reconstrui o caminho da Silver a partir
// do timestamp de uma leitura da Gold.
function obterReferencia(timestamp) {
    const partes = Object.fromEntries(
        formatador.formatToParts(
            new Date(timestamp)
        ).map(parte => [
            parte.type,
            parte.value
        ])
    );

    const data =
        `${partes.year}-${partes.month}-${partes.day}`;

    const dataPasta =
        `${partes.day}-${partes.month}-${partes.year}`;

    return {
        data,
        dataPasta,
        hora: partes.hour,
        minuto: partes.minute,

        timestampLocal:
            `${data} ${partes.hour}:` +
            `${partes.minute}:${partes.second}`
    };
}

function construirChave({
    idEmpresa,
    idAeroporto,
    token,
    timestamp
}) {
    const empresa = Number(idEmpresa);
    const aeroporto = Number(idAeroporto);

    if (
        !Number.isSafeInteger(empresa) ||
        empresa <= 0 ||
        !Number.isSafeInteger(aeroporto) ||
        aeroporto <= 0 ||
        typeof token !== "string" ||
        !/^[a-zA-Z0-9_-]+$/.test(token)
    ) {
        throw new Error(
            "Identificadores invalidos."
        );
    }

    const r = obterReferencia(timestamp);

    return (
        `02-silver/${empresa}/${aeroporto}/` +
        `${token}/${r.dataPasta}/${r.hora}/` +
        `${token}-${r.data}-${r.hora}-` +
        `${r.minuto}-components.csv`
    );
}

// Leitura do formato CSV observado na Silver:
// campos separados por ponto e virgula.
// Aceita campos entre aspas e aspas escapadas.
function separarLinha(linha) {
    const campos = [];

    let atual = "";
    let entreAspas = false;

    for (let i = 0; i < linha.length; i++) {
        const caractere = linha[i];

        if (caractere === '"') {
            if (
                entreAspas &&
                linha[i + 1] === '"'
            ) {
                atual += '"';
                i++;
            } else {
                entreAspas = !entreAspas;
            }
        } else if (
            caractere === ";" &&
            !entreAspas
        ) {
            campos.push(atual);
            atual = "";
        } else {
            atual += caractere;
        }
    }

    if (entreAspas) {
        throw new Error("CSV com aspas invalidas.");
    }

    campos.push(atual);

    return campos;
}

function interpretarCsv(csv) {
    const linhas = csv
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .filter(linha => linha.trim() !== "");

    if (linhas.length === 0) {
        return [];
    }

    const cabecalho = separarLinha(
        linhas[0]
    ).map(coluna => coluna.trim());

    if (!cabecalho.includes("TimeStamp")) {
        throw new Error(
            "TimeStamp ausente no CSV da Silver."
        );
    }

    return linhas.slice(1).map(linha => {
        const valores = separarLinha(linha);

        if (valores.length !== cabecalho.length) {
            throw new Error(
                "Quantidade de colunas divergente."
            );
        }

        return Object.fromEntries(
            cabecalho.map((coluna, indice) => [
                coluna,
                valores[indice]
            ])
        );
    });
}

async function lerCsv(chave) {
    if (!process.env.AWS_S3_BUCKET) {
        throw new Error(
            "AWS_S3_BUCKET nao configurado."
        );
    }

    try {
        const resposta = await clienteS3.send(
            new GetObjectCommand({
                Bucket: process.env.AWS_S3_BUCKET,
                Key: chave
            })
        );

        return await resposta.Body
            .transformToString("utf-8");

    } catch (erro) {
        if (
            erro.name === "NoSuchKey" ||
            erro.Code === "NoSuchKey"
        ) {
            return null;
        }

        throw erro;
    }
}

// Confirma a qualidade somente quando a leitura
// da Silver corresponde ao valor e timestamp da Gold.
function classificarQualidade(
    ponto,
    recurso,
    linha
) {
    const coluna = COLUNAS[recurso];

    if (!linha || !coluna) {
        return "desconhecida";
    }

    const bruto = linha[coluna];

    if (
        bruto === undefined ||
        bruto === null ||
        String(bruto).trim() === ""
    ) {
        return "desconhecida";
    }

    const valorSilver = Number(bruto);

    if (
        !Number.isFinite(valorSilver) ||
        !Number.isFinite(ponto.valor) ||
        Math.abs(valorSilver - ponto.valor) > 0.000001
    ) {
        return "desconhecida";
    }

    const flag = String(
        linha[`${coluna}_imputed`] ?? ""
    ).trim();

    if (flag === "0") {
        return "confirmada";
    }

    if (flag === "1") {
        return "imputada";
    }

    return "desconhecida";
}

// Limita o numero de requisicoes simultaneas.
async function executarEmLotes(
    itens,
    tamanho,
    executar
) {
    for (
        let i = 0;
        i < itens.length;
        i += tamanho
    ) {
        await Promise.all(
            itens.slice(i, i + tamanho)
                .map(executar)
        );
    }
}

async function validarQualidade({
    idEmpresa,
    idAeroporto,
    token,
    dados
}) {
    const grupos = new Map();

    // Preserva os dados originais.
    const recursos = Object.fromEntries(
        Object.entries(dados.recursos).map(
            ([recurso, pontos]) => [
                recurso,
                pontos.map(ponto => ({
                    ...ponto,
                    qualidade: "desconhecida"
                }))
            ]
        )
    );

    for (const recurso of Object.keys(COLUNAS)) {
        for (const ponto of recursos[recurso] || []) {
            const chave = construirChave({
                idEmpresa,
                idAeroporto,
                token,
                timestamp: ponto.timestamp
            });

            if (!grupos.has(chave)) {
                grupos.set(chave, []);
            }

            grupos.get(chave).push({
                recurso,
                ponto
            });
        }
    }

    await executarEmLotes(
        [...grupos.entries()],
        8,
        async ([chave, registros]) => {
            const csv = await lerCsv(chave);

            if (csv === null) {
                return;
            }

            const linhas = interpretarCsv(csv);
            const indice = new Map();

            for (const linha of linhas) {
                if (
                    Number(linha.IdAeroporto) !==
                    Number(idAeroporto)
                ) {
                    continue;
                }

                const timestamp = String(
                    linha.TimeStamp || ""
                ).trim();

                // Timestamps duplicados nao devem
                // confirmar a qualidade da leitura.
                if (indice.has(timestamp)) {
                    indice.set(timestamp, null);
                } else {
                    indice.set(timestamp, linha);
                }
            }

            for (const { recurso, ponto } of registros) {
                const referencia = obterReferencia(
                    ponto.timestamp
                );

                const linha = indice.get(
                    referencia.timestampLocal
                );

                ponto.qualidade = classificarQualidade(
                    ponto,
                    recurso,
                    linha
                );
            }
        }
    );

    return {
        ...dados,
        recursos
    };
}

module.exports = {
    construirChave,
    interpretarCsv,
    classificarQualidade,
    validarQualidade
};
