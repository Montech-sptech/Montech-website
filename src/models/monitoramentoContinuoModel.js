var database = require("../database/config");
var { S3Client, GetObjectCommand, ListObjectsV2Command } = require("@aws-sdk/client-s3");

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

function dataHojeSaoPaulo(refMs) {
  var dt = refMs ? new Date(Number(refMs)) : new Date();
  if (isNaN(dt.getTime())) dt = new Date();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

function dataHojeDDMMAAAA() {
  var partes = dataHojeSaoPaulo().split("-");
  return `${partes[2]}-${partes[1]}-${partes[0]}`;
}

function buscarAtualS3(idEmpresa, idAeroporto, token) {
  return lerJsonS3(`03-gold/atual/${idEmpresa}/${idAeroporto}/${token}.json`);
}

async function buscarSeriesHojeS3(idEmpresa, idAeroporto, token, refMs) {
  var dataAlvo = dataHojeSaoPaulo(refMs);
  var res = await lerJsonS3(`03-gold/series/${idEmpresa}/${idAeroporto}/${token}/${dataAlvo}.json`);
  if (res || !refMs) return res;
  var hoje = dataHojeSaoPaulo();
  if (hoje === dataAlvo) return null;
  return lerJsonS3(`03-gold/series/${idEmpresa}/${idAeroporto}/${token}/${hoje}.json`);
}

async function buscarProcessosS3(idEmpresa, idAeroporto, token) {
  var gold = await lerJsonS3(`03-gold/processos/${idEmpresa}/${idAeroporto}/${token}.json`);
  if (gold) return gold;

  if (!BUCKET) return null;
  var prefixoSilver = `02-silver/${idEmpresa}/${idAeroporto}/${token}/${dataHojeDDMMAAAA()}/`;
  try {
    var lista = await s3Client.send(
      new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefixoSilver })
    );
    var arquivos = (lista.Contents || [])
      .filter(function (o) {
        return o.Key && o.Key.endsWith("-processos.json");
      })
      .sort(function (a, b) {
        return (a.Key < b.Key ? 1 : -1);
      });
    if (arquivos.length === 0) return null;
    return await lerJsonS3(arquivos[0].Key);
  } catch (err) {
    return null;
  }
}

module.exports = {
  listarServidoresPorAeroporto,
  listarLimitesPorServidor,
  buscarAtualS3,
  buscarSeriesHojeS3,
  buscarProcessosS3,
};
