/**
 * Acesso à Gold no Amazon S3 — valida identificadores e lê arquivos JSON
 * de séries, diagnósticos e chamados com credenciais do ambiente.
 */
"use strict";

const {
    S3Client,
    GetObjectCommand,
    ListObjectsV2Command
} = require("@aws-sdk/client-s3");

const clienteS3 = new S3Client({
    region: process.env.AWS_REGION || "us-east-1"
});

function obterBucket() {
    const bucket = process.env.AWS_S3_BUCKET || process.env.MONTECH_BUCKET;

    if (!bucket) {
        throw new Error("AWS_S3_BUCKET não configurado.");
    }

    return bucket;
}

// Restringe os identificadores aceitos na composição dos caminhos do S3.
function validarIdentificadores(idEmpresa, idAeroporto, token) {
    const empresa = Number(idEmpresa);
    const aeroporto = Number(idAeroporto);

    if (
        !Number.isSafeInteger(empresa) ||
        empresa <= 0 ||
        !Number.isSafeInteger(aeroporto) ||
        aeroporto <= 0
    ) {
        throw new Error("Empresa ou aeroporto inválido.");
    }

    if (
        typeof token !== "string" ||
        !/^[a-zA-Z0-9_-]+$/.test(token)
    ) {
        throw new Error("Identificador do servidor inválido.");
    }

    return { empresa, aeroporto, token };
}

function validarData(data) {
    if (
        typeof data !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data)
    ) {
        throw new Error("Data inválida. Utilize YYYY-MM-DD.");
    }

    const dataConvertida = new Date(`${data}T00:00:00Z`);

    if (
        Number.isNaN(dataConvertida.getTime()) ||
        dataConvertida.toISOString().slice(0, 10) !== data
    ) {
        throw new Error("Data inexistente.");
    }

    return data;
}

async function lerJsonS3(chave) {
    const comando = new GetObjectCommand({
        Bucket: obterBucket(),
        Key: chave
    });

    try {
        const resposta = await clienteS3.send(comando);

        const conteudo =
            await resposta.Body.transformToString("utf-8");

        return JSON.parse(conteudo);

    } catch (erro) {
        // Ausência do objeto é tratada como falta de dados, não como erro de acesso.
        if (
            erro.name === "NoSuchKey" ||
            erro.Code === "NoSuchKey" ||
            erro.$metadata?.httpStatusCode === 404
        ) {
            return null;
        }

        throw erro;
    }
}

// Lista chaves sob um prefixo S3 com paginação, filtrando por sufixo e profundidade.
async function listarChavesPorPrefixo(prefixo, { sufixo = ".json", apenasRaiz = true } = {}) {
    const chaves = [];
    let continuationToken;

    do {
        const resposta = await clienteS3.send(
            new ListObjectsV2Command({
                Bucket: obterBucket(),
                Prefix: prefixo,
                ContinuationToken: continuationToken
            })
        );

        for (const objeto of resposta.Contents || []) {
            if (
                typeof objeto.Key !== "string" ||
                !objeto.Key.startsWith(prefixo)
            ) {
                continue;
            }

            const relativo = objeto.Key.slice(prefixo.length);

            if (
                relativo &&
                (!apenasRaiz || !relativo.includes("/")) &&
                (!sufixo || relativo.endsWith(sufixo))
            ) {
                chaves.push(objeto.Key);
            }
        }

        if (
            resposta.IsTruncated &&
            !resposta.NextContinuationToken
        ) {
            throw new Error(
                "A listagem de objetos no S3 foi truncada sem cursor."
            );
        }

        continuationToken = resposta.IsTruncated
            ? resposta.NextContinuationToken
            : undefined;
    } while (continuationToken);

    return chaves.sort();
}

// Lista somente arquivos JSON diretamente na partição de chamados do servidor.
async function listarChavesJsonChamados({
    idEmpresa,
    idAeroporto,
    token
}) {
    const ids = validarIdentificadores(
        idEmpresa,
        idAeroporto,
        token
    );
    const prefixo =
        `03-gold/chamados/${ids.empresa}/` +
        `${ids.aeroporto}/${ids.token}/`;

    return listarChavesPorPrefixo(prefixo, {
        sufixo: ".json",
        apenasRaiz: true
    });
}

// Lê a série diária de um servidor na partição empresa/aeroporto/token.
async function lerSerieDiaria({
    idEmpresa,
    idAeroporto,
    token,
    data
}) {
    const ids = validarIdentificadores(
        idEmpresa,
        idAeroporto,
        token
    );

    const dataValidada = validarData(data);

    const chave =
        `03-gold/series/` +
        `${ids.empresa}/` +
        `${ids.aeroporto}/` +
        `${ids.token}/` +
        `${dataValidada}.json`;

    return lerJsonS3(chave);
}

// Lê o JSON de agregações disponível na Gold; o diagnóstico atual usa as séries diárias.
async function lerDiagnosticoGold({
    idEmpresa,
    idAeroporto,
    token
}) {
    const ids = validarIdentificadores(
        idEmpresa,
        idAeroporto,
        token
    );

    const chave =
        `03-gold/diagnostico/` +
        `${ids.empresa}/` +
        `${ids.aeroporto}/` +
        `${ids.token}.json`;

    return lerJsonS3(chave);
}

// Lê o JSON atual de um servidor na camada Gold.
async function lerAtualGold({
    idEmpresa,
    idAeroporto,
    token
}) {
    const ids = validarIdentificadores(
        idEmpresa,
        idAeroporto,
        token
    );

    const chave =
        `03-gold/atual/` +
        `${ids.empresa}/` +
        `${ids.aeroporto}/` +
        `${ids.token}.json`;

    return lerJsonS3(chave);
}

// Lê o JSON de processos de um servidor na camada Gold.
async function lerProcessosGold({
    idEmpresa,
    idAeroporto,
    token
}) {
    const ids = validarIdentificadores(
        idEmpresa,
        idAeroporto,
        token
    );

    const chave =
        `03-gold/processos/` +
        `${ids.empresa}/` +
        `${ids.aeroporto}/` +
        `${ids.token}.json`;

    return lerJsonS3(chave);
}

module.exports = {
    lerSerieDiaria,
    lerDiagnosticoGold,
    lerAtualGold,
    lerProcessosGold,
    listarChavesPorPrefixo,
    listarChavesJsonChamados,
    lerJsonS3
};