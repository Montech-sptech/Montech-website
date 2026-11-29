var database = require("../database/config");
var { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");

var s3Client = new S3Client({
  region: process.env.AWS_REGION || "us-east-1",
});

var BUCKET = process.env.MONTECH_BUCKET;

function listarServidoresPorAeroporto(idAeroporto) {
  var instrucaoSql = `
    SELECT
      s.idServidor,
      s.token,
      s.nomeServidor,
      s.sistemaOperacional,
      s.fkAeroporto,
      a.fkEmpresa,
      a.codigoAeroporto
    FROM servidor s
    JOIN aeroporto a ON a.idAeroporto = s.fkAeroporto
    WHERE s.fkAeroporto = ${Number(idAeroporto)}
      AND s.statusAtividade = 1
    ORDER BY s.idServidor;
  `;
  return database.executar(instrucaoSql);
}

function listarLimitesPorServidor(idServidor) {
  var instrucaoSql = `
    SELECT
      c.nomeCodigo,
      sc.limiteAtencao,
      sc.limiteCritico
    FROM servidorcomponente sc
    JOIN componente c ON c.idComponente = sc.fkComponente
    WHERE sc.fkServidor = ${Number(idServidor)};
  `;
  return database.executar(instrucaoSql);
}

async function lerJsonS3(chave) {
  if (!BUCKET) {
    throw new Error("Variável MONTECH_BUCKET não configurada no .env");
  }
  try {
    var resp = await s3Client.send(
      new GetObjectCommand({ Bucket: BUCKET, Key: chave })
    );
    var texto = await resp.Body.transformToString("utf-8");
    return JSON.parse(texto);
  } catch (err) {
    if (err.name === "NoSuchKey" || err.$metadata?.httpStatusCode === 404) {
      return null;
    }
    throw err;
  }
}

function dataHojeSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function buscarAtualS3(idEmpresa, idAeroporto, token) {
  return lerJsonS3(`03-gold/atual/${idEmpresa}/${idAeroporto}/${token}.json`);
}

function buscarSeriesHojeS3(idEmpresa, idAeroporto, token) {
  var hoje = dataHojeSaoPaulo();
  return lerJsonS3(`03-gold/series/${idEmpresa}/${idAeroporto}/${token}/${hoje}.json`);
}

function buscarProcessosS3(idEmpresa, idAeroporto, token) {
  return lerJsonS3(`03-gold/processos/${idEmpresa}/${idAeroporto}/${token}.json`);
}

module.exports = {
  listarServidoresPorAeroporto,
  listarLimitesPorServidor,
  buscarAtualS3,
  buscarSeriesHojeS3,
  buscarProcessosS3,
};
