/**
 * Lê e valida chamados da Gold para os indicadores da dashboard gerencial.
 */
"use strict";

const s3Service = require("./s3Service");

const CACHE_TTL_MS = 15 * 60 * 1000;
const HISTORICO_MS = 90 * 24 * 60 * 60 * 1000;
const LEITURAS_CONCORRENTES = 8;
const cache = new Map();

function validarId(valor, nome) {
  if (!Number.isSafeInteger(valor) || valor <= 0) {
    throw new Error(`${nome} invalido.`);
  }

  return valor;
}

function validarChamado(chamado, chave, servidor, contexto) {
  if (!chamado || typeof chamado !== "object" || Array.isArray(chamado)) {
    throw new Error("Arquivo de chamado com formato invalido.");
  }

  const nomeArquivo = chave
    .slice(chave.lastIndexOf("/") + 1)
    .replace(/\.json$/, "");

  if (
    chamado.versao !== 1 ||
    typeof chamado.chaveJira !== "string" ||
    chamado.chaveJira !== nomeArquivo
  ) {
    throw new Error("Identificacao ou versao do chamado invalida.");
  }

  if (
    !["ABERTO", "FECHADO"].includes(chamado.statusChamado) ||
    !["ATENCAO", "CRITICO", "PROGRESSIVO"].includes(chamado.tipoChamado)
  ) {
    throw new Error("Status ou tipo do chamado invalido.");
  }

  if (
    !Number.isSafeInteger(chamado.idEmpresa) ||
    chamado.idEmpresa !== contexto.idEmpresa ||
    !Number.isSafeInteger(chamado.idAeroporto) ||
    chamado.idAeroporto !== contexto.idAeroporto ||
    chamado.token !== servidor.token
  ) {
    throw new Error("O chamado nao corresponde a sua particao S3.");
  }

  if (
    !Number.isSafeInteger(chamado.dtInicio) ||
    chamado.dtInicio < 0 ||
    (chamado.dtFim !== null &&
      (!Number.isSafeInteger(chamado.dtFim) ||
        chamado.dtFim < chamado.dtInicio))
  ) {
    throw new Error("Intervalo de datas do chamado invalido.");
  }

  if (
    (chamado.statusChamado === "ABERTO" && chamado.dtFim !== null) ||
    (chamado.statusChamado === "FECHADO" && chamado.dtFim === null)
  ) {
    throw new Error("Status e data de fechamento inconsistentes.");
  }

  if (typeof chamado.reincidente !== "boolean") {
    throw new Error("Indicador de reincidencia invalido.");
  }

  if (
    chamado.idServidor !== null &&
    (!Number.isSafeInteger(chamado.idServidor) ||
      chamado.idServidor !== servidor.idServidor)
  ) {
    throw new Error("O chamado pertence a outro servidor.");
  }

  const severidadePorTipo = {
    ATENCAO: "atencao",
    CRITICO: "critico",
    PROGRESSIVO: "critico",
  };
  const severidade = severidadePorTipo[chamado.tipoChamado];

  return {
    idServidor: servidor.idServidor,
    dtInicio: chamado.dtInicio,
    dtFim: chamado.dtFim,
    severidade,
    statusChamado: chamado.statusChamado,
    reincidente: chamado.reincidente,
  };
}

async function carregarIncidentes(contexto, servidores, agora) {
  const listas = await Promise.all(
    servidores.map(async (servidor) => ({
      servidor,
      chaves: await s3Service.listarChavesJsonChamados({
        idEmpresa: contexto.idEmpresa,
        idAeroporto: contexto.idAeroporto,
        token: servidor.token,
      }),
    })),
  );
  const arquivos = listas.flatMap(({ servidor, chaves }) =>
    chaves.map((chave) => ({ servidor, chave })),
  );
  const incidentes = [];

  for (
    let inicioLote = 0;
    inicioLote < arquivos.length;
    inicioLote += LEITURAS_CONCORRENTES
  ) {
    const lote = arquivos.slice(inicioLote, inicioLote + LEITURAS_CONCORRENTES);
    const chamados = await Promise.all(
      lote.map(async ({ servidor, chave }) => {
        const chamado = await s3Service.lerJsonS3(chave);

        if (chamado === null) {
          return null;
        }

        const validado = validarChamado(chamado, chave, servidor, contexto);

        return validado.dtInicio >= agora - HISTORICO_MS ? validado : null;
      }),
    );

    incidentes.push(...chamados.filter((chamado) => chamado !== null));
  }

  incidentes.sort((a, b) => a.dtInicio - b.dtInicio);

  return {
    incidentes,
    totalServidores: servidores.length,
    atualizadoEm: Date.now(),
  };
}

async function listarIncidentes({ idEmpresa, idAeroporto, servidores }) {
  const contexto = {
    idEmpresa: validarId(idEmpresa, "Empresa"),
    idAeroporto: validarId(idAeroporto, "Aeroporto"),
  };

  if (!Array.isArray(servidores)) {
    throw new Error("Lista de servidores invalida.");
  }

  const servidoresValidados = servidores.map((servidor) => ({
    idServidor: validarId(Number(servidor.idServidor), "Servidor"),
    nomeServidor: servidor.nomeServidor,
    token: servidor.token,
  }));

  if (
    servidoresValidados.some(
      (servidor) =>
        typeof servidor.nomeServidor !== "string" ||
        typeof servidor.token !== "string",
    )
  ) {
    throw new Error("Identificacao do servidor invalida.");
  }

  const servidoresOrdenados = servidoresValidados.sort(
    (a, b) => a.idServidor - b.idServidor,
  );
  const chaveCache = [
    contexto.idEmpresa,
    contexto.idAeroporto,
    servidoresOrdenados
      .map((servidor) => `${servidor.idServidor}:${servidor.token}`)
      .join(","),
  ].join("|");
  const agora = Date.now();
  const entradaCache = cache.get(chaveCache);

  if (entradaCache && entradaCache.expiraEm > agora) {
    return entradaCache.promessa;
  }

  const promessa = carregarIncidentes(contexto, servidoresOrdenados, agora);
  cache.set(chaveCache, {
    expiraEm: agora + CACHE_TTL_MS,
    promessa,
  });

  try {
    return await promessa;
  } catch (erro) {
    if (cache.get(chaveCache)?.promessa === promessa) {
      cache.delete(chaveCache);
    }

    throw erro;
  }
}

module.exports = {
  listarIncidentes,
};
