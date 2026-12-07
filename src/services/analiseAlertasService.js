"use strict";

const s3Service = require("./s3Service");

const HISTORICO_DIAS = 365;
const HISTORICO_MS = HISTORICO_DIAS * 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const LEITURAS_CONCORRENTES = 8;
const cache = new Map();
const COMPONENTES = {
  UsoCPU_Geral: "CPU",
  Temperatura_CPU: "CPU",
  UsoRAM: "RAM",
  Swap_In: "RAM",
  Swap_Out: "RAM",
  Qtd_Processos: "RAM",
  UsoDisco: "Disco",
  Disco_Read_Bytes: "Disco",
  Disco_Write_Bytes: "Disco",
};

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

  for (const campo of ["limiteAtencao", "limiteCritico"]) {
    if (
      chamado[campo] !== undefined &&
      chamado[campo] !== null &&
      (typeof chamado[campo] !== "number" ||
        !Number.isFinite(chamado[campo]))
    ) {
      throw new Error(`Limite ${campo} do chamado invalido.`);
    }
  }

  if (
    chamado.unidadeMedida !== undefined &&
    chamado.unidadeMedida !== null &&
    typeof chamado.unidadeMedida !== "string"
  ) {
    throw new Error("Unidade de medida do chamado invalida.");
  }

  if (
    chamado.idServidor !== null &&
    (!Number.isSafeInteger(chamado.idServidor) ||
      chamado.idServidor !== servidor.idServidor)
  ) {
    throw new Error("O chamado pertence a outro servidor.");
  }

  let componente = null;
  if (chamado.nomeCodigo !== undefined && chamado.nomeCodigo !== null) {
    if (typeof chamado.nomeCodigo !== "string") {
      throw new Error("Codigo de componente do chamado invalido.");
    }

    componente = Object.prototype.hasOwnProperty.call(
      COMPONENTES,
      chamado.nomeCodigo,
    )
      ? COMPONENTES[chamado.nomeCodigo]
      : null;
  }

  return {
    dtInicio: chamado.dtInicio,
    tipoChamado: chamado.tipoChamado,
    componente,
    limiteAtencao: chamado.limiteAtencao ?? null,
    limiteCritico: chamado.limiteCritico ?? null,
    unidadeMedida: chamado.unidadeMedida ?? null,
  };
}

async function carregarAlertas(contexto, servidores, agora) {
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
  const alertas = [];
  let totalArquivos = 0;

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

        totalArquivos++;
        const validado = validarChamado(chamado, chave, servidor, contexto);

        if (validado.dtInicio < agora - HISTORICO_MS) {
          return null;
        }

        return {
          data: validado.dtInicio,
          servidor: {
            idServidor: servidor.idServidor,
            nomeServidor: servidor.nomeServidor,
          },
          componente: validado.componente,
          tipo: {
            ATENCAO: "Acompanhamento",
            PROGRESSIVO: "Progressivo",
            CRITICO: "Crítico",
          }[validado.tipoChamado],
          limiteAtencao: validado.limiteAtencao,
          limiteCritico: validado.limiteCritico,
          unidadeMedida: validado.unidadeMedida,
        };
      }),
    );

    alertas.push(...chamados.filter((chamado) => chamado !== null));
  }

  alertas.sort((a, b) => a.data - b.data);

  const alertasComponenteNaoClassificavel = alertas.filter(
    (alerta) => alerta.componente === null,
  ).length;

  return {
    alertas,
    totalServidores: servidores.length,
    arquivosGold: totalArquivos,
    atualizadoEm: Date.now(),
    historicoDias: HISTORICO_DIAS,
    componentesCompletos: alertasComponenteNaoClassificavel === 0,
    alertasComponenteNaoClassificavel,
  };
}

async function listarAlertas({ idEmpresa, idAeroporto, servidores }) {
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
    HISTORICO_MS,
    servidoresOrdenados
      .map((servidor) => `${servidor.idServidor}:${servidor.token}`)
      .join(","),
  ].join("|");
  const agora = Date.now();
  const entradaCache = cache.get(chaveCache);

  if (entradaCache && entradaCache.expiraEm > agora) {
    return entradaCache.promessa;
  }

  const promessa = carregarAlertas(contexto, servidoresOrdenados, agora);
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
  HISTORICO_DIAS,
  listarAlertas,
};
