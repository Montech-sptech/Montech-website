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
  return process.env.AWS_S3_BUCKET;
}

async function buscarOrcamentoPretendido(idEmpresa, idAeroporto) {
  var instrucaoSql = `
    SELECT gastoVariavelPretendido
    FROM aeroporto
    WHERE idAeroporto = ${Number(idAeroporto)}
      AND fkEmpresa = ${Number(idEmpresa)}
    LIMIT 1;
  `;

  var resultado = await database.executar(instrucaoSql);

  if (!Array.isArray(resultado) || !resultado.length) {
    var erroOrcamentoNaoEncontrado = new Error(
      "Orcamento pretendido nao encontrado para o aeroporto informado.",
    );
    erroOrcamentoNaoEncontrado.code = "ORCAMENTO_NAO_ENCONTRADO";
    throw erroOrcamentoNaoEncontrado;
  }

  var valorOrcamento = Number(resultado[0].gastoVariavelPretendido);
  if (!Number.isFinite(valorOrcamento)) {
    var erroOrcamentoInvalido = new Error(
      "Orcamento pretendido invalido no banco para o aeroporto informado.",
    );
    erroOrcamentoInvalido.code = "ORCAMENTO_INVALIDO";
    throw erroOrcamentoInvalido;
  }

  return Number(valorOrcamento.toFixed(2));
}

async function buscarDashboardFinanceira(idEmpresa, idAeroporto) {
  var prefixo = obterPrefixoGold() + "/financeiro/" + idEmpresa + "/" + idAeroporto + "/";
  var [orcamentoPretendido, chaves] = await Promise.all([
    buscarOrcamentoPretendido(idEmpresa, idAeroporto),
    s3Service.listarChavesPorPrefixo(prefixo, {
      sufixo: ".json",
      apenasRaiz: false,
    }),
  ]);

  chaves.sort();

  var registros = await Promise.all(
    chaves.map(function (chave) {
      return s3Service.lerJsonS3(chave);
    }),
  );

  return registros.map(function (registro) {
    return {
      ...registro,
      orcamento_mensal_brl: orcamentoPretendido,
    };
  });
}

async function buscarRelatorioFinanceiro(idEmpresa, idAeroporto, periodo) {
  var bucket = obterBucketFinanceiro();
  if (!bucket) {
    throw new Error("Bucket S3 nao configurado para relatorios financeiros.");
  }

  var chavePrincipal = obterPrefixoGold() + "/relatorios/" + idEmpresa + "/" + idAeroporto + "/" + periodo + ".pdf";
  var resposta;

  console.log("Buscando relatorio financeiro no S3: " + chavePrincipal);
  console.log("Bucket: " + bucket);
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
  }
  var bytes = await resposta.Body.transformToByteArray();

  return {
    conteudo: Buffer.from(bytes),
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
