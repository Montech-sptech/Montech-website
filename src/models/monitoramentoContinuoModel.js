var database = require("../database/config");
var s3Service = require("../services/s3Service");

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
  return s3Service.lerAtualGold({ idEmpresa, idAeroporto, token });
}

async function buscarSeriesHojeS3(idEmpresa, idAeroporto, token, refMs) {
  var dataAlvo = dataHojeSaoPaulo(refMs);
  var res = await s3Service.lerSerieDiaria({
    idEmpresa,
    idAeroporto,
    token,
    data: dataAlvo,
  });
  if (res || !refMs) return res;
  var hoje = dataHojeSaoPaulo();
  if (hoje === dataAlvo) return null;
  return s3Service.lerSerieDiaria({
    idEmpresa,
    idAeroporto,
    token,
    data: hoje,
  });
}

async function buscarProcessosS3(idEmpresa, idAeroporto, token) {
  var gold = await s3Service.lerProcessosGold({ idEmpresa, idAeroporto, token });
  if (gold) return gold;

  var prefixoSilver = `02-silver/${idEmpresa}/${idAeroporto}/${token}/${dataHojeDDMMAAAA()}/`;
  try {
    var arquivos = await s3Service.listarChavesPorPrefixo(prefixoSilver, {
      sufixo: "-processos.json",
      apenasRaiz: false,
    });
    if (arquivos.length === 0) return null;
    arquivos.sort(function (a, b) {
      return a < b ? 1 : -1;
    });
    return await s3Service.lerJsonS3(arquivos[0]);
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
