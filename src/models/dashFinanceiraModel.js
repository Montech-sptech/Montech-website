var s3Service = require("../services/s3Service");
var awsS3 = require("@aws-sdk/client-s3");
var database = require("../database/config");

var clienteS3 = new awsS3.S3Client({
  region: process.env.AWS_REGION || "us-east-1",
});

function obterPrefixoGold() {
  return process.env.S3_GOLD_PREFIX || "03-gold";
}

function obterBucketFinanceiro() {
  return process.env.AWS_S3_BUCKET || process.env.MONTECH_BUCKET || process.env.S3_GOLD_BUCKET;
}

function normalizarPeriodoRelatorio(periodo) {
  if (typeof periodo !== "string") {
    return null;
  }

  var periodoLimpo = periodo.trim();

  if (/^\d{6}$/.test(periodoLimpo)) {
    return periodoLimpo;
  }

  if (/^\d{4}-\d{2}$/.test(periodoLimpo)) {
    return periodoLimpo.replace("-", "");
  }

  return null;
}

async function buscarDashboardFinanceira(idEmpresa, idAeroporto) {
  var prefixo = obterPrefixoGold() + "/financeiro/" + idEmpresa + "/" + idAeroporto + "/";
  var chaves = await s3Service.listarChavesPorPrefixo(prefixo, {
    sufixo: ".json",
    apenasRaiz: false,
  });

  chaves.sort();

  return Promise.all(
    chaves.map(function (chave) {
      return s3Service.lerJsonS3(chave);
    }),
  );
}

async function buscarRelatorioFinanceiro(idEmpresa, idAeroporto, periodo) {
  var periodoArquivo = normalizarPeriodoRelatorio(periodo);
  if (!periodoArquivo) {
    var erroPeriodo = new Error("Periodo invalido. Utilize YYYY-MM ou YYYYMM.");
    erroPeriodo.code = "INVALID_PERIOD";
    throw erroPeriodo;
  }

  var bucket = obterBucketFinanceiro();
  if (!bucket) {
    throw new Error("Bucket S3 nao configurado para relatorios financeiros.");
  }

  var chavePrincipal =
    obterPrefixoGold() + "/relatorios" + idEmpresa + "/" + idAeroporto + "/" + periodoArquivo + ".pdf";
  var chaveAlternativa =
    obterPrefixoGold() + "/relatorios/" + idEmpresa + "/" + idAeroporto + "/" + periodoArquivo + ".pdf";
  var resposta;

  try {
    resposta = await clienteS3.send(
      new awsS3.GetObjectCommand({
        Bucket: bucket,
        Key: chavePrincipal,
      }),
    );
  } catch (erro) {
    var naoEncontrado =
      erro &&
      (erro.name === "NoSuchKey" ||
        erro.Code === "NoSuchKey" ||
        erro.code === "NoSuchKey" ||
        erro.$metadata?.httpStatusCode === 404);

    if (!naoEncontrado) {
      throw erro;
    }

    resposta = await clienteS3.send(
      new awsS3.GetObjectCommand({
        Bucket: bucket,
        Key: chaveAlternativa,
      }),
    );
  }
  var bytes = await resposta.Body.transformToByteArray();

  return {
    conteudo: Buffer.from(bytes),
    tipoConteudo: resposta.ContentType || "application/pdf",
    tamanho: resposta.ContentLength,
    nomeArquivo: periodoArquivo + ".pdf",
  };
}

async function atualizarOrcamentoMensal(idEmpresa, idAeroporto, orcamentoMensalBrl) {
  var instrucaoSql = `
    UPDATE aeroporto
    SET gastoVariavelPretendido = ${Number(orcamentoMensalBrl).toFixed(2)}
    WHERE idAeroporto = ${Number(idAeroporto)}
      AND fkEmpresa = ${Number(idEmpresa)};
  `;

  console.log("Executando a instrução SQL: \n" + instrucaoSql);
  return database.executar(instrucaoSql);
}

module.exports = {
  buscarDashboardFinanceira,
  buscarRelatorioFinanceiro,
  atualizarOrcamentoMensal,
};
