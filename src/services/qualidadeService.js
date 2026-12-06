
/**
 * Qualidade das leituras.
 *
 * Consulta a Silver para verificar os valores da Gold
 * e suas flags de imputação.
 *
 * Reutiliza os arquivos interpretados em um cache interno.
 */

"use strict";

const {
    S3Client,
    GetObjectCommand
} = require("@aws-sdk/client-s3");

const {
    cacheSilver,
    chaveCache,
    ttlObjeto,
    concorrenciaSilver,
    limitarSilver,
    executarComWorkers
} = require("./cacheDiagnosticoService");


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


// Converte o timestamp para o horário local da Silver.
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
        throw new Error("Identificadores invalidos.");
    }

    const r = obterReferencia(timestamp);

    return (
        `02-silver/${empresa}/${aeroporto}/` +
        `${token}/${r.dataPasta}/${r.hora}/` +
        `${token}-${r.data}-${r.hora}-` +
        `${r.minuto}-components.csv`
    );
}


// Interpreta campos CSV separados por ponto e vírgula.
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


// Recupera um CSV diretamente do S3.
async function lerCsv(bucket, chave) {

    if (!bucket) {
        throw new Error(
            "AWS_S3_BUCKET nao configurado."
        );
    }

    try {

        const resposta = await clienteS3.send(
            new GetObjectCommand({
                Bucket: bucket,
                Key: chave
            })
        );

        return await resposta.Body
            .transformToString("utf-8");

    } catch (erro) {

        // Ausência do arquivo mantém a qualidade desconhecida.
        if (
            erro.name === "NoSuchKey" ||
            erro.Code === "NoSuchKey"
        ) {
            return null;
        }

        // Outros erros não são tratados como ausência de dados.
        throw erro;
    }
}


// Classifica a qualidade comparando Silver e Gold.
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

    // Preserva a tolerância numérica original.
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


// Recupera ou constrói o índice compacto de um CSV Silver.
async function obterIndiceSilver(
    bucket,
    chave,
    idAeroporto,
    timestamp,
    metricas
) {

    if (!bucket) {
        throw new Error("AWS_S3_BUCKET nao configurado.");
    }

    return cacheSilver.obter(

        chaveCache(bucket, chave),

        () => limitarSilver(async () => {

            const csv = await lerCsv(bucket, chave);

            if (csv === null) {
                return null;
            }

            const indice = new Map();

            for (const linha of interpretarCsv(csv)) {

                // Preserva a validação do aeroporto.
                if (
                    Number(linha.IdAeroporto) !==
                    Number(idAeroporto)
                ) {
                    continue;
                }

                const horario = String(
                    linha.TimeStamp || ""
                ).trim();

                // Timestamps duplicados não confirmam leituras.
                if (indice.has(horario)) {

                    indice.set(horario, null);

                    continue;
                }

                // Armazena somente as informações necessárias.
                // O mesmo objeto poderá atender CPU, RAM e disco.
                const compacta = {};

                for (const coluna of Object.values(COLUNAS)) {

                    compacta[coluna] =
                        linha[coluna];

                    compacta[`${coluna}_imputed`] =
                        linha[`${coluna}_imputed`];
                }

                indice.set(horario, compacta);
            }

            return indice;
        }),

        // Os últimos 15 minutos são tratados como dados recentes.
        valor => ttlObjeto(
            bucket,
            Date.now() - timestamp < 15 * 60000,
            valor
        ),

        metricas
    );
}


async function validarQualidade({
    idEmpresa,
    idAeroporto,
    token,
    dados
}) {

    const grupos = new Map();

    // Preserva as leituras originais.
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

    // Agrupa as leituras pelo respectivo arquivo Silver.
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

    const metricas = {
        hits: 0,
        misses: 0,
        compartilhados: 0
    };

    const bucket = process.env.AWS_S3_BUCKET;

    // Workers contínuos substituem os lotes sequenciais.
    await executarComWorkers(

        [...grupos.entries()],

        concorrenciaSilver,

        async ([chave, registros]) => {

            const indice = await obterIndiceSilver(
                bucket,
                chave,
                idAeroporto,
                registros[0].ponto.timestamp,
                metricas
            );

            if (indice === null) {
                return;
            }

            for (const { recurso, ponto } of registros) {

                const referencia = obterReferencia(
                    ponto.timestamp
                );

                ponto.qualidade = classificarQualidade(
                    ponto,
                    recurso,
                    indice.get(referencia.timestampLocal)
                );
            }
        }
    );

    // Permite avaliar o reaproveitamento dos objetos.
    console.info("[Diagnostico] Cache Silver:", {
        arquivos: grupos.size,
        ...metricas,
        ...cacheSilver.resumo()
    });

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
