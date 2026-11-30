var s3connect = require("../database/S3connect");

// Devolve os JSONs do S3 exatamente como foram gerados (formato do DashBilling.md),
// um por mês, em ordem crescente de período. O front-end só plota.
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

module.exports = {
  buscarDashboardFinanceira,
};