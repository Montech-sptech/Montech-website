var s3connect = require("../database/S3connect");
var database = require("../database/config");

async function buscarDashboardFinanceira(idEmpresa, idAeroporto) {
  var objetos = await s3connect.listarObjetosFinanceiros(idEmpresa, idAeroporto);

  objetos.sort(function (a, b) {
    return new Date(a.LastModified) - new Date(b.LastModified);
  });

  return Promise.all(
    objetos.map(function (objeto) {
      return s3connect.lerJsonNoS3(objeto.Key);
    }),
  );
}

async function buscarRelatorioFinanceiro(idEmpresa, idAeroporto, periodo) {
  var resposta = await s3connect.baixarRelatorioFinanceiro(idEmpresa, idAeroporto, periodo);

  return {
    conteudo: resposta.Body || Buffer.alloc(0),
    tipoConteudo: resposta.ContentType || "application/pdf",
    tamanho: resposta.ContentLength,
    nomeArquivo: periodo + ".pdf",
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
