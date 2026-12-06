// Testa caminhos Silver, interpretação CSV e qualidade das leituras sem consultar o S3 real.
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
    construirChave,
    interpretarCsv,
    classificarQualidade,
    validarQualidade
} = require("../../src/services/qualidadeService");

const { S3Client } = require("@aws-sdk/client-s3");

const INICIO = Date.parse("2026-11-29T19:19:00-03:00");

const ponto = {
    timestamp: INICIO,
    valor: 92.8
};

const linha = {
    TimeStamp: "2026-11-29 19:19:00",
    IdAeroporto: "1",
    UsoRAM: "92.8",
    UsoRAM_imputed: "0"
};

test("Constroi o caminho correto da Silver", () => {
    const chave = construirChave({
        idEmpresa: 1,
        idAeroporto: 1,
        token: "TOKEN_TESTE",
        timestamp: INICIO
    });

    assert.equal(
        chave,
        "02-silver/1/1/TOKEN_TESTE/29-11-2026/19/" +
        "TOKEN_TESTE-2026-11-29-19-19-components.csv"
    );
});

test("Rejeita identificadores invalidos", () => {
    assert.throws(
        () => construirChave({
            idEmpresa: 1,
            idAeroporto: 1,
            token: "../invalido",
            timestamp: INICIO
        }),
        /Identificadores invalidos/
    );
});

test("Interpreta CSV separado por ponto e virgula", () => {
    const csv =
        "TimeStamp;IdAeroporto;UsoRAM;UsoRAM_imputed\n" +
        "2026-11-29 19:19:00;1;92.8;0";

    assert.deepEqual(interpretarCsv(csv), [linha]);
});

test("Interpreta campos CSV entre aspas", () => {
    const resultado = interpretarCsv(
        'TimeStamp;Observacao\n' +
        '2026-11-29 19:19:00;"Texto; com separador"'
    );

    assert.equal(
        resultado[0].Observacao,
        "Texto; com separador"
    );
});

test("Rejeita CSV sem TimeStamp", () => {
    assert.throws(
        () => interpretarCsv("UsoRAM;IdAeroporto\n90;1"),
        /TimeStamp ausente/
    );
});

test("Rejeita quantidade divergente de colunas", () => {
    assert.throws(
        () => interpretarCsv("TimeStamp;UsoRAM\n2026-11-29"),
        /Quantidade de colunas divergente/
    );
});

test("Confirma leitura correspondente sem imputacao", () => {
    assert.equal(
        classificarQualidade(ponto, "ram", linha),
        "confirmada"
    );
});

test("Classifica corretamente leitura imputada", () => {
    assert.equal(
        classificarQualidade(ponto, "ram", {
            ...linha,
            UsoRAM_imputed: "1"
        }),
        "imputada"
    );
});

test("Nao confirma leitura com valor divergente", () => {
    assert.equal(
        classificarQualidade(ponto, "ram", {
            ...linha,
            UsoRAM: "50"
        }),
        "desconhecida"
    );
});

test("Nao confirma leitura com valor ausente", () => {
    assert.equal(
        classificarQualidade(ponto, "ram", {
            ...linha,
            UsoRAM: ""
        }),
        "desconhecida"
    );
});

test("Nao confirma leitura sem flag de qualidade", () => {
    assert.equal(
        classificarQualidade(ponto, "ram", {
            ...linha,
            UsoRAM_imputed: ""
        }),
        "desconhecida"
    );
});

test("Preserva zero como leitura valida", () => {
    assert.equal(
        classificarQualidade(
            { timestamp: INICIO, valor: 0 },
            "ram",
            {
                ...linha,
                UsoRAM: "0"
            }
        ),
        "confirmada"
    );
});

test("Mantem qualidade desconhecida sem registro Silver", () => {
    assert.equal(
        classificarQualidade(ponto, "ram", null),
        "desconhecida"
    );
});

test("Nao confirma recursos sem mapeamento de qualidade", () => {
    for (const recurso of ["swap", "rede", "temperatura"]) {
        assert.equal(
            classificarQualidade(ponto, recurso, linha),
            "desconhecida"
        );
    }
});

// Simula os arquivos Silver e restaura o ambiente após o teste.
function simularSilver(t, registros) {
    const { cacheSilver } = require(
        "../../src/services/cacheDiagnosticoService"
    );

    cacheSilver.limpar();

    t.after(() => cacheSilver.limpar());
    const bucketOriginal = process.env.AWS_S3_BUCKET;

    process.env.AWS_S3_BUCKET = "bucket-teste";

    t.after(() => {
        if (bucketOriginal === undefined) {
            delete process.env.AWS_S3_BUCKET;
        } else {
            process.env.AWS_S3_BUCKET = bucketOriginal;
        }
    });

    const csv = [
        "TimeStamp;IdAeroporto;UsoRAM;UsoRAM_imputed",
        ...registros
    ].join("\n");

    return t.mock.method(
        S3Client.prototype,
        "send",
        async () => ({
            Body: {
                transformToString: async () => csv
            }
        })
    );
}

async function validarPonto() {
    return validarQualidade({
        idEmpresa: 1,
        idAeroporto: 1,
        token: "TOKEN_TESTE",
        dados: {
            recursos: {
                ram: [{ ...ponto }]
            }
        }
    });
}

test("Valida qualidade utilizando Silver simulada", async t => {
    const s3 = simularSilver(t, [
        "2026-11-29 19:19:00;1;92.8;0"
    ]);

    const resultado = await validarPonto();

    assert.equal(
        resultado.recursos.ram[0].qualidade,
        "confirmada"
    );

    assert.equal(s3.mock.callCount(), 1);
});

test("Nao confirma registros de outro aeroporto", async t => {
    simularSilver(t, [
        "2026-11-29 19:19:00;2;92.8;0"
    ]);

    const resultado = await validarPonto();

    assert.equal(
        resultado.recursos.ram[0].qualidade,
        "desconhecida"
    );
});

test("Nao confirma timestamps duplicados na Silver", async t => {
    simularSilver(t, [
        "2026-11-29 19:19:00;1;92.8;0",
        "2026-11-29 19:19:00;1;92.8;0"
    ]);

    const resultado = await validarPonto();

    assert.equal(
        resultado.recursos.ram[0].qualidade,
        "desconhecida"
    );
});

test("Preserva os dados originais durante a validacao", async t => {
    simularSilver(t, [
        "2026-11-29 19:19:00;1;92.8;0"
    ]);

    const dados = {
        recursos: {
            ram: [{
                ...ponto,
                qualidade: "desconhecida"
            }]
        }
    };

    const resultado = await validarQualidade({
        idEmpresa: 1,
        idAeroporto: 1,
        token: "TOKEN_TESTE",
        dados
    });

    assert.equal(
        dados.recursos.ram[0].qualidade,
        "desconhecida"
    );

    assert.equal(
        resultado.recursos.ram[0].qualidade,
        "confirmada"
    );
});
