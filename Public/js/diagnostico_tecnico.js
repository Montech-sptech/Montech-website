/**
 * Diagnóstico Técnico — controla filtros, consultas à API e a interface de investigação.
 * Exibe KPIs e agregações calculadas no backend; o zoom usa as leituras já recebidas.
 */
"use strict";

(() => {
    /* 1. Configurações */
    const $ = id => document.getElementById(id);
    const texto = (id, valor) => { $(id).textContent = valor; };
    const finito = Number.isFinite;

    const SEGUNDO = 1000;
    const MINUTO = 60 * SEGUNDO;
    const HORA = 60 * MINUTO;
    const DIA = 24 * HORA;
    const PASSO = 10 * SEGUNDO;
    const FUSO = "America/Sao_Paulo";
    const API = "/diagnosticoTecnico";
    const LINHAS_PAGINA = 20;

    const RECURSOS = {
        cpu: { nome: "CPU", unidade: "%" },
        temperatura: { nome: "Temperatura CPU", unidade: "°C" },
        ram: { nome: "RAM", unidade: "%" },
        disco: { nome: "Disco", unidade: "%" },
        swap: { nome: "Swap", unidade: "bytes" },
        rede: { nome: "Rede", unidade: "MiB/s" }
    };

    const NOMES = Object.keys(RECURSOS);
    const PERIODOS = { 1: "1h", 6: "6h", 24: "24h", 72: "3d", 168: "7d", data: "24h" };

    const CORES = {
        azul: "#4fa3ff",
        ciano: "#5fd0ef",
        vermelho: "#ff6b7a",
        roxo: "#a78bfa"
    };

    // Centraliza os filtros e o estado visual; a resposta da API é a fonte dos dados.
    const estado = {
        servidor: "",
        recurso: "cpu",
        periodo: "24",
        data: "",
        resposta: null,
        intervaloVisivel: null,
        episodioId: "",
        zoom: false,
        bins: [],
        episodios: [],
        resolucao: PASSO,
        pagina: 0,
        selecionado: -1,
        busca: "",
        filtroTabela: "todas"
    };

    let grafico = null;
    let requisicaoAtual = null;
    let timerConsulta = null;
    let timerAtualizacao = null;
    let ajudaFixada = null;
    let configuracaoServidor = null;
    let indicesCache = null;
    let ultimoHover = -1;

    const filtroIds = {
        todas: "filtro-todas",
        dados: "filtro-dados",
        acima: "filtro-acima"
    };

    /* 2. Formatação e utilidades */

    // Os formatadores são criados uma única vez.
    const fmtData = new Intl.DateTimeFormat("pt-BR", {
        timeZone: FUSO, day: "2-digit", month: "2-digit",
        hour: "2-digit", minute: "2-digit"
    });

    const fmtSegundos = new Intl.DateTimeFormat("pt-BR", {
        timeZone: FUSO, day: "2-digit", month: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit"
    });

    const fmtHora = new Intl.DateTimeFormat("pt-BR", {
        timeZone: FUSO, hour: "2-digit", minute: "2-digit"
    });

    const fmtISO = new Intl.DateTimeFormat("en-GB", {
        timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit"
    });

    const formatosNumericos = new Map();

    function numero(valor, casas = 2) {
        if (!finito(valor)) return "—";

        if (!formatosNumericos.has(casas)) {
            formatosNumericos.set(casas, new Intl.NumberFormat("pt-BR", {
                minimumFractionDigits: casas,
                maximumFractionDigits: casas
            }));
        }

        return formatosNumericos.get(casas).format(valor);
    }

    const dataHora = t => finito(t) ? fmtData.format(t) : "—";
    const dataHoraSegundos = t => finito(t) ? fmtSegundos.format(t) : "—";
    const horario = t => fmtHora.format(t);

    function dataISO(timestamp) {
        const partes = Object.fromEntries(
            fmtISO.formatToParts(timestamp).map(p => [p.type, p.value])
        );

        return `${partes.year}-${partes.month}-${partes.day}`;
    }

    function escapar(valor) {
        return String(valor).replace(/[&<>"']/g, c => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;",
            '"': "&quot;", "'": "&#39;"
        })[c]);
    }

    const limitar = (v, min, max) => Math.max(min, Math.min(max, v));

    function config(recurso = estado.recurso) {
        return {
            ...RECURSOS[recurso],
            limite: null,
            ...estado.resposta?.configuracoes?.[recurso]
        };
    }

    const acimaLimite = (valor, c = config()) =>
        finito(valor) && finito(c.limite) && valor > c.limite;

    function unidade(valor, c = config()) {
        if (!finito(valor)) return "—";

        const casas = c.unidade === "MiB/s" ? 6 : c.unidade === "bytes" ? 0 : 2;
        return `${numero(valor, casas)}${c.unidade === "%" ? "%" : ` ${c.unidade}`}`;
    }

    function duracao(segundos) {
        if (!finito(segundos)) return "—";

        segundos = Math.max(0, Math.round(segundos));

        const h = Math.floor(segundos / 3600);
        const m = Math.floor(segundos % 3600 / 60);
        const s = segundos % 60;

        return [h && `${h}h`, m && `${m}min`, s && `${s}s`]
            .filter(Boolean).join(" ") || "0 s";
    }

    function nomeResolucao(passo) {
        return passo === PASSO
            ? "Coletas individuais: 10 segundos"
            : `Agrupamento: ${passo / MINUTO} minuto${passo === MINUTO ? "" : "s"}`;
    }

    const episodioAtual = () =>
        estado.episodios.find(e => e.id === estado.episodioId) || null;

    const nomeServidor = () =>
        estado.resposta?.servidor?.nomeServidor ||
        $("servidor").selectedOptions[0]?.textContent || "—";

    const botaoAjuda = (mensagem, rotulo = "Ver explicação") =>
        `<button class="ajuda" type="button" data-ajuda="${escapar(mensagem)}"
            aria-label="${escapar(rotulo)}">?</button>`;

    /* 3. Calendário e filtros */

    function configurarCalendario() {
        const hoje = dataISO(Date.now());
        const inicio = Date.parse(`${hoje}T00:00:00-03:00`);
        const campo = $("data-alvo");

        campo.min = dataISO(inicio - 6 * DIA);
        campo.max = campo.value = estado.data = hoje;
    }

    function construirFiltros() {
        const periodo = PERIODOS[estado.periodo];

        if (!periodo) throw new Error("Período inválido.");

        const filtros = new URLSearchParams({
            recurso: estado.recurso,
            periodo
        });

        // Uma data específica usa o dia civil de Brasília, limitado ao horário atual.
        if (estado.periodo === "data") {
            const inicio = Date.parse(`${estado.data}T00:00:00-03:00`);
            const agora = Math.floor(Date.now() / PASSO) * PASSO;
            const fim = Math.min(inicio + DIA, agora);

            if (!finito(inicio) || inicio >= fim ||
                estado.data < $("data-alvo").min ||
                estado.data > $("data-alvo").max) {
                throw new Error("Data de investigação inválida.");
            }

            filtros.set("inicio", String(inicio));
            filtros.set("fim", String(fim));
        }

        return filtros.toString();
    }

    /* 4. API */

    async function consultarAPI(url, signal) {
        const resposta = await fetch(url, {
            credentials: "same-origin",
            cache: "no-store",
            signal
        });

        const dados = await resposta.json().catch(() => null);

        if (resposta.status === 401)
            throw new Error("Sessão expirada. Faça login novamente.");

        if (resposta.status === 403)
            throw new Error("Você não possui acesso a estes dados.");

        if (!resposta.ok || !dados)
            throw new Error(dados?.erro || "Não foi possível consultar os dados.");

        return dados;
    }

    async function carregarServidores() {
        const resultado = await consultarAPI(`${API}/servidores`);

        if (!Array.isArray(resultado.servidores))
            throw new Error("Resposta inválida da API de servidores.");

        const servidores = resultado.servidores.filter(s =>
            Number.isSafeInteger(Number(s.idServidor)) &&
            Number(s.idServidor) > 0 &&
            typeof s.nomeServidor === "string"
        );

        const seletor = $("servidor");
        seletor.replaceChildren();

        if (!servidores.length) {
            seletor.add(new Option("Nenhum servidor disponível", ""));
            throw new Error("Nenhum servidor autorizado para este usuário.");
        }

        servidores.forEach(s => {
            seletor.add(new Option(s.nomeServidor, String(s.idServidor)));
        });

        estado.servidor = seletor.value = String(servidores[0].idServidor);
        seletor.disabled = false;
    }

    function validarResposta(r, servidor, recurso) {
        const i = r?.intervalo;

        if (!i || !r.servidor || !r.kpis ||
            !r.configuracoes || !r.agregacoes ||
            String(r.servidor.idServidor) !== servidor ||
            r.recurso !== recurso ||
            !Array.isArray(r.leituras) ||
            !Array.isArray(r.episodios) ||
            !Number.isSafeInteger(i.inicio) ||
            !Number.isSafeInteger(i.fim) ||
            i.inicio >= i.fim ||
            i.passoMs !== PASSO ||
            !Number.isSafeInteger(i.resolucaoMs) ||
            i.resolucaoMs <= 0) {
            throw new Error("Resposta inválida da API de diagnóstico.");
        }

        if (NOMES.some(nome =>
            !r.configuracoes[nome] || !Array.isArray(r.agregacoes[nome]))) {
            throw new Error("Resposta incompleta para os recursos.");
        }
    }

    function mensagemStatus(r = estado.resposta) {
        if (!r) return "Aguardando dados.";

        if (!r.leituras.length)
            return "Não há leituras disponíveis para este recurso no período.";

        switch (r.status) {
            case "sem_limite":
                return "Recurso sem limite operacional cadastrado. Indicadores de desvio indisponíveis.";

            case "sem_dados":
                return "Não há dados no período selecionado.";

            case "qualidade_nao_verificada":
                return "Não foi possível confirmar a qualidade das leituras.";

            case "cobertura_parcial":
                return `Cobertura confirmada: ${numero(r.cobertura * 100)}%. Os indicadores consideram somente os episódios confirmados.`;

            case "ok":
                return "Cobertura de coleta confirmada.";

            default:
                return "Dados disponíveis.";
        }
    }

    function controlesTabela(habilitados) {
        $("busca-tabela").disabled = !habilitados;

        for (const [filtro, id] of Object.entries(filtroIds)) {
            $(id).disabled = !habilitados ||
                (filtro === "acima" && !finito(config().limite));
        }
    }

    function limparVisualizacao(carregando = false) {
        Object.assign(estado, {
            resposta: null,
            intervaloVisivel: null,
            bins: [],
            episodios: [],
            episodioId: "",
            zoom: false
        });

        indicesCache = null;
        ultimoHover = -1;

        esconderAjuda();
        limparFiltrosTabela();
        controlesTabela(false);

        ["comparacao", "corpo-tabela", "cabecalho-tabela", "resumo-episodio"]
            .forEach(id => $(id).replaceChildren());

        const mensagens = {
            "aeroporto-nome": "Aeroporto: —",
            "ultima-coleta": "Última leitura: —",
            "periodo-ativo": "Período: —",
            resolucao: "Agrupamento: —",
            "titulo-grafico": "Evolução temporal do recurso",
            "descricao-grafico": "Aguardando dados.",
            "texto-grafico": "",
            "total-registros": "— registros",
            "pagina-atual": "Página 1 de 1",
            "detalhes-janela": "Aguardando dados."
        };

        Object.entries(mensagens).forEach(([id, mensagem]) => texto(id, mensagem));

        $("pagina-anterior").disabled = true;
        $("proxima-pagina").disabled = true;
        atualizarLegendaGrafico(false);

        $("legenda-limite").hidden = true;

        $("area-grafico").classList.toggle("carregando", carregando);
        $("grafico-temporal").style.visibility = "hidden";

        renderizarKpis();
        renderizarSeletor();
    }

    function cancelarAtualizacaoAutomatica() {
        clearTimeout(timerAtualizacao);
        timerAtualizacao = null;
    }

    function agendarAtualizacaoAutomatica() {
        cancelarAtualizacaoAutomatica();

        const intervalo = estado.resposta?.intervalo?.resolucaoMs;

        if (!Number.isSafeInteger(intervalo) || intervalo <= 0) {
            return;
        }

        timerAtualizacao = setTimeout(() => {
            if (requisicaoAtual || estado.zoom) {
                agendarAtualizacaoAutomatica();
                return;
            }

            consultarDiagnostico(true);
        }, intervalo);
    }

    // Cancela requisições antigas imediatamente.
    // O pequeno debounce evita consultas ao trocar filtros rapidamente.
    function agendarConsulta() {

        cancelarAtualizacaoAutomatica();

        clearTimeout(timerConsulta);

        if (requisicaoAtual) {
            requisicaoAtual.abort();
            requisicaoAtual = null;
        }

        limparVisualizacao(true);
        $("erro").hidden = true;

        texto("status-diagnostico", "Carregando dados do servidor...");

        timerConsulta = setTimeout(consultarDiagnostico, 150);
    }

    async function consultarDiagnostico(automatica = false) {
        const controle = new AbortController();
        requisicaoAtual = controle;

        const servidor = estado.servidor;
        const recurso = estado.recurso;
        const inicioConsulta = performance.now();

        try {
            if (!servidor) throw new Error("Nenhum servidor selecionado.");

            const base = `${API}/servidores/${encodeURIComponent(servidor)}`;

            // Reutiliza apenas o nome/configuração de identificação
            // do servidor atual. As métricas sempre passam pela API.
            const configExistente = configuracaoServidor?.id === servidor;

            const [resultado, identificacao] = await Promise.all([
                consultarAPI(
                    `${base}/diagnostico?${construirFiltros()}`,
                    controle.signal
                ),
                configExistente
                    ? Promise.resolve(configuracaoServidor.dados)
                    : consultarAPI(`${base}/configuracao`, controle.signal)
            ]);

            // Ignora respostas antigas caso os filtros tenham mudado durante a consulta.
            if (requisicaoAtual !== controle) return;

            validarResposta(resultado, servidor, recurso);

            configuracaoServidor = {
                id: servidor,
                dados: identificacao
            };

            estado.resposta = resultado;
            estado.episodios = resultado.episodios;
            if (!estado.episodios.some(e => e.id === estado.episodioId)) {
                estado.episodioId = "";
                estado.zoom = false;
            }

            $("erro").hidden = true;

            const tempoAPI = performance.now() - inicioConsulta;

            texto("aeroporto-nome",
                identificacao.servidor?.nomeAeroporto ||
                `Aeroporto ${resultado.servidor.idAeroporto}`
            );

            const ultima = resultado.leituras.reduce(
                (maior, p) => finito(p.timestamp) ? Math.max(maior, p.timestamp) : maior,
                -Infinity
            );

            texto("ultima-coleta", finito(ultima)
                ? `Última leitura do recurso: ${dataHoraSegundos(ultima)}`
                : "Última leitura no período: —"
            );

            texto("status-diagnostico", mensagemStatus());

            controlesTabela(true);
            $("area-grafico").classList.remove("carregando");
            $("grafico-temporal").style.visibility = "";

            const inicioRender = performance.now();

            renderizarKpis();
            renderizarComparacao();
            renderizarVisao(automatica);

            agendarAtualizacaoAutomatica();

            console.info("[Diagnóstico] Desempenho", {
                apiMs: Math.round(tempoAPI),
                renderizacaoMs: Math.round(performance.now() - inicioRender),
                leituras: resultado.leituras.length
            });

        } catch (erro) {
            if (erro.name === "AbortError" || requisicaoAtual !== controle) return;

            controle.abort();
            console.error("Diagnóstico Técnico:", erro);

            limparVisualizacao();
            $("erro").hidden = false;
            texto("erro", erro.message);
            texto("status-diagnostico", erro.message);

        } finally {
            if (requisicaoAtual === controle) requisicaoAtual = null;
        }
    }

    /* 5. Tooltips */

    function esconderAjuda() {
        $("ajuda-global").hidden = true;
        ajudaFixada = null;
    }

    function mostrarAjuda(botao) {
        const popup = $("ajuda-global");
        popup.textContent = botao.dataset.ajuda;
        popup.hidden = false;

        const r = botao.getBoundingClientRect();
        const w = popup.offsetWidth;
        const h = popup.offsetHeight;

        popup.style.left = `${limitar(r.left + r.width / 2 - w / 2,
            12, Math.max(12, innerWidth - w - 12))}px`;

        popup.style.top = `${limitar(
            r.top - h - 9 < 12 ? r.bottom + 9 : r.top - h - 9,
            12, Math.max(12, innerHeight - h - 12)
        )}px`;
    }

    function configurarTooltips() {
        document.addEventListener("mouseover", e => {
            const b = e.target.closest?.(".pagina .ajuda");
            if (b && !ajudaFixada) mostrarAjuda(b);
        });

        document.addEventListener("mouseout", e => {
            const b = e.target.closest?.(".pagina .ajuda");
            if (b && !ajudaFixada && !b.contains(e.relatedTarget))
                $("ajuda-global").hidden = true;
        });

        document.addEventListener("focusin", e => {
            const b = e.target.closest?.(".pagina .ajuda");
            if (b) mostrarAjuda(b);
        });

        document.addEventListener("click", e => {
            const b = e.target.closest?.(".pagina .ajuda");

            if (!b || ajudaFixada === b) return esconderAjuda();

            e.preventDefault();
            ajudaFixada = b;
            mostrarAjuda(b);
        });

        document.addEventListener("keydown", e => {
            if (e.key === "Escape") esconderAjuda();
        });

        window.addEventListener("scroll", esconderAjuda, {
            capture: true, passive: true
        });

        window.addEventListener("resize", esconderAjuda);
    }

    /* 6. KPIs — calculados exclusivamente pelo backend */

    function renderizarKpis() {
        const k = estado.resposta?.kpis || {};
        const c = config();

        const detalhe = finito(k.episodiosIdentificados)
            ? `${k.episodiosIdentificados} episódio(s) confirmado(s).`
            : mensagemStatus();

        const itens = [
            [
                "Tempo acima do limite",
                duracao(k.tempoTotalEmDesvio),
                finito(k.tempoTotalEmDesvio)
                    ? "Em episódios de 60s ou mais."
                    : mensagemStatus(),
                "Tempo acumulado em episódios confirmados de pelo menos 60 segundos consecutivos acima do limite operacional, dentro do período selecionado. Picos isolados e intervalos sem dados não são contabilizados."
            ],
            [
                "Episódios identificados",
                finito(k.episodiosIdentificados) ? k.episodiosIdentificados : "—",
                detalhe,
                "Ocorrências confirmadas por pelo menos 60 segundos consecutivos."
            ],
            [
                "Maior ultrapassagem",
                finito(k.maiorUltrapassagem)
                    ? `+${numero(k.maiorUltrapassagem)} ${c.unidade === "%" ? "pp" : c.unidade}`
                    : "—",
                finito(k.maiorPico)
                    ? `Pico ${unidade(k.maiorPico)} · Limite ${unidade(c.limite)}`
                    : detalhe,
                "Diferença entre o maior pico de um episódio e o limite. pp significa pontos percentuais."
            ],
            [
                "Episódio mais longo",
                duracao(k.episodioMaisLongo),
                k.episodioMaisLongoDetalhes
                    ? `Início observado: ${dataHora(k.episodioMaisLongoDetalhes.inicio)}`
                    : detalhe,
                "Maior duração de um episódio dentro do período investigado."
            ]
        ];

        $("kpis").innerHTML = itens.map(([titulo, valor, desc, ajuda]) => `
            <article class="kpi">
                <div class="kpi-cabecalho">
                    <span class="kpi-titulo">${escapar(titulo)}</span>
                    ${botaoAjuda(ajuda, `Explicação: ${titulo}`)}
                </div>
                <div class="valor-kpi">${escapar(valor)}</div>
                <small>${escapar(desc)}</small>
            </article>
        `).join("");
    }

    /* 7. Comparação dos seis recursos */

    function renderizarComparacao() {
        if (!estado.resposta) return;

        $("comparacao").innerHTML = NOMES.map(recurso => {
            const c = config(recurso);
            const valores = estado.resposta.agregacoes[recurso].map(p => p.maximo);
            const validos = valores.filter(finito);
            const pico = validos.length ? Math.max(...validos) : null;
            const temLimite = finito(c.limite);
            const alerta = acimaLimite(pico, c);
            const ativo = recurso === estado.recurso;

            const teto = c.unidade === "%"
                ? Math.max(100, pico ?? 0)
                : Math.max((pico ?? 0) * 1.1, (c.limite ?? 0) * 1.25,
                    c.unidade === "°C" ? 110 : .000001);

            const x = i => 4 + i * 152 / Math.max(1, valores.length - 1);
            const y = v => 39 - limitar(v / teto, 0, 1) * 34;

            const caminho = valores.map((v, i) =>
                !finito(v) ? "" :
                    `${i > 0 && finito(valores[i - 1]) ? "L" : "M"}${x(i)} ${y(v)}`
            ).join(" ");

            const situacao = pico === null ? "Sem dados"
                : !temLimite ? "Sem limite"
                    : alerta ? "Pico acima" : "Sem pico acima";

            const explicacao = `${c.nome} — ${nomeServidor()}\nPico: ${unidade(pico, c)}\nLimite: ${unidade(c.limite, c)}\n${situacao}. Um pico isolado não confirma um episódio.`;

            const linhaLimite = temLimite ? `
                <defs>
                    <clipPath id="corte-${recurso}">
                        <rect width="160" height="${y(c.limite)}"/>
                    </clipPath>
                </defs>
                <line x1="0" x2="160" y1="${y(c.limite)}" y2="${y(c.limite)}"
                      stroke="${CORES.vermelho}" stroke-dasharray="4 4"/>
            ` : "";

            const curva = (cor, extra = "") =>
                `<path d="${caminho}" fill="none" stroke="${cor}"
                       stroke-width="2" stroke-linecap="round" ${extra}/>`;

            // Desenha pontos isolados e máximos, sem criar centenas de círculos.
            const pontos = valores.map((v, i) => {
                if (!finito(v)) return "";

                const isolado = !finito(valores[i - 1]) && !finito(valores[i + 1]);

                if (!isolado && v !== pico) return "";

                return `<circle cx="${x(i)}" cy="${y(v)}" r="${v === pico ? 3 : 2}"
                    fill="${acimaLimite(v, c) ? CORES.vermelho : CORES.ciano}"/>`;
            }).join("");

            return `
                <button class="mini ${ativo ? "ativo" : ""}" type="button"
                    data-recurso="${recurso}" aria-pressed="${ativo}"
                    aria-label="Investigar ${escapar(c.nome)}" title="${escapar(explicacao)}">

                    <div class="mini-topo">
                        <span class="mini-nome">${escapar(c.nome)}</span>
                        <span class="mini-pico ${alerta ? "alto" : ""}">
                            Pico ${escapar(unidade(pico, c))}
                        </span>
                    </div>

                    <svg class="mini-chart" viewBox="0 0 160 44"
                         preserveAspectRatio="none" aria-hidden="true">
                        <line x1="0" x2="160" y1="39" y2="39" stroke="#334071"/>
                        ${linhaLimite}
                        ${curva(CORES.azul)}
                        ${temLimite ? curva(CORES.vermelho, `clip-path="url(#corte-${recurso})"`) : ""}
                        ${pontos}
                    </svg>

                    <div class="mini-rodape">
                        <span class="mini-limite">Limite ${escapar(unidade(c.limite, c))}</span>
                        <span class="mini-status">
                            ${pico !== null && temLimite
                    ? `<i class="${alerta ? "alerta" : "normal"}"></i>` : ""}
                            ${situacao}
                        </span>
                    </div>
                </button>
            `;
        }).join("");
    }

    /* 8. Episódios e zoom */

    function renderizarSeletor() {
        const seletor = $("episodio");

        seletor.innerHTML = `<option value="">Nenhum selecionado</option>` +
            estado.episodios.map((e, i) =>
                `<option value="${escapar(e.id)}">Episódio ${i + 1} · ${dataHora(e.inicio)}</option>`
            ).join("");

        seletor.value = estado.episodioId;
        seletor.disabled = !estado.episodios.length;
        $("zoom").disabled = !episodioAtual() || estado.zoom;
        $("voltar").hidden = !estado.zoom;
    }

    function renderizarResumo() {
        const e = episodioAtual();

        if (!e) {
            texto("resumo-episodio", estado.episodios.length
                ? "Selecione um episódio para consultar seus detalhes."
                : finito(estado.resposta?.kpis?.episodiosIdentificados)
                    ? "Nenhum episódio confirmado disponível."
                    : "Não há informações suficientes para confirmar episódios."
            );
            return;
        }

        let situacao =
            e.status === "fim_da_observacao" ? "Encerramento não confirmado" :
                e.interrompido ? "Coleta interrompida" :
                    e.ativo ? "Em andamento" :
                        `Encerrado em ${dataHora(e.fim)}`;

        if (e.inicioTruncado) situacao += " · Início parcialmente observado";

        $("resumo-episodio").innerHTML = `
            <strong>Episódio selecionado:</strong>
            início observado em ${dataHoraSegundos(e.inicio)} ·
            ${escapar(situacao)} · duração no período: ${duracao(e.duracaoPeriodo)} ·
            pico no período: ${escapar(unidade(e.picoPeriodo))}.
        `;
    }

    // Usa as agregações da API na visão geral e as leituras de 10 s no zoom.
    function prepararJanelas() {
        const r = estado.resposta;
        const c = config();
        const e = episodioAtual();
        const i = r.intervalo;
        const ampliar = estado.zoom && e;

        const inicio = ampliar ? Math.max(i.inicio, e.inicio - 3 * MINUTO) : i.inicio;
        const fim = ampliar ? Math.min(i.fim, e.fim + 3 * MINUTO) : i.fim;

        estado.intervaloVisivel = { inicio, fim };
        estado.resolucao = ampliar ? PASSO : i.resolucaoMs;

        if (ampliar) {
            // Preserva lacunas no zoom; o contexto visível é limitado ao período solicitado.
            const mapa = new Map(r.leituras.map(p => [p.timestamp, p]));

            estado.bins = [];

            for (let t = inicio; t < fim; t += PASSO) {
                const p = mapa.get(t);
                const v = finito(p?.valor) ? p.valor : null;

                estado.bins.push({
                    inicio: t,
                    fim: Math.min(t + PASSO, fim),
                    p10: v, mediana: v, p90: v, maximo: v,
                    quantidade: v === null ? 0 : 1,
                    acima: v === null || !finito(c.limite)
                        ? null : Number(v > c.limite),
                    qualidade: p?.qualidade || null
                });
            }
        } else {
            const passo = estado.resolucao;
            // Contagem de leituras acima do limite não equivale à confirmação de um episódio.
            const contagem = new Map();

            if (finito(c.limite)) {
                for (const p of r.leituras) {
                    if (!acimaLimite(p.valor, c)) continue;

                    const t = Math.floor(p.timestamp / passo) * passo;
                    contagem.set(t, (contagem.get(t) || 0) + 1);
                }
            }

            estado.bins = r.agregacoes[estado.recurso].map(b => ({
                ...b,
                inicio: Math.max(b.timestamp, inicio),
                fim: Math.min(b.timestamp + passo, fim),
                acima: finito(c.limite) && b.quantidade
                    ? contagem.get(b.timestamp) || 0 : null
            }));
        }

        indicesCache = null;
    }

    /* 9. Chart.js — reutilização da instância */

    const bruto = () => estado.resolucao === PASSO;
    const xBin = b => bruto() ? b.inicio : (b.inicio + b.fim) / 2;

    // Desenha os intervalos dos episódios e a seleção da tabela sobre o gráfico.
    const pluginMarcacoes = {
        id: "marcacoesMontech",

        beforeDatasetsDraw(chart) {
            const { ctx, chartArea: a, scales } = chart;
            if (!a || !scales.x) return;

            ctx.save();
            ctx.beginPath();
            ctx.rect(a.left, a.top, a.width, a.height);
            ctx.clip();

            for (const e of estado.episodios) {
                const x1 = scales.x.getPixelForValue(e.inicio);
                const x2 = scales.x.getPixelForValue(e.fim);

                if (x2 < a.left || x1 > a.right) continue;

                ctx.fillStyle = e.id === estado.episodioId
                    ? "rgba(167,139,250,.25)"
                    : "rgba(167,139,250,.07)";

                ctx.fillRect(x1, a.top, Math.max(0, x2 - x1), a.height);
            }

            ctx.restore();
        },

        afterDraw(chart) {
            const bin = estado.bins[estado.selecionado];
            const a = chart.chartArea;
            if (!bin || !a) return;

            const x = chart.scales.x.getPixelForValue(xBin(bin));

            if (!finito(x) || x < a.left || x > a.right) return;

            const ctx = chart.ctx;
            ctx.save();
            ctx.strokeStyle = "#ffffffbb";
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(x, a.top);
            ctx.lineTo(x, a.bottom);
            ctx.stroke();
            ctx.restore();
        }
    };

    // Localiza a janela correspondente à posição horizontal do cursor.
    function localizarJanela(evento, chart) {
        const a = chart.chartArea;

        if (!estado.resposta || !a || !finito(evento.x) ||
            evento.x < a.left || evento.x > a.right) return -1;

        const t = chart.scales.x.getValueForPixel(evento.x);
        let inicio = 0;
        let fim = estado.bins.length - 1;

        while (inicio <= fim) {
            const meio = Math.floor((inicio + fim) / 2);
            const b = estado.bins[meio];

            if (t < b.inicio) fim = meio - 1;
            else if (t >= b.fim) inicio = meio + 1;
            else return meio;
        }

        return -1;
    }

    function destacarLinha(indice) {
        if (indice === ultimoHover) return;

        $("corpo-tabela").querySelector(".em-foco")?.classList.remove("em-foco");

        $("corpo-tabela").querySelector(
            `tr[data-indice="${indice}"]`
        )?.classList.add("em-foco");

        ultimoHover = indice;
    }

    function criarDatasets() {
        const c = config();

        const pontos = chave => estado.bins.map(b => ({
            x: xBin(b),
            y: finito(b[chave]) ? b[chave] : null
        }));

        const serie = (label, chave, cor, extra = {}) => ({
            label,
            data: pontos(chave),
            borderColor: cor,
            backgroundColor: cor,
            borderWidth: 2,
            pointRadius: estado.bins.length > 500
                ? contexto => {
                    const i = contexto.dataIndex;
                    const b = estado.bins;
                    return finito(b[i]?.[chave]) &&
                        !finito(b[i - 1]?.[chave]) &&
                        !finito(b[i + 1]?.[chave]) ? 2 : 0;
                }
                : 2,
            pointHoverRadius: 4,
            // Não liga pontos separados por ausência de dados.
            spanGaps: false,
            tension: 0,
            ...extra
        });

        // A faixa P10–P90 representa a dispersão; no zoom, há uma única série de leituras.
        const datasets = bruto()
            ? [serie("Leitura", "mediana", CORES.azul)]
            : [
                serie("P10", "p10", "transparent", {
                    borderWidth: 0, pointRadius: 0, pointHoverRadius: 0
                }),
                serie("P90", "p90", "transparent", {
                    borderWidth: 0,
                    pointRadius: 0,
                    pointHoverRadius: 0,
                    backgroundColor: "rgba(79,163,255,.16)",
                    fill: { target: 0, above: "rgba(79,163,255,.16)", below: "rgba(79,163,255,.16)" }
                }),
                serie("Mediana (P50)", "mediana", CORES.azul),
                serie("Máximo", "maximo", CORES.ciano, { borderWidth: 1.5 })
            ];

        if (finito(c.limite)) {
            datasets.push({
                label: "Limite operacional",
                data: estado.bins.map(b => ({ x: xBin(b), y: c.limite })),
                borderColor: CORES.vermelho,
                borderDash: [6, 5],
                borderWidth: 1.5,
                pointRadius: 0,
                pointHoverRadius: 0,
                tension: 0
            });
        }

        return datasets;
    }


    function criarOpcoesGrafico() {
        const i = estado.intervaloVisivel;
        const c = config();
        const amplitude = i.fim - i.inicio;

        const intervalos = [
            PASSO,
            30 * SEGUNDO,
            MINUTO,
            2 * MINUTO,
            5 * MINUTO,
            10 * MINUTO,
            15 * MINUTO,
            30 * MINUTO,
            HORA,
            2 * HORA,
            4 * HORA,
            6 * HORA,
            12 * HORA,
            DIA,
            2 * DIA
        ];

        // Escolhe uma escala legível, com cerca de sete divisões independentemente do período.
        const passoEixo = intervalos.find(
            passo => passo >= amplitude / 7
        ) || 2 * DIA;

        const mostrarData =
            dataISO(i.inicio) !== dataISO(i.fim - 1);

        return {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            parsing: false,
            color: "#c9ccf5",

            interaction: {
                mode: "index",
                axis: "x",
                intersect: false
            },

            onHover(evento, _, chart) {
                destacarLinha(localizarJanela(evento, chart));
            },

            onClick(evento, _, chart) {
                const indice = localizarJanela(evento, chart);

                if (indice >= 0) selecionarJanela(indice);
            },

            scales: {
                x: {
                    type: "linear",
                    min: i.inicio,
                    max: i.fim,

                    grid: {
                        display: false
                    },

                    // Gera marcações alinhadas ao horário de Brasília.
                    afterBuildTicks(scale) {
                        const origem = 3 * HORA;

                        const primeiro =
                            Math.ceil((i.inicio - origem) / passoEixo) *
                            passoEixo + origem;

                        const ticks = [];

                        for (let t = primeiro; t <= i.fim; t += passoEixo) {
                            ticks.push({ value: t });
                        }

                        scale.ticks = ticks.length >= 2
                            ? ticks
                            : [{ value: i.inicio }, { value: i.fim }];
                    },

                    ticks: {
                        color: "#c9ccf5",
                        autoSkip: false,
                        maxRotation: 0,

                        callback(valor) {
                            if (passoEixo < MINUTO)
                                return dataHoraSegundos(valor);

                            return mostrarData
                                ? dataHora(valor)
                                : horario(valor);
                        }
                    }
                },

                y: {
                    beginAtZero: true,

                    suggestedMax: c.unidade === "%" ? 100
                        : c.unidade === "°C" ? 110
                            : undefined,

                    grid: {
                        color: "rgba(201,204,245,.11)"
                    },

                    ticks: {
                        color: "#c9ccf5",
                        callback: valor => unidade(Number(valor))
                    }
                }
            },

            plugins: {
                legend: { display: false },

                tooltip: {
                    backgroundColor: "#202957",
                    titleColor: "#ffffff",
                    bodyColor: "#ffffff",
                    borderColor: "#6975c7",
                    borderWidth: 1,
                    padding: 11,
                    displayColors: false,

                    filter: contexto =>
                        ["Mediana (P50)", "Leitura"].includes(
                            contexto.dataset.label
                        ),

                    callbacks: {
                        title(itens) {
                            const b = estado.bins[itens[0]?.dataIndex];

                            if (!b) return "";

                            return bruto()
                                ? `Coleta: ${dataHoraSegundos(b.inicio)}`
                                : `${dataHora(b.inicio)} até ${dataHora(b.fim)}`;
                        },

                        label(contexto) {
                            const b = estado.bins[contexto.dataIndex];

                            if (!b) return "";

                            return bruto()
                                ? `Leitura: ${unidade(b.mediana)}`
                                : [
                                    `P10: ${unidade(b.p10)}`,
                                    `Mediana: ${unidade(b.mediana)}`,
                                    `P90: ${unidade(b.p90)}`,
                                    `Máximo: ${unidade(b.maximo)}`
                                ];
                        },

                        afterBody(itens) {
                            const b = estado.bins[itens[0]?.dataIndex];

                            if (!b) return [];

                            return [
                                `Limite: ${unidade(config().limite)}`,
                                `Leituras disponíveis: ${b.quantidade}`,
                                `Acima do limite: ${b.acima ?? "—"}`,

                                ...(bruto() && b.qualidade
                                    ? [`Qualidade: ${b.qualidade}`]
                                    : [])
                            ];
                        }
                    }
                }
            }
        };
    }


    function atualizarLegendaGrafico(leituraIndividual = false) {
        $("legenda-mediana").hidden = leituraIndividual;
        $("legenda-percentis").hidden = leituraIndividual;
        $("legenda-maximo").hidden = leituraIndividual;
        $("legenda-leitura").hidden = !leituraIndividual;
    }


    function renderizarGrafico() {
        if (!estado.intervaloVisivel) return;

        const datasets = criarDatasets();
        const options = criarOpcoesGrafico();

        atualizarLegendaGrafico(bruto());

        $("legenda-limite").hidden = !finito(config().limite);;

        if (!grafico) {
            grafico = new Chart($("grafico-temporal"), {
                type: "line",
                data: { datasets },
                options,
                plugins: [pluginMarcacoes]
            });
        } else {
            // Atualiza a instância existente, sem destruir o canvas.
            grafico.setActiveElements([]);
            grafico.tooltip?.setActiveElements([], { x: 0, y: 0 });
            grafico.data.datasets = datasets;
            grafico.options = options;
            grafico.update("none");
        }
    }

    /* 10. Busca, filtros e paginação */

    function indicesFiltrados() {
        const busca = estado.busca.trim().toLowerCase();
        const filtro = estado.filtroTabela;

        // Reutiliza o filtro calculado ao paginar; evita percorrer todas as janelas novamente.
        if (indicesCache?.bins === estado.bins &&
            indicesCache.busca === busca &&
            indicesCache.filtro === filtro) {
            return indicesCache.indices;
        }

        const indices = [];
        const c = config();

        for (let i = estado.bins.length - 1; i >= 0; i--) {
            const b = estado.bins[i];

            if (filtro === "dados" && !b.quantidade) continue;
            if (filtro === "acima" && !acimaLimite(b.maximo, c)) continue;

            if (busca) {
                const alvo = `${dataHoraSegundos(b.inicio)} ${dataISO(b.inicio)}`
                    .replace(/,/g, "").toLowerCase();

                if (!alvo.includes(busca)) continue;
            }

            indices.push(i);
        }

        indicesCache = { bins: estado.bins, busca, filtro, indices };
        return indices;
    }

    function atualizarBotoesFiltro() {
        Object.entries(filtroIds).forEach(([filtro, id]) => {
            const ativo = estado.filtroTabela === filtro;
            $(id).classList.toggle("ativo", ativo);
            $(id).setAttribute("aria-pressed", String(ativo));
        });
    }

    function limparFiltrosTabela() {
        Object.assign(estado, {
            busca: "",
            filtroTabela: "todas",
            pagina: 0,
            selecionado: -1
        });

        $("busca-tabela").value = "";
        indicesCache = null;
        atualizarBotoesFiltro();
    }

    function selecionarJanela(indice) {
        if (!estado.bins[indice]) return;

        let indices = indicesFiltrados();

        if (!indices.includes(indice)) {
            limparFiltrosTabela();
            indices = indicesFiltrados();
        }

        estado.selecionado = indice;
        estado.pagina = Math.floor(indices.indexOf(indice) / LINHAS_PAGINA);

        renderizarTabela(true);

        // Apenas redesenha a seleção, sem recalcular o gráfico.
        grafico?.draw();

        const linha = $("corpo-tabela").querySelector(`tr[data-indice="${indice}"]`);

        if (linha) {
            const area = $("tabela-scroll");

            area.scrollTop += linha.getBoundingClientRect().top -
                area.getBoundingClientRect().top -
                area.clientHeight / 2 + linha.clientHeight / 2;
        }
    }

    function situacaoJanela(b) {
        if (!finito(b.maximo)) return "Sem dados";
        if (!finito(config().limite)) return "Sem limite";
        return acimaLimite(b.maximo) ? "Pico acima" : "Dentro";
    }

    /* 11. Tabela e detalhes */

    function renderizarDetalhes() {
        const b = estado.bins[estado.selecionado];

        if (!b) {
            texto("detalhes-janela", "Selecione uma linha para visualizar os indicadores.");
            return;
        }

        const c = config();

        const itens = bruto()
            ? [
                ["Leitura", unidade(b.mediana)],
                ["Limite", unidade(c.limite)],
                ["Acima", b.acima === null ? "—" : b.acima ? "Sim" : "Não"],
                ["Qualidade", b.qualidade || "—"]
            ]
            : [
                ["P10", unidade(b.p10)],
                ["Mediana", unidade(b.mediana)],
                ["P90", unidade(b.p90)],
                ["Máximo", unidade(b.maximo)],
                ["Limite", unidade(c.limite)],
                ["Leituras", b.quantidade]
            ];

        const situacao = !b.quantidade
            ? "Nenhuma leitura disponível nesta janela."
            : !finito(c.limite)
                ? "Recurso sem limite operacional cadastrado."
                : acimaLimite(b.maximo)
                    ? `${b.acima} leitura(s) acima do limite. Isso não confirma, por si só, um episódio.`
                    : "Nenhuma leitura acima do limite nesta janela.";

        $("detalhes-janela").innerHTML = `
            <div class="detalhes-titulo">
                <strong>${bruto() ? "Coleta" : "Janela"} ${dataHoraSegundos(b.inicio)}</strong>
                <span>${bruto() ? "Coleta individual" : "Valores agrupados"}</span>
            </div>

            <div class="detalhes-grid">
                ${itens.map(([nome, valor]) => `
                    <div class="detalhe-item">
                        <span>${escapar(nome)}</span>
                        <strong>${escapar(valor)}</strong>
                    </div>
                `).join("")}
            </div>

            <div class="detalhe-alerta">${escapar(situacao)}</div>
        `;
    }

    function renderizarTabela(rolar = false) {
        if (!estado.resposta) return;

        const c = config();
        const indices = indicesFiltrados();
        const paginas = Math.max(1, Math.ceil(indices.length / LINHAS_PAGINA));

        estado.pagina = limitar(estado.pagina, 0, paginas - 1);

        const inicio = estado.pagina * LINHAS_PAGINA;
        const visiveis = indices.slice(inicio, inicio + LINHAS_PAGINA);

        const colunas = [
            ["Horário ↓", "Registros mais recentes primeiro."],
            [bruto() ? "Leitura" : "Mediana", "Valor registrado ou central da janela."],
            [bruto() ? "Limite" : "Máximo", bruto() ? "Limite operacional." : "Maior leitura da janela."],
            ["Situação", "Um pico acima do limite não confirma necessariamente um episódio."]
        ];

        const cabecalho = $("cabecalho-tabela");
        const modo = bruto() ? "bruto" : "agregado";

        if (cabecalho.dataset.modo !== modo || !cabecalho.children.length) {
            cabecalho.innerHTML = `<tr>${colunas.map(([nome, ajuda]) =>
                `<th scope="col">${nome} ${botaoAjuda(ajuda)}</th>`
            ).join("")}</tr>`;

            cabecalho.dataset.modo = modo;
        }

        $("corpo-tabela").innerHTML = visiveis.length
            ? visiveis.map(i => {
                const b = estado.bins[i];
                const alerta = acimaLimite(b.maximo, c);
                const selecionado = i === estado.selecionado;

                return `
                    <tr data-indice="${i}" tabindex="0"
                        aria-selected="${selecionado}"
                        class="${selecionado ? "selecionada" : ""}">
                        <td>${bruto() ? dataHoraSegundos(b.inicio) : dataHora(b.inicio)}</td>
                        <td class="${bruto() && alerta ? "valor-alto" : ""}">
                            ${escapar(unidade(b.mediana))}
                        </td>
                        <td class="${!bruto() && alerta ? "valor-alto" : ""}">
                            ${escapar(unidade(bruto() ? c.limite : b.maximo))}
                        </td>
                        <td>${situacaoJanela(b)}</td>
                    </tr>
                `;
            }).join("")
            : `<tr><td colspan="4" class="linha-vazia">Nenhum registro encontrado para os filtros selecionados.</td></tr>`;

        ultimoHover = -1;


        const total = estado.bins.length;

        const comDados = estado.bins.reduce(
            (n, b) => n + Number(b.quantidade > 0),
            0
        );

        const semDados = total - comDados;

        const individual = bruto();

        const tipoIntervalo = individual
            ? "intervalos"
            : "janelas";

        const descricaoDados = individual
            ? `${comDados} leituras disponíveis`
            : `${comDados} com dados`;

        const resumo =
            `${total} ${tipoIntervalo} · ` +
            `${descricaoDados} · ` +
            `${semDados} sem dados`;

        const filtroAplicado = indices.length !== total
            ? ` · ${indices.length} após filtros`
            : "";

        texto(
            "total-registros",
            resumo + filtroAplicado
        );


        texto("pagina-atual", `Página ${estado.pagina + 1} de ${paginas}`);

        $("pagina-anterior").disabled = estado.pagina === 0;
        $("proxima-pagina").disabled = estado.pagina >= paginas - 1;

        renderizarDetalhes();

        if (rolar) $("tabela-scroll").scrollTop = 0;
    }

    /* 12. Atualizações visuais */

    function renderizarVisao(automatica = false) {
        if (!estado.resposta) return;

        const horarioSelecionado =
            estado.bins[estado.selecionado]?.inicio;

        esconderAjuda();
        prepararJanelas();

        if (!automatica) {
            estado.pagina = 0;
            estado.selecionado = -1;
        } else {
            estado.selecionado = estado.bins.findIndex(
                b => b.inicio === horarioSelecionado
            );
        }

        const c = config();
        const i = estado.resposta.intervalo;

        texto("periodo-ativo",
            `Período: ${dataHora(i.inicio)} até ${dataHora(i.fim)}`
        );

        texto("resolucao", nomeResolucao(estado.resolucao));
        texto("titulo-grafico", `Evolução temporal — ${c.nome}`);

        texto("descricao-grafico",
            `Servidor ${nomeServidor()} · Limite operacional: ${unidade(c.limite)}` +
            (estado.zoom ? " · Episódio ampliado" : "")
        );

        texto("texto-grafico",
            !estado.resposta.leituras.length
                ? "Não há leituras disponíveis para o recurso no período."
                : estado.zoom
                    ? "Leituras individuais de 10 segundos. Lacunas indicam ausência de dados."
                    : "Mediana, P10, P90 e máximo por janela. Lacunas indicam ausência de dados. Somente leituras de qualidade confirmada identificam episódios."
        );

        renderizarSeletor();
        renderizarResumo();
        renderizarGrafico();
        renderizarTabela(!automatica);
    }

    /* 13. Eventos */

    function configurarEventos() {
        // Servidor e recurso utilizam a mesma regra de atualização.
        ["servidor", "recurso"].forEach(id => {
            $(id).addEventListener("change", e => {
                estado[id] = e.target.value;
                agendarConsulta();
            });
        });

        $("periodo").addEventListener("change", e => {
            estado.periodo = e.target.value;
            $("campo-data").hidden = estado.periodo !== "data";
            estado.data = $("data-alvo").value;
            agendarConsulta();
        });

        $("data-alvo").addEventListener("change", e => {
            estado.data = e.target.value;
            agendarConsulta();
        });

        $("comparacao").addEventListener("click", e => {
            const recurso = e.target.closest("[data-recurso]")?.dataset.recurso;

            if (!NOMES.includes(recurso) || recurso === estado.recurso) return;

            estado.recurso = $("recurso").value = recurso;
            agendarConsulta();
        });

        $("episodio").addEventListener("change", e => {
            estado.episodioId = e.target.value;
            estado.zoom = false;
            limparFiltrosTabela();
            renderizarVisao();
        });


        ["zoom", "voltar"].forEach(id => {
            $(id).addEventListener("click", () => {
                if (id === "zoom" && !episodioAtual()) return;

                estado.zoom = id === "zoom";

                limparFiltrosTabela();

                // Prioriza as leituras disponíveis ao ampliar.
                // Ao voltar, restaura a visualização completa.
                if (estado.zoom) {
                    estado.filtroTabela = "dados";
                    atualizarBotoesFiltro();
                }

                // Não recalcula os KPIs nem consulta a API.
                renderizarVisao();
            });
        });


        $("busca-tabela").addEventListener("input", e => {
            estado.busca = e.target.value;
            estado.pagina = 0;
            renderizarTabela(true);
        });

        Object.entries(filtroIds).forEach(([filtro, id]) => {
            $(id).addEventListener("click", () => {
                estado.filtroTabela = filtro;
                estado.pagina = 0;
                atualizarBotoesFiltro();
                renderizarTabela(true);
            });
        });

        [["pagina-anterior", -1], ["proxima-pagina", 1]].forEach(([id, passo]) => {
            $(id).addEventListener("click", () => {
                estado.pagina += passo;
                renderizarTabela(true);
            });
        });

        function selecionarLinha(e) {
            if (e.target.closest(".ajuda")) return;

            const linha = e.target.closest("tr[data-indice]");

            if (linha) selecionarJanela(Number(linha.dataset.indice));
        }

        $("corpo-tabela").addEventListener("click", selecionarLinha);

        $("corpo-tabela").addEventListener("keydown", e => {
            if (!["Enter", " "].includes(e.key) || e.target.closest(".ajuda")) return;

            e.preventDefault();
            selecionarLinha(e);
        });

        $("grafico-temporal").addEventListener("mouseleave", () => destacarLinha(-1));
    }

    /* 14. Inicialização */

    async function iniciar() {
        if (typeof Chart === "undefined") {
            $("erro").hidden = false;
            texto("erro", "Não foi possível carregar o Chart.js.");
            return;
        }

        estado.recurso = $("recurso").value;
        estado.periodo = $("periodo").value;

        configurarCalendario();
        configurarTooltips();
        configurarEventos();

        const campos = ["servidor", "recurso", "periodo", "data-alvo"];
        campos.forEach(id => { $(id).disabled = true; });

        limparVisualizacao(true);
        texto("status-diagnostico", "Carregando servidores autorizados...");

        try {
            await carregarServidores();

            campos.forEach(id => { $(id).disabled = false; });

            texto("status-diagnostico", "Carregando dados do servidor...");
            await consultarDiagnostico();

        } catch (erro) {
            limparVisualizacao();
            $("erro").hidden = false;
            texto("erro", erro.message);
            texto("status-diagnostico", erro.message);
        }
    }

    iniciar();
})();
