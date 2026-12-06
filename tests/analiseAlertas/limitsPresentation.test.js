"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const javascriptPath = path.join(
  __dirname,
  "../../Public/js/analise_alerta.js",
);
const cssPath = path.join(
  __dirname,
  "../../Public/css/analise_alerta.css",
);
const script = fs.readFileSync(javascriptPath, "utf8");
const css = fs.readFileSync(cssPath, "utf8");

function renderizarLimites(alertas, servidores) {
  const elementos = {
    limitsGrid: { innerHTML: "" },
    limitsContext: { textContent: "" },
  };
  const contexto = {
    document: {
      addEventListener() {},
      getElementById(id) {
        return elementos[id] || null;
      },
    },
    Intl,
  };

  vm.runInNewContext(
    `${script}
      globalThis.renderizarLimitesTeste = (registros, nomesServidores) => {
        SERVIDORES = nomesServidores;
        servidorSelecionado = "Todos";
        periodoSelecionado = 7;
        CORES_SERVIDORES = Object.fromEntries(
          nomesServidores.map((nome, indice) => [nome, \`cor-\${indice}\`])
        );
        atualizarLegendaLimites(registros);
        return document.getElementById("limitsGrid").innerHTML;
      };
    `,
    contexto,
    { filename: javascriptPath },
  );

  return contexto.renderizarLimitesTeste(alertas, servidores);
}

test("renderiza limites na ordem da tabela e mantém distintas as unidades", () => {
  const alertas = [
    ["Disco", 80, 95, "porcentagem"],
    ["CPU", 70, 85, "celsius"],
    ["CPU", 70, 90, "porcentagem"],
    ["RAM", 350, 500, "processos"],
    ["RAM", 75, 90, "porcentagem"],
    ["RAM", 100, 200, "bytes", "servidor-2"],
  ].map(([componente, limiteAtencao, limiteCritico, unidadeMedida, servidor]) => ({
    servidor: servidor || "servidor-1",
    componente,
    limiteAtencao,
    limiteCritico,
    unidadeMedida,
  }));
  const original = alertas.map((alerta) => ({ ...alerta }));
  const html = renderizarLimites(alertas, ["servidor-1", "servidor-2"]);
  const tabelas = Array.from(html.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g));
  const categorias = Array.from(
    tabelas[0][1].matchAll(/<th scope="row">([^<]+)<\/th>/g),
    ([, categoria]) => categoria,
  );

  assert.deepEqual(categorias, ["RAM", "RAM", "CPU", "CPU", "Disco"]);
  assert.match(html, /<th scope="col">Categoria<\/th>/);
  assert.match(html, /<th scope="col">Atenção<\/th>/);
  assert.match(html, /<th scope="col">Progressivo<\/th>/);
  assert.match(html, /<th scope="col">Crítico<\/th>/);
  assert.match(html, /75&nbsp;% → 90&nbsp;%/);
  assert.match(html, /350 proc\. → 500 proc\./);
  assert.match(html, /70°C → 85°C/);
  assert.match(html, /100 bytes → 200 bytes/);
  assert.equal((html.match(/limits-server-title/g) || []).length, 2);
  assert.deepEqual(alertas, original);
});

test("limites usam rolagem horizontal apenas em telas menores", () => {
  const wrapPadrao = css.match(/\.limits-table-wrap\s*\{([^}]*)\}/);
  assert.ok(wrapPadrao, "regra .limits-table-wrap não encontrada");
  assert.doesNotMatch(wrapPadrao[1], /overflow-x\s*:\s*auto/);

  const tabelaPadrao = css.match(/\.limits-table\s*\{([^}]*)\}/);
  assert.ok(tabelaPadrao, "regra .limits-table não encontrada");
  assert.doesNotMatch(tabelaPadrao[1], /min-width/);

  assert.match(
    css,
    /@container dash \(max-width: 560px\)\s*\{[\s\S]*?\.limits-table-wrap\s*\{[^}]*overflow-x:\s*auto/s,
  );
  assert.match(
    css,
    /\.limits-table th,\s*\.limits-table td\s*\{[^}]*white-space:\s*nowrap/s,
  );
});
