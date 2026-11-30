/**
 * Acesso ao MySQL para o Diagnóstico Técnico: servidores, componentes, limites e permissões.
 * Fornece os dados relacionais; a autorização e os cálculos são tratados nas demais camadas.
 */
"use strict";

const mysql = require("mysql2/promise");

// Pool dedicado a consultas parametrizadas, com até cinco conexões simultâneas.
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE || process.env.DB_NAME,
    port: Number(process.env.DB_PORT || 3306),
    waitForConnections: true,
    connectionLimit: 5
});

// Lista os servidores ativos de um aeroporto.
async function listarServidores(idAeroporto) {
    const sql = `
  SELECT
    s.idServidor,
    s.nomeServidor,
    s.intervaloColeta,
    s.statusAtividade,
    s.fkAeroporto
  FROM servidor s
  WHERE s.fkAeroporto = ?
    AND s.statusAtividade = 1
  ORDER BY s.nomeServidor
`;

    const [linhas] = await pool.execute(sql, [idAeroporto]);
    return linhas;
}

// Recupera a identificação e o token usado internamente para localizar dados no S3.

async function buscarServidor(idServidor) {
  const sql = `
    SELECT
      s.idServidor,
      s.token,
      s.nomeServidor,
      s.intervaloColeta,
      s.fkAeroporto,
      a.nome AS nomeAeroporto,
      e.idEmpresa
    FROM servidor s
    INNER JOIN aeroporto a
      ON a.idAeroporto = s.fkAeroporto
    INNER JOIN empresa e
      ON e.idEmpresa = a.fkEmpresa
    WHERE s.idServidor = ?
      AND s.statusAtividade = 1
  `;

  const [linhas] = await pool.execute(sql, [idServidor]);
  return linhas[0] || null;
}


// Busca componentes e limites cadastrados para o servidor.
async function listarComponentes(idServidor) {
    const sql = `
    SELECT
      c.idComponente,
      c.nomeComponente,
      c.nomeCodigo,
      c.unidadeMedida,
      sc.limiteAtencao,
      sc.limiteCritico
    FROM servidorcomponente sc
    INNER JOIN componente c
      ON c.idComponente = sc.fkComponente
    WHERE sc.fkServidor = ?
    ORDER BY c.nomeComponente
  `;

    const [linhas] = await pool.execute(sql, [idServidor]);
    return linhas;
}

module.exports = {
    listarServidores,
    buscarServidor,
    listarComponentes
};


// Recupera situação do usuário, cargo e empresa, permissões e vínculos ativos de visualização.
async function buscarContextoAutorizacao(idUsuario) {
    if (
        !Number.isSafeInteger(idUsuario) ||
        idUsuario <= 0
    ) {
        return null;
    }

    const sqlUsuario = `
        SELECT
            u.idUsuario,
            u.fkAeroporto AS idAeroporto,
            u.fkCargo AS idCargo,
            u.statusAtividade AS statusUsuario,
            a.fkEmpresa AS idEmpresa,
            a.statusAtividade AS statusAeroporto,
            c.nome AS nomeCargo,
            c.statusAtividade AS statusCargo,
            c.empresa_idEmpresa AS empresaCargo
        FROM usuario u
        INNER JOIN aeroporto a
            ON a.idAeroporto = u.fkAeroporto
        INNER JOIN cargo c
            ON c.idCargo = u.fkCargo
        WHERE u.idUsuario = ?
    `;

    const [usuarios] = await pool.execute(
        sqlUsuario,
        [idUsuario]
    );

    const usuario = usuarios[0];

    if (!usuario) {
        return null;
    }

    const sqlPermissoes = `
        SELECT DISTINCT p.nome
        FROM cargopermissao cp
        INNER JOIN permissao p
            ON p.idPermissao = cp.fkPermissao
        WHERE cp.fkCargo = ?
        ORDER BY p.nome
    `;

    // Um vínculo só é válido para servidores ativos do aeroporto do usuário.
    const sqlServidores = `
        SELECT DISTINCT s.idServidor
        FROM visualizacao v
        INNER JOIN servidor s
            ON s.idServidor = v.fkServidor
        WHERE v.fkUsuario = ?
            AND s.fkAeroporto = ?
            AND s.statusAtividade = 1
        ORDER BY s.idServidor
    `;

    const [
        [permissoes],
        [servidores]
    ] = await Promise.all([
        pool.execute(
            sqlPermissoes,
            [usuario.idCargo]
        ),

        pool.execute(
            sqlServidores,
            [
                idUsuario,
                usuario.idAeroporto
            ]
        )
    ]);

    return {
        idUsuario: Number(usuario.idUsuario),
        idAeroporto: Number(usuario.idAeroporto),
        idEmpresa: Number(usuario.idEmpresa),
        idCargo: Number(usuario.idCargo),

        nomeCargo: usuario.nomeCargo,

        usuarioAtivo:
            Number(usuario.statusUsuario) === 1,

        aeroportoAtivo:
            Number(usuario.statusAeroporto) === 1,

        cargoAtivo:
            Number(usuario.statusCargo) === 1,

        cargoDaEmpresa:
            Number(usuario.empresaCargo) ===
            Number(usuario.idEmpresa),

        permissoes: permissoes.map(
            permissao => permissao.nome
        ),

        servidoresVinculados: servidores.map(
            servidor => Number(servidor.idServidor)
        )
    };
}

module.exports.buscarContextoAutorizacao =
    buscarContextoAutorizacao;
