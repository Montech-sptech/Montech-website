var AWS = require("aws-sdk");


var configuracaoS3 = {
  region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "us-east-1",
};

if (process.env.S3_ENDPOINT) {
  configuracaoS3.endpoint = process.env.S3_ENDPOINT;
  configuracaoS3.s3ForcePathStyle = true;
}

var s3 = new AWS.S3(configuracaoS3);

var BUCKET_FINANCEIRO = process.env.S3_GOLD_BUCKET || "montech-datalake-4333";
var PREFIXO_GOLD = process.env.S3_GOLD_PREFIX || "03-gold";

async function listarObjetosFinanceiros(idEmpresa, idAeroporto) {
  var prefixo = PREFIXO_GOLD + "/" + idEmpresa + "/" + idAeroporto + "/financeiro/";
  var tokenContinuacao;
  var todosObjetos = [];

  do {
    var parametros = {
      Bucket: BUCKET_FINANCEIRO,
      Prefix: prefixo,
      ContinuationToken: tokenContinuacao,
    };

    var resposta = await s3.listObjectsV2(parametros).promise();
    var objetosPagina = (resposta.Contents || []).filter(function (objeto) {
      return objeto.Key && objeto.Key.endsWith(".json");
    });

    todosObjetos = todosObjetos.concat(objetosPagina);
    tokenContinuacao = resposta.IsTruncated ? resposta.NextContinuationToken : null;
  } while (tokenContinuacao);

  return todosObjetos;
}

async function lerJsonNoS3(chave) {
  var resposta = await s3
    .getObject({
      Bucket: BUCKET_FINANCEIRO,
      Key: chave,
    })
    .promise();

  var conteudo = resposta.Body ? resposta.Body.toString("utf-8") : "{}";
  return JSON.parse(conteudo);
}

async function baixarRelatorioFinanceiro(idEmpresa, idAeroporto, anoMes) {
  var chave =
    PREFIXO_GOLD +
    "/" +
    idEmpresa +
    "/" +
    idAeroporto +
    "/relatorios/" +
    anoMes +
    ".pdf";

  return s3
    .getObject({
      Bucket: BUCKET_FINANCEIRO,
      Key: chave,
    })
    .promise();
}

module.exports = {
  listarObjetosFinanceiros,
  lerJsonNoS3,
  baixarRelatorioFinanceiro,
};
