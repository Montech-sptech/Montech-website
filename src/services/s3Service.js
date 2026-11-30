	// Centralizar o acesso aos arquivos JSON da camada Gold no S3.
"use strict";

const {
    S3Client,
    GetObjectCommand
} = require("@aws-sdk/client-s3");

const clienteS3 = new S3Client({
    region: process.env.AWS_REGION || "us-east-1"
});

function obterBucket() {
    const bucket = process.env.AWS_S3_BUCKET;

    if (!bucket) {
        throw new Error("AWS_S3_BUCKET não configurado.");
    }

    return bucket;
}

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
        if (
            erro.name === "NoSuchKey" ||
            erro.Code === "NoSuchKey"
        ) {
            return null;
        }

        throw erro;
    }
}

// Recupera as séries temporais de um determinado dia.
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

// Recupera as agregações do diagnóstico.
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

module.exports = {
    lerSerieDiaria,
    lerDiagnosticoGold
};
