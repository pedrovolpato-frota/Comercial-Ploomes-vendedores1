import pkg from 'whatsapp-web.js';
const { Client, LocalAuth } = pkg;
import qrcode from 'qrcode-terminal';
import fs from 'fs';
import winston from 'winston';

import {
    buscarVendedorPorTel,
    buscarClientePorTelefone,
    buscarClientePorId,
    buscarCidade,
    criarContato,
    listarNegociosCliente,
    criarNegocioVendedor,
    criarProposta,
    REPRESENTANTES,
    SEGMENTOS,
    ORIGENS_NEGOCIO
} from './ploomes.js';

import { PRECOS_PARTS } from './precos.js';

import {
    getProduto,
    getMsgSerie,
    getMsgOpcionaisSelecionados,
    buildGruposProdutos,
    getMenuGrupos,
    getMenuProdutosFiltrados,
    getGruposConfiguravelDoProduto,
    GRUPOS_SERIE_CONFIG
} from './produtos.js';

// Mapa de grupos construído uma vez no startup
const GRUPOS_PRODUTOS = buildGruposProdutos();

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// VERSÃO
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const VERSION = '1.8.0';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// LOGGER
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
if (!fs.existsSync('./logs')) fs.mkdirSync('./logs');

const logger = winston.createLogger({
    level: 'info',
    format: winston.format.combine(
        winston.format.timestamp({ format: 'DD/MM/YYYY HH:mm:ss' }),
        winston.format.printf(({ timestamp, level, message }) =>
            `[${timestamp}] ${level.toUpperCase()}: ${message}`)
    ),
    transports: [
        new winston.transports.Console(),
        new winston.transports.File({
            filename: './logs/bot.log',
            maxsize: 5 * 1024 * 1024,
            maxFiles: 5,
            tailable: true
        })
    ]
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// PERSISTÊNCIA DE ESTADO
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const ESTADOS_FILE = './estados_conversa.json';
const TIMEOUT_CONVERSA_MS = 60 * 60 * 1000; // 1 hora

function carregarEstados() {
    try {
        if (fs.existsSync(ESTADOS_FILE)) {
            const dados = JSON.parse(fs.readFileSync(ESTADOS_FILE, 'utf8'));
            logger.info(`📂 ${Object.keys(dados).length} conversa(s) restaurada(s)`);
            return dados;
        }
    } catch (e) { logger.warn('⚠️ Erro ao carregar estados: ' + e.message); }
    return {};
}

function salvarEstados(estados) {
    try { fs.writeFileSync(ESTADOS_FILE, JSON.stringify(estados, null, 2)); }
    catch (e) { logger.error('❌ Erro ao salvar estados: ' + e.message); }
}

function setEstado(chatID, dados) {
    estadosConversa[chatID] = { ...dados, ultimaAtividade: Date.now() };
    salvarEstados(estadosConversa);
}

function delEstado(chatID) {
    delete estadosConversa[chatID];
    salvarEstados(estadosConversa);
}

const estadosConversa = carregarEstados();

// Limpeza de conversas expiradas (a cada 15 min)
setInterval(() => {
    const agora = Date.now();
    let n = 0;
    for (const [id, e] of Object.entries(estadosConversa)) {
        if (agora - (e.ultimaAtividade || 0) > TIMEOUT_CONVERSA_MS) {
            delete estadosConversa[id];
            n++;
        }
    }
    if (n > 0) {
        salvarEstados(estadosConversa);
        logger.info(`⏱️ ${n} conversa(s) expirada(s) removida(s)`);
    }
}, 15 * 60 * 1000);

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FILA DE MENSAGENS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const filas = {};

function enfileirar(chatID, fn) {
    if (!filas[chatID]) filas[chatID] = Promise.resolve();
    filas[chatID] = filas[chatID].then(fn).catch(e => {
        logger.error(`❌ Erro na fila [${chatID}]: ${e.message}`);
    });
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// NÚMEROS AUTORIZADOS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const TELS_AUTORIZADOS = new Set(REPRESENTANTES.map(r => r.tel + '@c.us'));

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// CLIENT WHATSAPP
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
let botIniciadoEm = 0;

const client = new Client({
    authStrategy: new LocalAuth({ clientId: 'bot-vendedores' }),
    puppeteer: {
        headless: 'new',
        executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        protocolTimeout: 0,
        args: [
            '--no-sandbox', '--disable-setuid-sandbox',
            '--disable-dev-shm-usage', '--disable-gpu',
            '--no-first-run', '--no-zygote', '--disable-extensions'
        ]
    }
});

client.on('qr', qr => qrcode.generate(qr, { small: true }));

client.on('ready', () => {
    botIniciadoEm = Math.floor(Date.now() / 1000);
    logger.info(`🚀 Bot Vendedores v${VERSION} online!`);
    logger.info(`👥 Vendedores: ${REPRESENTANTES.map(r => r.nome).join(', ')}`);
});

client.on('message', async msg => {
    const chatID = msg.from;
    if (msg.timestamp < botIniciadoEm) return;
    if (!msg.body?.trim()) return;
    if (chatID.endsWith('@g.us') || chatID.endsWith('@lid')) return;
    if (msg.isGroupMsg || msg.fromMe) return;
    if (chatID === 'status@broadcast') return;
    if (!TELS_AUTORIZADOS.has(chatID)) {
        logger.info(`🚫 Não autorizado: ${chatID}`);
        return;
    }
    enfileirar(chatID, () => processarMensagem(chatID, msg));
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ORIGENS DO CONTATO (mesmo padrão do bot de leads)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const ORIGENS = {
    '1': { nome: 'Facebook 📘',  id: 422986346  },
    '2': { nome: 'Instagram 📸', id: 422986342  },
    '3': { nome: 'TikTok 🎵',    id: 422986336  },
    '4': { nome: 'Site 🌐',      id: 422986338  },
    '5': { nome: 'Google 🔍',    id: 422986344  },
    '6': { nome: 'Outros 🧩',    id: 1200093572 }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// PRODUTOS DE INTERESSE (campo do negócio, mesmo padrão do bot de leads)
// GUID: deal_8D4B37A9-552B-453F-8FE5-BD705141CA9D
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const PRODUTOS_VENDAS = {
    '1':  { nome: 'CARROCERIA CARGA SECA',          id: 409314861  },
    '2':  { nome: 'CARROCERIA BOIADEIRA',            id: 1200139574 },
    '3':  { nome: 'REBOQUE BOIADEIRO',               id: 1200139575 },
    '4':  { nome: 'SEMIRREBOQUE BOIADEIRO 1 PISO',   id: 1200139576 },
    '5':  { nome: 'SEMIRREBOQUE BOIADEIRO 2 PISOS',  id: 1200139578 },
    '6':  { nome: 'PISO MÓVEL BIOMASSA',             id: 409301907  },
    '7':  { nome: 'PISO MÓVEL RESÍDUOS SÓLIDOS',     id: 422866636  },
    '8':  { nome: 'CARROCERIA FRANGO VIVO',          id: 422866639  },
    '9':  { nome: 'SEMIRREBOQUE FRANGO VIVO',        id: 1200214800 },
    '10': { nome: 'OUTROS',                          id: 1200088801 }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MENSAGENS DE MENU
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function getMsgOrigem() {
    return (
        `*Origem do cliente:*\n\n` +
        `1️⃣ Facebook\n` +
        `2️⃣ Instagram\n` +
        `3️⃣ TikTok\n` +
        `4️⃣ Site\n` +
        `5️⃣ Google\n` +
        `6️⃣ Outros`
    );
}

function getMsgSegmento() {
    return (
        `*Segmento do cliente:*\n\n` +
        `1️⃣ Agricultor\n` +
        `2️⃣ Autônomo\n` +
        `3️⃣ Construção Civil\n` +
        `4️⃣ Frigorífico\n` +
        `5️⃣ Pecuária\n` +
        `6️⃣ Transportes\n` +
        `7️⃣ Outros`
    );
}

function getMsgOrigemNegocio() {
    return (
        `*Origem do negócio:*\n\n` +
        `1️⃣ Facebook\n` +
        `2️⃣ Google\n` +
        `3️⃣ Instagram\n` +
        `4️⃣ Site\n` +
        `5️⃣ Outros`
    );
}

function getMsgProdutosInteresse() {
    let msg = `*Produtos de interesse:*\n\n`;
    for (const [num, p] of Object.entries(PRODUTOS_VENDAS)) {
        msg += `${num}. ${p.nome}\n`;
    }
    msg += `\nDigite os *números* separados por espaço (ex: *1 4*)\nou *PULAR* para não informar.`;
    return msg;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// HELPERS DE UI
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function responder(to, msg) {
    const chat = await client.getChatById(to);
    await chat.sendStateTyping();
    return new Promise(res => setTimeout(async () => {
        await client.sendMessage(to, msg);
        res();
    }, 800));
}

function getMenuPrincipal(nomeVendedor) {
    return (
        `Olá, *${nomeVendedor}*! 👋\n\n` +
        `*BOT DE ORÇAMENTOS* 🚛\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `📋 *ORC* – Criar novo orçamento`
    );
}

function getAjuda() {
    return (
        `*COMANDOS* ℹ️\n\n` +
        `📋 *ORC* – Novo orçamento\n\n` +
        `*Durante o fluxo:*\n` +
        `▶ *OK* – Confirmar / Avançar\n` +
        `✖ *CANCELAR* – Cancelar e voltar ao menu\n\n` +
        `*Gerenciar série (passo série):*\n` +
        `  *REM <número>* – Remover item de série\n` +
        `  *QTD <número> <qtd>* – Alterar quantidade\n\n` +
        `*Gerenciar opcionais (passo opcionais):*\n` +
        `  *<número>* – Adicionar/remover opcional\n` +
        `  *<número> <qtd>* – Definir quantidade\n` +
        `  *LISTA* – Ver opcionais selecionados\n` +
        `  *OK* – Avançar`
    );
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// NORMALIZAÇÃO DE TELEFONE
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Normaliza um número de telefone para o formato canônico brasileiro:
 * 55 + DDD (2 dígitos) + número (8-9 dígitos) = 12-13 dígitos, apenas números.
 *
 * Exemplos aceitos:
 *   44998780926        → 5544998780926
 *   5544998780926      → 5544998780926
 *   +5544998780926     → 5544998780926
 *   (44) 99878-0926    → 5544998780926
 *   44 99878-0926      → 5544998780926
 *
 * @param {string} raw - Telefone no formato que o usuário digitou
 * @returns {string} Apenas dígitos com prefixo 55, ou string vazia se inválido
 */
function normalizarTelefone(raw) {
    // 1. Remove tudo que não é dígito
    const digits = raw.replace(/\D/g, '');

    // 2. Garante o prefixo do Brasil (55)
    //    Já tem código do país (12-13 dígitos iniciando com 55) → retorna como está
    if (digits.startsWith('55') && digits.length >= 12 && digits.length <= 14) return digits;

    // 3. Tem apenas DDD + número (10-11 dígitos) → adiciona 55
    if (digits.length >= 10 && digits.length <= 11) return '55' + digits;

    // 4. Fora do padrão esperado → retorna como está (validação posterior rejeita)
    return digits;
}

/**
 * Verifica se uma string pode ser tratada como telefone (após normalização).
 * Retorna true se o resultado normalizado tiver 12 ou 13 dígitos.
 */
function ehTelefoneValido(raw) {
    const norm = normalizarTelefone(raw);
    return norm.length >= 12 && norm.length <= 13;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MENU DE CONFIGURAÇÃO DE GRUPO DE SÉRIE
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Formata o menu de seleção para um grupo configurável.
 * Mostra todas as opções, marcando o item padrão atual com ✅.
 * OK mantém o padrão e avança.
 */
function getMenuGrupoConfig(grupoConfig, idxAtual, total) {
    const { grupo, itemAtual, opcoes } = grupoConfig;
    let menu = `⚙️ *CONFIGURAÇÃO – ${grupo}*`;
    if (total > 1) menu += ` _(${idxAtual + 1} de ${total})_`;
    menu += '\n─────────────────────────\n';
    if (itemAtual) menu += `📌 *Padrão atual:* ${itemAtual.nome}\n\n`;
    menu += `*Opcionais disponíveis:*\n`;
    opcoes.forEach((op, i) => {
        menu += ` ${i + 1}. ${op.nome}\n`;
    });
    const hint = itemAtual
        ? '\n_Digite o número para substituir, ou *OK* para manter o padrão._'
        : '\n_Digite o número para selecionar._';
    menu += hint;
    return menu;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// CATEGORIAS E MENU OPCIONAIS NUMERADOS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const CATS_OPCIONAIS = [
    { nome: '🚪 Divisórias',  regex: /DIVISORIA|BAIA|PORTEIRA/i },
    { nome: '🏗️ Estrutura',   regex: /ASSOALHO|LONGARINA|CHASSI|VIGA|TRAVESSA|CANTONEIRA|PERFIL|GRADE|FUNDO|REFOR[ÇC]O/i },
    { nome: '⚡ Elétrica',    regex: /ELETRIC|LANTERNA|PISCA|FAROL|LUZ\b|CABO|FIAR|TOMADA|ANEL/i },
    { nome: '🎨 Pintura',     regex: /PINTURA|LOGO|JATEAMENTO|GALVANIZ|ZINCAGEM/i },
    { nome: '🔧 Acessórios',  regex: null },
];

function categorizarOpcional(op) {
    for (const cat of CATS_OPCIONAIS) {
        if (cat.regex && cat.regex.test(op.nome)) return cat.nome;
    }
    return '🔧 Acessórios';
}

// Aliases curtos que o vendedor pode digitar para filtrar por categoria
const CAT_ALIASES = {
    'DIVISORIA':  '🚪 Divisórias',
    'DIVISORIAS': '🚪 Divisórias',
    'ESTRUTURA':  '🏗️ Estrutura',
    'ELETRICA':   '⚡ Elétrica',
    'PINTURA':    '🎨 Pintura',
    'ACESSORIOS': '🔧 Acessórios',
};

// Aplica filtro (alias de categoria OU palavras-chave livres) sobre a lista ordenada.
function aplicarFiltroOpcionais(ordenados, filtro) {
    if (!filtro) return ordenados;
    const filtroUp = filtro.toUpperCase().trim();
    const catNome  = CAT_ALIASES[filtroUp];
    if (catNome) return ordenados.filter(op => categorizarOpcional(op) === catNome);
    const palavras = filtroUp.split(/\s+/).filter(Boolean);
    return ordenados.filter(op => palavras.every(p => op.nome.toUpperCase().includes(p)));
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// COMPATIBILIDADE OPCIONAIS ↔ PRODUTO (PISOS / GRUPOS SÉRIE)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function inferNumeroPisosFromCodigo(code) {
    if (!code) return null;
    const m = String(code).match(/(\d)P/i);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return Number.isNaN(n) ? null : n;
}

function inferNumeroPisosFromNome(nome) {
    if (!nome) return null;
    const m = String(nome).match(/(\d)\s*PISOS?/i);
    if (!m) return null;
    const n = parseInt(m[1], 10);
    return Number.isNaN(n) ? null : n;
}

function inferMaterialFromNomeProduto(nome) {
    if (!nome) return null;
    const matMatch = String(nome).match(/\b(ALUM[IÍ]NIO?|ALUMINIO|A[ÇC]O)\b/i);
    if (!matMatch) return null;
    const raw = matMatch[1].toUpperCase();
    return raw.startsWith('ALUM') ? 'ALUMÍNIO' : 'AÇO';
}

function getGrupoSeriePorPloomesId(ploomesId) {
    if (!ploomesId) return null;
    for (const [grupo, ids] of Object.entries(GRUPOS_SERIE_CONFIG)) {
        if (ids.includes(ploomesId)) return grupo;
    }
    return null;
}

function aplicarSubstituicaoSeriePorOpcional(estado, serieItems, opcionaisItems, opcional, estaAdicionando) {
    const grupoSerie = getGrupoSeriePorPloomesId(opcional.ploomesId);
    if (!grupoSerie) return { serieItems, opcionaisItems };

    const idsGrupo = GRUPOS_SERIE_CONFIG[grupoSerie] || [];

    // Quando adiciona um opcional de um grupo de série:
    //  - remove automaticamente o item de série daquele grupo
    //  - garante que só exista 1 opcional daquela categoria
    if (estaAdicionando) {
        const idsSet = new Set(idsGrupo);
        const novaSerie = serieItems.filter(s => !idsSet.has(s.ploomesId));
        const novosOpcionais = opcionaisItems.filter(
            o => !idsSet.has(o.ploomesId) || o.ploomesId === opcional.ploomesId
        );
        return { serieItems: novaSerie, opcionaisItems: novosOpcionais };
    }

    // Quando remove um opcional do grupo, se não restar nenhum item
    // (nem de série nem opcional) daquela categoria, restaura o padrão.
    const aindaTemSerie = serieItems.some(s => idsGrupo.includes(s.ploomesId));
    const aindaTemOpc = opcionaisItems.some(o => idsGrupo.includes(o.ploomesId));
    if (aindaTemSerie || aindaTemOpc) return { serieItems, opcionaisItems };

    const gruposConfig = getGruposConfiguravelDoProduto(estado.produto) || [];
    const cfg = gruposConfig.find(g => g.grupo === grupoSerie);
    if (!cfg?.itemAtual) return { serieItems, opcionaisItems };

    return { serieItems: [...serieItems, { ...cfg.itemAtual }], opcionaisItems };
}

// Retorna os opcionais do produto na ordem de exibição por categoria.
// opcionaisJaSelecionados: lista de itens já selecionados — são sempre incluídos
// independentemente dos filtros de material/pisos (garante visibilidade em modo edição).
function getOpcionaisOrdenados(produto, opcionaisJaSelecionados = []) {
    if (!produto || !produto.opcionais) return [];
    const pisosProduto    = inferNumeroPisosFromCodigo(produto.code);
    const materialProduto = inferMaterialFromNomeProduto(produto.nome);
    const selectedIds     = new Set(opcionaisJaSelecionados.map(o => o.ploomesId));

    const listaFiltrada = produto.opcionais.filter(op => {
        // Itens já selecionados são sempre visíveis (modo edição, configurador, etc.)
        if (selectedIds.has(op.ploomesId)) return true;

        // Filtro por número de pisos (1P / 2P)
        if (pisosProduto != null) {
            const pisosOp = inferNumeroPisosFromNome(op.nome);
            if (pisosOp != null && pisosOp !== pisosProduto) return false;
        }
        const grupoSerie  = getGrupoSeriePorPloomesId(op.ploomesId);
        const materialOpc = inferMaterialFromNomeProduto(op.nome);

        // Produtos de ALUMÍNIO: não mostrar fechamentos laterais em alumínio
        // pois já são padrão do produto.
        if (materialProduto === 'ALUMÍNIO' && grupoSerie === 'Fechamento Lateral') {
            if (materialOpc === 'ALUMÍNIO') return false;
        }

        // Produtos de AÇO: não sugerir opções em ALUMÍNIO para
        // Altura, Fechamento Lateral e Compartimentos.
        if (materialProduto === 'AÇO' &&
            ['Altura', 'Fechamento Lateral', 'Compartimentos'].includes(grupoSerie || '')) {
            if (materialOpc === 'ALUMÍNIO') return false;
        }

        // SRB 2P AÇO: não sugerir assoalhos em alumínio.
        const isSRB2P = /^SRB/i.test(produto.code) && pisosProduto === 2;
        if (materialProduto === 'AÇO' && isSRB2P && grupoSerie === 'Assoalho') {
            if (materialOpc === 'ALUMÍNIO') return false;
        }
        return true;
    });
    const grupos = {};
    for (const cat of CATS_OPCIONAIS) grupos[cat.nome] = [];
    for (const op of listaFiltrada) {
        const cat = categorizarOpcional(op);
        grupos[cat].push(op);
    }
    return CATS_OPCIONAIS.flatMap(cat => grupos[cat.nome]);
}

// Menu de categorias — exibido ao entrar em orc_opcionais (sem filtro ativo).
function getMenuOpcionaisCategoria(produto, opcionaisItems) {
    const fromConfigIds = new Set(opcionaisItems.filter(o => o.fromConfig).map(o => o.ploomesId));
    const todos = getOpcionaisOrdenados(produto, opcionaisItems)
        .filter(op => !fromConfigIds.has(op.ploomesId));
    if (!produto || todos.length === 0)
        return '_Nenhum opcional disponível para este produto._\n\nDigite *OK* para avançar.';

    const contagem = {};
    for (const cat of CATS_OPCIONAIS)
        contagem[cat.nome] = todos.filter(op => categorizarOpcional(op) === cat.nome).length;
    const manuais = opcionaisItems.filter(o => !o.fromConfig).length;

    let menu = `➕ *OPCIONAIS – ${produto.code}*\n`;
    menu += '─────────────────────────\n';
    menu += 'Digite uma *categoria* ou *palavra* para filtrar:\n\n';
    for (const cat of CATS_OPCIONAIS) {
        if (contagem[cat.nome] > 0)
            menu += `  ${cat.nome} _(${contagem[cat.nome]})_\n`;
    }
    menu += '\n_💡 Ou busque por palavra: PNEU, MICHELIN, LED, etc._\n';
    menu += '─────────────────────────\n';
    if (manuais > 0) menu += `✅ *${manuais} opcional(is) adicionado(s)*\n`;
    menu += '*LISTA* → ver selecionados   *OK* → finalizar';
    return menu;
}

// Menu de opcionais filtrados (por categoria ou palavra). filtro é obrigatório.
function getMenuOpcionaisNumerados(produto, opcionaisItems, filtro) {
    const fromConfigIds = new Set(opcionaisItems.filter(o => o.fromConfig).map(o => o.ploomesId));
    const todos     = getOpcionaisOrdenados(produto, opcionaisItems)
        .filter(op => !fromConfigIds.has(op.ploomesId));
    const ordenados = aplicarFiltroOpcionais(todos, filtro);

    if (!produto || ordenados.length === 0)
        return `🔍 Nenhum resultado para "*${filtro}*".\n\nTente outra palavra ou *MENU* para ver categorias.`;

    let menu = `➕ *OPCIONAIS – ${produto.code}*\n`;
    menu += `🔍 *${filtro}* — ${ordenados.length} ite${ordenados.length === 1 ? 'm' : 'ns'}\n`;
    menu += '─────────────────────────\n';
    let globalIdx = 1;
    for (const op of ordenados) {
        const sel = opcionaisItems.find(o => o.code === op.code && !o.fromConfig);
        const status = sel ? `[✅ ${sel.qty}${op.unit}]` : '[ ]';
        menu += ` ${globalIdx}. ${status} ${op.nome} (${op.unit})\n`;
        globalIdx++;
    }
    menu += '\n─────────────────────────\n';
    menu += '*N* → add/remover   *NxQTD* → qtd (ex: 3x2 ou 3x11.5)\n';
    menu += '*-N* → remover   *N N N* → vários   _(decimal: 1x11.5)_\n';
    menu += '*MENU* → categorias   *LISTA* → selecionados   *OK* → avançar';
    return menu;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// CÁLCULOS FINANCEIROS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function calcular(produto, quantidade, descontoPerc, transacao, opcionaisItems = []) {
    const precoKey = transacao ? `preco${transacao}` : 'precoBase';
    const precoPai = produto[precoKey] ?? produto.precoBase;
    const precoOpcionais = opcionaisItems.reduce((sum, op) => {
        const p = PRECOS_PARTS[op.ploomesId];
        return sum + (p ? (p[precoKey] ?? p.preco90111) : 0) * (op.qty || 0);
    }, 0);
    const unitario = precoPai + precoOpcionais;
    const descPerc = parseFloat(descontoPerc) || 0;
    const descRS = unitario * (descPerc / 100);
    const unitComDesc = unitario - descRS;
    const total = unitComDesc * quantidade;
    const totalDescRS = descRS * quantidade;
    return { unitario, precoPai, precoOpcionais, descPerc, descRS, unitComDesc, total, totalDescRS };
}

function fmtMoeda(v) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v || 0);
}

function dataEmissaoFormatada() {
    const d = new Date();
    const data = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${data} ${hora}`;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// PARSER DE PRODUTOS DE INTERESSE
// retorna array de IDs ou null se inválido
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function parseProdutosInteresse(texto) {
    const numeros = texto.trim().split(/[\s,]+/).filter(Boolean);
    const ids = [];
    for (const n of numeros) {
        const prod = PRODUTOS_VENDAS[n];
        if (!prod) return null;
        ids.push(prod.id);
    }
    return ids.length > 0 ? ids : null;
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// MONTAGEM DO PAYLOAD DA PROPOSTA (POST /Quotes)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ─── Constrói o payload de UM produto (sem wrapper de section) ───
// Todos os produtos vão na mesma Section → template do Ploomes itera Products dentro da Section.
function _buildProdutoPayload({ produto, serieItems, opcionaisItems, quantidade, descontoPerc }, transacao, aliquotaIcms) {
    const calc = calcular(produto, quantidade, descontoPerc, transacao, opcionaisItems);

    // IPI: aplica 3,25% para produtos CB (Carrocerias Boiadeiras); demais = 0
    const ipiPerc        = produto.code.startsWith('CB') ? 3.25 : 0;
    // IPI calculado sobre o valor unitário ORIGINAL (pré-desconto) × qty
    const ipiRS          = parseFloat((calc.unitario * quantidade * ipiPerc / 100).toFixed(2));
    const totalComIPI    = parseFloat((calc.total + ipiRS).toFixed(2));
    const unitComDescIPI = parseFloat((calc.unitComDesc + ipiRS / quantidade).toFixed(2));
    // ICMS calculado sobre o SubTotal (unitário × qty, sem desconto)
    const icmsRS = parseFloat((calc.unitario * quantidade * aliquotaIcms / 100).toFixed(2));

    // GroupId 40016117 = série | 40016118 = opcionais (usado pelo template da proposta)
    const todasParts = [
        ...serieItems.map(p => ({ ...p, groupId: 40016117 })),
        ...opcionaisItems.map(p => ({ ...p, groupId: 40016118 }))
    ];

    const produtoPayload = {
        ProductId: produto.id,
        CurrencyId: 1,
        ProductName: produto.nome,
        ProductCode: produto.code,
        Quantity: quantidade,
        UnitPrice: calc.unitario,
        Total: totalComIPI,
        OtherProperties: [
            { FieldKey: 'quote_product_55F19295-3478-44CA-BEDA-CA65C9B7A770', IntegerValue: 1 },
            { FieldKey: 'quote_product_5ECB5272-F9BE-45D9-AF85-0A0E122AD763', StringValue: produto.code },
            { FieldKey: 'quote_product_25F19569-481C-4015-B39C-2E7C1A4C5A77', DecimalValue: calc.unitario * quantidade },
            { FieldKey: 'quote_product_7D9DE8D1-CF33-426C-8BE4-4BFFE55CDCEF', DecimalValue: icmsRS },
            { FieldKey: 'quote_product_85FF6DD9-392A-4AA4-AF38-74CE54AE00D1', DecimalValue: ipiRS },
            { FieldKey: 'quote_product_618DD32C-4283-4D18-AF7D-7F3E2F02B181', DecimalValue: ipiPerc },
            { FieldKey: 'quote_product_FFFC7150-F799-4456-A4AA-1D0AFECF9CFB', DecimalValue: calc.descPerc },
            { FieldKey: 'quote_product_00C7138E-9062-4B79-94A9-AF7931E56F4A', DecimalValue: calc.totalDescRS },
            { FieldKey: 'quote_product_61340FF3-8472-4DA8-9E09-3A9F0E03E212', DecimalValue: unitComDescIPI },
            { FieldKey: 'quote_product_00463988-0D9F-497E-9369-F2A0CBCBEBC5', DecimalValue: totalComIPI },
            { FieldKey: 'quote_product_E8FE40CE-2AE5-40A6-B073-0082D84FE3DF', DecimalValue: 100 },
            { FieldKey: 'quote_product_2D3998A3-C2B0-4B39-9EA0-54AF1334DA79', StringValue: produto.nomeResumido }
        ],
        Parts: todasParts.map(part => {
            // Itens de série (groupId 40016117) fazem parte do produto base → preço zero.
            // Somente opcionais (groupId 40016118) recebem preço da tabela.
            const isOpcional = part.groupId === 40016118;
            const precoKey   = `preco${transacao}`;
            const precoEntry = isOpcional ? PRECOS_PARTS[part.ploomesId] : null;
            const unitPrice  = precoEntry
                ? parseFloat(((precoEntry[precoKey] ?? precoEntry.preco90111) || 0).toFixed(2))
                : 0;
            const total = parseFloat((unitPrice * (part.qty || 0)).toFixed(2));
            return {
                PartId: part.partId,
                ProductId: part.ploomesId,
                ProductCode: part.code,
                ProductName: part.nome,
                Quantity: part.qty,
                UnitPrice: unitPrice,
                Total: total,
                CurrencyId: 1,
                GroupId: part.groupId,
                Code: part.groupId === 40016117 ? 0 : 1,
                OtherProperties: [
                    { FieldKey: 'quote_table_product_part_0A49B748-B81E-40F5-85F3-E361E2A36A36', StringValue: part.code },
                    { FieldKey: 'quote_table_product_part_1206A5BE-5D96-4116-AFFA-9075FFE6162C', StringValue: part.unit || 'UN' }
                ]
            };
        })
    };

    return { produtoPayload, totalComIPI, totalDescRS: calc.totalDescRS, ipiRS, calc, produto };
}

function montarPayloadProposta(e) {
    const { contactId, dealId, vendedorId: ownerId, transacao, transacaoPloomesId, aliquotaIcms } = e;

    // Une produtos já confirmados (produtosList) com o produto atual
    const todosProdutos = [
        ...(e.produtosList || []),
        { produto: e.produto, serieItems: e.serieItems, opcionaisItems: e.opcionaisItems,
          quantidade: e.quantidade, descontoPerc: e.descontoPerc }
    ];

    let amountTotal   = 0;   // TOTAL GERAL = subtotalBruto - desc + IPI
    let subtotalBruto = 0;   // TOTAL PRODUTOS = sum(unitario × qty), sem desc e sem IPI
    let descontoTotal = 0;   // TOTAL DESC em R$
    let ipiTotal      = 0;   // TOTAL IPI em R$
    const produtos    = [];

    for (const p of todosProdutos) {
        const { produtoPayload, totalComIPI, totalDescRS, ipiRS, calc } =
            _buildProdutoPayload(p, transacao, aliquotaIcms);
        produtos.push(produtoPayload);
        amountTotal   += totalComIPI;
        descontoTotal += totalDescRS;
        ipiTotal      += ipiRS;
        subtotalBruto += calc.unitario * p.quantidade;  // bruto: sem desc, sem IPI
    }

    amountTotal   = parseFloat(amountTotal.toFixed(2));
    subtotalBruto = parseFloat(subtotalBruto.toFixed(2));
    descontoTotal = parseFloat(descontoTotal.toFixed(2));
    ipiTotal      = parseFloat(ipiTotal.toFixed(2));

    // Desconto % ponderado: totalDesc / subtotalBruto × 100
    const descPercGeral = subtotalBruto > 0
        ? parseFloat((descontoTotal / subtotalBruto * 100).toFixed(3))
        : 0;

    // Todos os produtos ficam em uma única Section (Code=0).
    // O template do Ploomes itera Products dentro da Section para renderizar cada produto.
    // quote_section_total   = TOTAL PRODUTOS (bruto, sem desc e sem IPI)
    // quote_section_8A2B9869 = TOTAL GERAL   (= bruto - desc + IPI = amountTotal)
    const section = {
        Code: 0,
        CurrencyId: 1,
        Total: subtotalBruto,
        OtherProperties: [
            { FieldKey: 'quote_section_0FBEF8A4-966D-493B-9086-A505E778FDD8', IntegerValue: todosProdutos.length },
            { FieldKey: 'quote_section_total',                                 DecimalValue: subtotalBruto  },
            { FieldKey: 'quote_section_DFEF2EEE-CCD5-4EDC-A0BA-E861374BDE19', DecimalValue: descontoTotal  },
            { FieldKey: 'quote_section_55F14639-DD1F-4F3C-8324-CAC5B85B1D80', DecimalValue: ipiTotal       },
            { FieldKey: 'quote_section_8A2B9869-F203-49AA-BF87-9E0AF3A35A74', DecimalValue: amountTotal    }
        ],
        Products: produtos
    };

    // OtherProperties do Quote: produto de referência = primeiro da lista
    const primeiro = todosProdutos[0];

    return {
        DealId: dealId,
        ContactId: contactId,
        OwnerId: ownerId,
        TemplateId: 120000720,
        CurrencyId: 1,
        Date: new Date().toISOString(),
        Amount: amountTotal,
        Discount: descontoTotal,
        OtherProperties: [
            { FieldKey: 'quote_74386954-2AF9-485F-80D5-FA4967F517D4', StringValue: dataEmissaoFormatada() },
            { FieldKey: 'quote_D34F8D24-0943-4AD0-ABAF-17A1704708A9', IntegerValue: transacaoPloomesId },
            { FieldKey: 'quote_62934165-0723-41C5-B2B4-686152173456', DecimalValue: aliquotaIcms },
            { FieldKey: 'quote_FF955C64-7FFF-4F61-92FB-8098F01A4044', DecimalValue: descPercGeral },
            { FieldKey: 'quote_749AD804-40F1-43AB-96E0-55A9C31FE0AD', IntegerValue: primeiro.produto.id }
        ],
        Sections: [section]
    };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// RESUMO DA PROPOSTA
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// Resumo completo de todos os produtos (usado no orc_resumo final)
function gerarResumo(e) {
    // Une produtos já confirmados + produto atual
    const todosProdutos = [
        ...(e.produtosList || []),
        { produto: e.produto, serieItems: e.serieItems, opcionaisItems: e.opcionaisItems,
          quantidade: e.quantidade, descontoPerc: e.descontoPerc }
    ];

    const precoKey = e.transacao ? `preco${e.transacao}` : 'preco90111';
    let totalGeral = 0;

    let t = '━━━━━━━━━━━━━━━━━━━━━━━━\n';
    t += '*RESUMO DA PROPOSTA* 📋\n';
    t += '━━━━━━━━━━━━━━━━━━━━━━━━\n\n';
    t += `👤 *Cliente:* ${e.contactNome} (ID: ${e.contactId})\n`;
    t += `📁 *Negócio ID:* ${e.dealId}\n`;
    t += `📄 *Transação:* ${e.transacao} – ${e.aliquotaIcms > 0 ? e.aliquotaIcms + '%' : 'Internacional'}\n\n`;

    for (let i = 0; i < todosProdutos.length; i++) {
        const { produto, serieItems, opcionaisItems, quantidade, descontoPerc } = todosProdutos[i];
        const calc        = calcular(produto, quantidade, descontoPerc, e.transacao, opcionaisItems);
        const ipiPerc     = produto.code.startsWith('CB') ? 3.25 : 0;
        const ipiRS       = parseFloat((calc.total * ipiPerc / 100).toFixed(2));
        const totalComIPI = parseFloat((calc.total + ipiRS).toFixed(2));
        totalGeral       += totalComIPI;

        if (todosProdutos.length > 1) t += `*── Produto ${i + 1} ──*\n`;

        t += `🚛 *${produto.code}*\n   _${produto.nome}_\n\n`;

        t += `📦 *Série (${serieItems.length} itens):*\n`;
        for (const s of serieItems) t += `  ✅ ${s.code} – ${s.nome} × ${s.qty}\n`;

        if (opcionaisItems.length > 0) {
            t += `\n➕ *Opcionais (${opcionaisItems.length}):*\n`;
            for (const op of opcionaisItems) {
                const p = PRECOS_PARTS[op.ploomesId];
                const precoUnit = p ? (p[precoKey] ?? p.preco90111) : 0;
                t += `  ✅ ${op.code} – ${op.nome} × ${op.qty} = ${fmtMoeda(precoUnit * op.qty)}\n`;
            }
        } else {
            t += `\n➕ *Opcionais:* nenhum\n`;
        }

        t += `\n💰 Qtd: ${quantidade} un.\n`;
        if (calc.precoOpcionais > 0)
            t += `  Base: ${fmtMoeda(calc.precoPai)} + opcionais: ${fmtMoeda(calc.precoOpcionais)}\n`;
        t += `  Preço unitário: ${fmtMoeda(calc.unitario)}\n`;
        if (calc.descPerc > 0) {
            t += `  Desconto: ${calc.descPerc}% → -${fmtMoeda(calc.totalDescRS)}\n`;
            t += `  Unit. c/ desconto: ${fmtMoeda(calc.unitComDesc)}\n`;
        }
        if (ipiRS > 0) t += `  IPI (${ipiPerc}%): +${fmtMoeda(ipiRS)}\n`;
        t += `  *Subtotal: ${fmtMoeda(totalComIPI)}*\n\n`;
    }

    t += '━━━━━━━━━━━━━━━━━━━━━━━━\n';
    if (todosProdutos.length > 1)
        t += `💰 *TOTAL GERAL (${todosProdutos.length} produtos): ${fmtMoeda(totalGeral)}*\n\n`;
    t += 'Digite *CONFIRMAR* para criar a proposta no Ploomes\n';
    t += 'ou *CANCELAR* para cancelar.';

    return t;
}

// Mini-resumo de UM produto + pergunta "adicionar outro?" (usado após orc_desconto)
function gerarResumoMiniProduto(e) {
    const calc        = calcular(e.produto, e.quantidade, e.descontoPerc, e.transacao, e.opcionaisItems);
    const ipiPerc     = e.produto.code.startsWith('CB') ? 3.25 : 0;
    const ipiRS       = parseFloat((calc.total * ipiPerc / 100).toFixed(2));
    const totalComIPI = calc.total + ipiRS;
    const numProd     = (e.produtosList?.length || 0) + 1;

    let t = `✅ *Produto ${numProd} configurado!*\n\n`;
    t += `🚛 *${e.produto.code}*\n   _${e.produto.nomeResumido}_\n`;
    t += `  Qtd: ${e.quantidade} un. | Unitário: ${fmtMoeda(calc.unitario)}`;
    if (calc.descPerc > 0) t += ` | Desc: ${calc.descPerc}%`;
    t += `\n  *Subtotal: ${fmtMoeda(totalComIPI)}*\n`;

    if (e.produtosList?.length > 0) {
        let totalAcum = totalComIPI;
        for (const p of e.produtosList) {
            const c   = calcular(p.produto, p.quantidade, p.descontoPerc, e.transacao, p.opcionaisItems);
            const ipi = parseFloat((c.total * (p.produto.code.startsWith('CB') ? 3.25 : 0) / 100).toFixed(2));
            totalAcum += c.total + ipi;
        }
        t += `  _(Acumulado ${numProd} produtos: ${fmtMoeda(totalAcum)})_\n`;
    }

    t += `\n━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    t += `Deseja adicionar outro produto?\n\n`;
    t += `*1.* ➕ Adicionar outro produto\n`;
    t += `*2.* ✅ Finalizar e criar proposta`;

    return t;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// HELPER: mensagem de seleção de negócio existente
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function getMsgNegocio(clienteId) {
    const deals = await listarNegociosCliente(clienteId);
    let msg = `*Negócio para a proposta:*\n\n`;
    msg += `• Digite *NOVO* – criar novo negócio\n`;
    if (deals.length > 0) {
        msg += `\nOu use um *ID de negócio existente*:\n`;
        for (const d of deals) {
            msg += `📁 *${d.Id}* – ${d.Title || 'Sem título'}\n`;
        }
    }
    return msg;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// PROCESSAMENTO PRINCIPAL
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

async function processarMensagem(chatID, msg) {
    const corpo = msg.body.trim();
    const up = corpo.toUpperCase().trim();

    const vendedor = buscarVendedorPorTel(chatID);
    if (!vendedor) return;

    logger.info(`📩 [${vendedor.nome}] "${corpo}"`);

    if (estadosConversa[chatID]) {
        estadosConversa[chatID].ultimaAtividade = Date.now();
        salvarEstados(estadosConversa);
    }

    // ── Comandos globais ──────────────────────────────────
    if (['CANCELAR', 'MENU', 'SAIR'].includes(up)) {
        delEstado(chatID);
        return responder(chatID, getMenuPrincipal(vendedor.nome));
    }
    if (['AJUDA', 'HELP', '?'].includes(up)) {
        return responder(chatID, getAjuda());
    }

    const estado = estadosConversa[chatID];

    // ── SEM ESTADO: menu principal ────────────────────────
    if (!estado) {
        if (['ORC', 'NOVO ORCAMENTO', 'ORÇAMENTO'].includes(up)) {
            setEstado(chatID, { status: 'orc_tel', vendedorId: vendedor.id, vendedorNome: vendedor.nome });
            return responder(chatID,
                `*NOVO ORÇAMENTO* 📋\n\n` +
                `Informe o *telefone do cliente* ou o *ID Ploomes*.\n\n` +
                `_Formatos aceitos:_\n` +
                `  44999999999\n` +
                `  (44) 99999-9999\n` +
                `  5544999999999\n` +
                `  +5544999999999\n\n` +
                `_CANCELAR para voltar ao menu_`
            );
        }

        return responder(chatID, getMenuPrincipal(vendedor.nome));
    }

    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    // FLUXO EM ANDAMENTO
    // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
    switch (estado.status) {

        // ═══════════════════════════════════════════════
        // ORC – IDENTIFICAÇÃO DO CLIENTE
        // ═══════════════════════════════════════════════

        case 'orc_tel': {
            // Aceita qualquer formato: dígitos, +, (), -, espaços
            const corpoLimpo = corpo.replace(/\D/g, '');
            // Determina se é telefone (≥10 dígitos após limpeza) ou ID Ploomes (< 10)
            const esPorTel = corpoLimpo.length >= 10;

            if (esPorTel) {
                // Valida como telefone após normalização
                if (!ehTelefoneValido(corpo)) {
                    return responder(chatID,
                        `❌ Telefone inválido. Exemplos aceitos:\n` +
                        `  _44999999999_\n  _(44) 99999-9999_\n  _5544999999999_\n\n` +
                        `Ou informe o *ID Ploomes* do cliente.`
                    );
                }
            } else {
                // Trata como ID Ploomes – deve ser numérico
                if (!/^\d{5,}$/.test(corpoLimpo)) {
                    return responder(chatID, `❌ Formato inválido. Digite o telefone ou ID Ploomes.`);
                }
            }

            await responder(chatID, '🔍 Buscando cliente...');

            let cliente = null;
            let telNorm = null;

            if (esPorTel) {
                telNorm = normalizarTelefone(corpo);
                cliente = await buscarClientePorTelefone(telNorm);
            } else {
                cliente = await buscarClientePorId(parseInt(corpoLimpo));
            }

            if (cliente) {
                setEstado(chatID, { ...estado, status: 'orc_origem_negocio', contactId: cliente.Id, contactNome: cliente.Name });
                return responder(chatID,
                    `✅ Cliente encontrado:\n👤 *${cliente.Name}* (ID: ${cliente.Id})\n\n` +
                    getMsgOrigemNegocio()
                );
            }
            // Não encontrado → cadastro automático
            const extras = telNorm ? { novoTel: telNorm } : {};
            setEstado(chatID, { ...estado, ...extras, status: 'orc_novo_nome' });
            return responder(chatID,
                `⚠️ Cliente não encontrado.\n\n*Vamos cadastrá-lo agora!*\n\nQual o *nome* ou *razão social*?`
            );
        }

        case 'orc_novo_nome': {
            if (corpo.length < 3) return responder(chatID, `❌ Nome muito curto.`);
            setEstado(chatID, { ...estado, novoNome: corpo.toUpperCase(), status: 'orc_novo_tipo' });
            return responder(chatID, `*Tipo do cliente:*\n\n1️⃣ Pessoa Física (PF)\n2️⃣ Pessoa Jurídica (PJ)`);
        }

        case 'orc_novo_tipo': {
            if (corpo !== '1' && corpo !== '2')
                return responder(chatID, `Digite *1* (PF) ou *2* (PJ).`);
            const novoTipo = parseInt(corpo);
            if (estado.novoTel) {
                setEstado(chatID, { ...estado, novoTipo, status: 'orc_novo_origem' });
                return responder(chatID, getMsgOrigem());
            }
            setEstado(chatID, { ...estado, novoTipo, status: 'orc_novo_tel' });
            return responder(chatID, `*Telefone* do cliente (com DDD, ex: 44999999999):`);
        }

        case 'orc_novo_tel': {
            if (!ehTelefoneValido(corpo))
                return responder(chatID,
                    `❌ Telefone inválido. Exemplos aceitos:\n` +
                    `  _44999999999_\n  _(44) 99999-9999_\n  _5544999999999_`
                );
            const telNorm = normalizarTelefone(corpo);
            const clienteExistente = await buscarClientePorTelefone(telNorm);
            if (clienteExistente) {
                setEstado(chatID, { ...estado, status: 'orc_origem_negocio', contactId: clienteExistente.Id, contactNome: clienteExistente.Name });
                return responder(chatID,
                    `✅ Cliente já cadastrado:\n👤 *${clienteExistente.Name}* (ID: ${clienteExistente.Id})\n\n` +
                    getMsgOrigemNegocio()
                );
            }
            setEstado(chatID, { ...estado, novoTel: telNorm, status: 'orc_novo_origem' });
            return responder(chatID, getMsgOrigem());
        }

        case 'orc_novo_origem': {
            const orig = ORIGENS[corpo];
            if (!orig) return responder(chatID, `❌ Opção inválida. Digite 1 a ${Object.keys(ORIGENS).length}.`);
            setEstado(chatID, { ...estado, novoOrigem: orig, status: 'orc_novo_segmento' });
            return responder(chatID, getMsgSegmento());
        }

        case 'orc_novo_segmento': {
            const seg = SEGMENTOS[corpo];
            if (!seg) return responder(chatID, `❌ Opção inválida. Digite 1 a ${Object.keys(SEGMENTOS).length}.`);
            await responder(chatID, '⏳ Cadastrando cliente...');
            try {
                const novo = await criarContato({
                    nome:             estado.novoNome,
                    telefone:         estado.novoTel,
                    personType:       estado.novoTipo,
                    ownerId:          estado.vendedorId,
                    origemId:         estado.novoOrigem?.id,
                    lineOfBusinessId: seg.id
                });
                setEstado(chatID, {
                    ...estado,
                    novoSegmentoId:   seg.id,
                    novoSegmentoNome: seg.nome,
                    status:           'orc_origem_negocio',
                    contactId:        novo.Id,
                    contactNome:      estado.novoNome
                });
                return responder(chatID,
                    `✅ Cliente criado: *${estado.novoNome}* (ID: ${novo.Id})\n\n` +
                    getMsgOrigemNegocio()
                );
            } catch (e) {
                logger.error(`criarContato: ${JSON.stringify(e.response?.data) || e.message}`);
                return responder(chatID, `❌ Erro ao criar cliente. Tente novamente.`);
            }
        }

        // ═══════════════════════════════════════════════
        // ESTADO COMPARTILHADO: BUSCA DE CIDADE + CRIAÇÃO DE CONTATO
        // ═══════════════════════════════════════════════

        case 'cidade_selecionar': {
            const nextStatus = estado.pendingNextStatus;

            const criarEProsseguir = async (cityId, stateId, cidadeNome) => {
                try {
                    await responder(chatID, '⏳ Cadastrando cliente...');
                    const novo = await criarContato({
                        nome:             estado.novoNome,
                        telefone:         estado.novoTel,
                        personType:       estado.novoTipo,
                        ownerId:          estado.vendedorId,
                        origemId:         estado.novoOrigem?.id,
                        lineOfBusinessId: estado.novoSegmentoId,
                        cityId,
                        stateId
                    });
                    if (nextStatus === 'cli_done') {
                        delEstado(chatID);
                        return responder(chatID,
                            `✅ *Cliente cadastrado!*\n\n` +
                            `👤 *${estado.novoNome}*\n` +
                            `🆔 ID Ploomes: *${novo.Id}*\n` +
                            `📱 Tel: ${estado.novoTel}\n` +
                            (cidadeNome ? `🏙️ Cidade: ${cidadeNome}\n` : '') +
                            `🔍 Origem: ${estado.novoOrigem?.nome || '-'}\n` +
                            `💼 Segmento: ${estado.novoSegmentoNome}\n\n` +
                            `Digite *ORC* para criar orçamento.`
                        );
                    }
                    setEstado(chatID, {
                        ...estado,
                        status:           nextStatus,
                        contactId:        novo.Id,
                        contactNome:      estado.novoNome,
                        cidadeOpcoes:     undefined,
                        pendingNextStatus:undefined
                    });
                    return responder(chatID,
                        `✅ Cliente criado: *${estado.novoNome}*${cidadeNome ? ` – ${cidadeNome}` : ''} (ID: ${novo.Id})\n\n` +
                        getMsgOrigemNegocio()
                    );
                } catch (e) {
                    logger.error(`criarContato: ${JSON.stringify(e.response?.data) || e.message}`);
                    return responder(chatID, `❌ Erro ao criar cliente. Tente novamente.`);
                }
            };

            if (up === 'PULAR') return criarEProsseguir(null, null, null);

            if (estado.cidadeOpcoes) {
                const idx = parseInt(corpo) - 1;
                if (isNaN(idx) || idx < 0 || idx >= estado.cidadeOpcoes.length)
                    return responder(chatID, `❌ Digite 1 a ${estado.cidadeOpcoes.length} ou *PULAR*.`);
                const c = estado.cidadeOpcoes[idx];
                return criarEProsseguir(c.Id, c.StateId, c.Name);
            }

            await responder(chatID, '🔍 Buscando cidade...');
            const cidades = await buscarCidade(corpo);
            if (cidades.length === 0)
                return responder(chatID, `❌ *${corpo}* não encontrada. Tente novamente ou *PULAR*.`);
            if (cidades.length === 1)
                return criarEProsseguir(cidades[0].Id, cidades[0].StateId, cidades[0].Name);

            let msgCid = `*${cidades.length} cidades encontradas:*\n\n`;
            cidades.forEach((c, i) => { msgCid += `${i+1}. *${c.Name}* (Estado ID: ${c.StateId})\n`; });
            msgCid += `\nDigite o *número* ou *PULAR*.`;
            setEstado(chatID, { ...estado, cidadeOpcoes: cidades });
            return responder(chatID, msgCid);
        }

        case 'orc_origem_negocio': {
            const on = ORIGENS_NEGOCIO[corpo];
            if (!on) return responder(chatID, `❌ Opção inválida. Digite 1 a ${Object.keys(ORIGENS_NEGOCIO).length}.`);
            setEstado(chatID, { ...estado, origemNegocio: on, status: 'orc_produtos_interesse' });
            return responder(chatID, `✅ Origem: *${on.nome}*\n\n` + getMsgProdutosInteresse());
        }

        case 'orc_produtos_interesse': {
            let produtosIds = [];
            if (up !== 'PULAR') {
                produtosIds = parseProdutosInteresse(corpo);
                if (!produtosIds)
                    return responder(chatID, `❌ Número inválido. Digite números de 1 a 10 ou *PULAR*.\n\n` + getMsgProdutosInteresse());
            }
            try {
                await responder(chatID, '⏳ Criando negócio...');
                const deal = await criarNegocioVendedor({
                    clienteId:        estado.contactId,
                    nomeCliente:      estado.contactNome,
                    ownerId:          estado.vendedorId,
                    origemNegocioId:  estado.origemNegocio?.id,
                    produtosInteresse: produtosIds
                });
                const nomesProds = produtosIds.map(id => {
                    const p = Object.values(PRODUTOS_VENDAS).find(pv => pv.id === id);
                    return p?.nome || id;
                }).join(', ');
                setEstado(chatID, { ...estado, status: 'orc_transacao', dealId: deal.Id });
                return responder(chatID,
                    `✅ Negócio criado! ID: *${deal.Id}*\n` +
                    `🌐 Origem: *${estado.origemNegocio?.nome}*\n` +
                    (produtosIds.length > 0 ? `🛒 Produtos: *${nomesProds}*\n\n` : '\n') +
                    `*Transação (CFOP):*\n\n` +
                    `1️⃣ 90111 – Mesma UF (19,5%)\n` +
                    `2️⃣ 90112 – Outra UF (7%)\n` +
                    `3️⃣ 90113 – Venda Internacional`
                );
            } catch (e) {
                logger.error(`criarNegocio: ${JSON.stringify(e.response?.data) || e.message}`);
                return responder(chatID, `❌ Erro ao criar negócio.`);
            }
        }

        // ═══════════════════════════════════════════════
        // ORC – TRANSAÇÃO (antes do produto)
        // ═══════════════════════════════════════════════

        case 'orc_transacao': {
            const TRANS_MAP = {
                '1': { codigo: 90111, ploomesId: 420271637, aliquota: 19.5, label: 'Mesma UF (19,5%)' },
                '2': { codigo: 90112, ploomesId: 409637780, aliquota: 7,    label: 'Outra UF (7%)' },
                '3': { codigo: 90113, ploomesId: 420257535, aliquota: 0,    label: 'Venda Internacional' }
            };
            const trans = TRANS_MAP[corpo];
            if (!trans) return responder(chatID, `❌ Opção inválida. Digite *1*, *2* ou *3*.`);
            setEstado(chatID, { ...estado, transacao: trans.codigo, transacaoPloomesId: trans.ploomesId, aliquotaIcms: trans.aliquota, status: 'orc_grupo' });
            return responder(chatID,
                `✅ Transação: *${trans.codigo}* – ${trans.label}\n\n` +
                getMenuGrupos(GRUPOS_PRODUTOS)
            );
        }

        // ═══════════════════════════════════════════════
        // ORC – GRUPO (tipo de produto)
        // ═══════════════════════════════════════════════

        case 'orc_grupo': {
            const tipos = Object.keys(GRUPOS_PRODUTOS); // ordem fixa de GRUPOS_CONFIG
            const idx = parseInt(corpo) - 1;
            if (isNaN(idx) || idx < 0 || idx >= tipos.length)
                return responder(chatID, `❌ Opção inválida. Digite 1 a ${tipos.length}.\n\n` + getMenuGrupos(GRUPOS_PRODUTOS));
            const grupoSel = tipos[idx];
            const materiais = Object.keys(GRUPOS_PRODUTOS[grupoSel]);
            // Se só houver um material, pula direto para orc_produto
            if (materiais.length === 1) {
                const mat = materiais[0];
                const keys = GRUPOS_PRODUTOS[grupoSel][mat];
                setEstado(chatID, { ...estado, produtoGrupo: grupoSel, produtoMaterial: mat, produtosFiltradosKeys: keys, status: 'orc_produto' });
                return responder(chatID,
                    `✅ Tipo: *${grupoSel}*\n\n` +
                    getMenuProdutosFiltrados(keys)
                );
            }
            // Mais de um material → perguntar
            setEstado(chatID, { ...estado, produtoGrupo: grupoSel, status: 'orc_material' });
            let menuMat = `✅ Tipo: *${grupoSel}*\n\n`;
            menuMat += `*MATERIAL*\n\n`;
            materiais.forEach((m, i) => menuMat += `*${i + 1}.* ${m}\n`);
            menuMat += `\nDigite o *número* do material:`;
            return responder(chatID, menuMat);
        }

        // ═══════════════════════════════════════════════
        // ORC – MATERIAL (AÇO / ALUMÍNIO)
        // ═══════════════════════════════════════════════

        case 'orc_material': {
            const materiais = Object.keys(GRUPOS_PRODUTOS[estado.produtoGrupo] || {});
            const idx = parseInt(corpo) - 1;
            if (isNaN(idx) || idx < 0 || idx >= materiais.length) {
                let menuMat = `❌ Opção inválida. Digite 1 a ${materiais.length}.\n\n*MATERIAL*\n\n`;
                materiais.forEach((m, i) => menuMat += `*${i + 1}.* ${m}\n`);
                return responder(chatID, menuMat);
            }
            const mat = materiais[idx];
            const keys = GRUPOS_PRODUTOS[estado.produtoGrupo][mat];
            setEstado(chatID, { ...estado, produtoMaterial: mat, produtosFiltradosKeys: keys, status: 'orc_produto' });
            return responder(chatID,
                `✅ Material: *${mat}*\n\n` +
                getMenuProdutosFiltrados(keys)
            );
        }

        // ═══════════════════════════════════════════════
        // ORC – PRODUTO (lista filtrada)
        // ═══════════════════════════════════════════════

        case 'orc_produto': {
            const keys = estado.produtosFiltradosKeys || [];
            const idx = parseInt(corpo) - 1;
            if (isNaN(idx) || idx < 0 || idx >= keys.length) {
                return responder(chatID,
                    `❌ Opção inválida. Digite 1 a ${keys.length}.\n\n` +
                    getMenuProdutosFiltrados(keys)
                );
            }
            const prod = getProduto(keys[idx]);
            if (!prod) return responder(chatID, `❌ Produto não encontrado.`);
            const serieItems = prod.serie.map(s => ({ ...s }));
            const gruposConfig = getGruposConfiguravelDoProduto(prod);

            if (gruposConfig.length > 0) {
                // Produto tem itens configuráveis → pede escolha grupo a grupo
                setEstado(chatID, {
                    ...estado,
                    status: 'orc_serie_config',
                    produto: prod,
                    serieItems,
                    opcionaisItems: [],
                    gruposConfig,
                    grupoAtualIdx: 0
                });
                return responder(chatID, getMenuGrupoConfig(gruposConfig[0], 0, gruposConfig.length));
            }
            // Sem grupos → vai direto para revisão da série
            setEstado(chatID, { ...estado, status: 'orc_serie', produto: prod, serieItems, opcionaisItems: [] });
            return responder(chatID, getMsgSerie(serieItems, prod.code));
        }

        // ═══════════════════════════════════════════════
        // ORC – CONFIGURAÇÃO DE SÉRIE (grupos obrigatórios)
        // ═══════════════════════════════════════════════

        case 'orc_serie_config': {
            const grupos       = estado.gruposConfig;
            const idxGrupo     = estado.grupoAtualIdx;
            let novaSerie      = [...estado.serieItems];
            let novosOpcionais = [...(estado.opcionaisItems || [])];

            // ── Sub-estado: aguardando quantidade em metros ──────────────
            if (estado.pendingGrupoItem) {
                const { itemEscolhido, idsDoGrupo } = estado.pendingGrupoItem;
                const qtd = parseFloat(corpo.replace(',', '.'));
                if (isNaN(qtd) || qtd <= 0) {
                    return responder(chatID,
                        `❌ Quantidade inválida. Digite em metros usando ponto como decimal.\n` +
                        `_Exemplo: 11.5_`
                    );
                }
                const idsSet = new Set(idsDoGrupo);
                novaSerie      = novaSerie.filter(s => !idsSet.has(s.ploomesId));
                novosOpcionais = novosOpcionais.filter(o => !idsSet.has(o.ploomesId));
                novosOpcionais.push({ ...itemEscolhido, qty: qtd, fromConfig: true });

                const proxIdx = idxGrupo + 1;
                if (proxIdx < grupos.length) {
                    setEstado(chatID, { ...estado, serieItems: novaSerie, opcionaisItems: novosOpcionais, grupoAtualIdx: proxIdx, pendingGrupoItem: null });
                    return responder(chatID, getMenuGrupoConfig(grupos[proxIdx], proxIdx, grupos.length));
                }
                setEstado(chatID, { ...estado, serieItems: novaSerie, opcionaisItems: novosOpcionais, status: 'orc_serie', pendingGrupoItem: null });
                return responder(chatID, `✅ *Produto configurado!*\n\n` + getMsgSerie(novaSerie, estado.produto.code));
            }

            // ── Seleção da opção do grupo ────────────────────────────────
            const grupoAtual = grupos[idxGrupo];
            // IDs completos da categoria para garantir remoção do padrão
            const idsDoGrupo = GRUPOS_SERIE_CONFIG[grupoAtual.grupo] || grupoAtual.opcoes.map(o => o.ploomesId);

            if (up === 'OK') {
                // Sem padrão → forçar seleção
                if (!grupoAtual.itemAtual) {
                    return responder(chatID,
                        `❌ Selecione uma opção (1 a ${grupoAtual.opcoes.length}).\n\n` +
                        getMenuGrupoConfig(grupoAtual, idxGrupo, grupos.length)
                    );
                }
                // Com padrão → manter e avançar
            } else {
                const numEscolhido = parseInt(corpo) - 1;
                if (isNaN(numEscolhido) || numEscolhido < 0 || numEscolhido >= grupoAtual.opcoes.length) {
                    return responder(chatID,
                        `❌ Opção inválida. Digite 1 a ${grupoAtual.opcoes.length}` +
                        (grupoAtual.itemAtual ? `, ou *OK* para manter o padrão.` : `.`) +
                        `\n\n` + getMenuGrupoConfig(grupoAtual, idxGrupo, grupos.length)
                    );
                }
                const itemEscolhido = grupoAtual.opcoes[numEscolhido];

                // Itens em METROS: pede quantidade antes de avançar
                if (itemEscolhido.unit === 'M') {
                    setEstado(chatID, { ...estado, pendingGrupoItem: { itemEscolhido, idsDoGrupo } });
                    return responder(chatID,
                        `✅ *${itemEscolhido.nome}*\n\n` +
                        `📏 Informe a quantidade em *metros*:\n_(use ponto como decimal, ex: 11.5)_`
                    );
                }

                // Itens em UN: remove padrão da série, adiciona nos opcionais
                const idsSet = new Set(idsDoGrupo);
                novaSerie      = novaSerie.filter(s => !idsSet.has(s.ploomesId));
                novosOpcionais = novosOpcionais.filter(o => !idsSet.has(o.ploomesId));
                novosOpcionais.push({ ...itemEscolhido, qty: grupoAtual.itemAtual?.qty ?? itemEscolhido.qty ?? 1, fromConfig: true });
            }

            const proxIdx = idxGrupo + 1;
            if (proxIdx < grupos.length) {
                setEstado(chatID, { ...estado, serieItems: novaSerie, opcionaisItems: novosOpcionais, grupoAtualIdx: proxIdx });
                return responder(chatID, getMenuGrupoConfig(grupos[proxIdx], proxIdx, grupos.length));
            }

            // Todos os grupos configurados → revisão da série
            setEstado(chatID, { ...estado, serieItems: novaSerie, opcionaisItems: novosOpcionais, status: 'orc_serie' });
            return responder(chatID, `✅ *Produto configurado!*\n\n` + getMsgSerie(novaSerie, estado.produto.code));
        }

        // ═══════════════════════════════════════════════
        // ORC – ITENS DE SÉRIE
        // ═══════════════════════════════════════════════

        case 'orc_serie': {
            if (up === 'OK') {
                setEstado(chatID, { ...estado, status: 'orc_opcionais', opcionaisFilter: null });
                return responder(chatID, getMenuOpcionaisCategoria(estado.produto, estado.opcionaisItems || []));
            }
            if (up.startsWith('REM ')) {
                const idx = parseInt(up.replace('REM ', '').trim()) - 1;
                if (isNaN(idx) || idx < 0 || idx >= estado.serieItems.length)
                    return responder(chatID, `❌ Número inválido. Use REM 1 a ${estado.serieItems.length}.`);
                const removido = estado.serieItems[idx];
                const novaSerie = estado.serieItems.filter((_, i) => i !== idx);
                setEstado(chatID, { ...estado, serieItems: novaSerie });
                return responder(chatID, `🗑️ Removido: *${removido.nome}*\n\n` + getMsgSerie(novaSerie, estado.produto.code));
            }
            if (up.startsWith('QTD ')) {
                const partes = up.replace('QTD ', '').trim().split(/\s+/);
                const idx = parseInt(partes[0]) - 1;
                const novaQtd = parseFloat(partes[1]?.replace(',', '.'));
                if (isNaN(idx) || idx < 0 || idx >= estado.serieItems.length || isNaN(novaQtd) || novaQtd <= 0)
                    return responder(chatID, `❌ Use: *QTD <número> <quantidade>*\nEx: QTD 2 4  ou  QTD 1 15.6`);
                const novaSerie = estado.serieItems.map((item, i) => i === idx ? { ...item, qty: novaQtd } : item);
                setEstado(chatID, { ...estado, serieItems: novaSerie });
                return responder(chatID, `✅ Qtd alterada: *${novaSerie[idx].nome}* × ${novaQtd}\n\n` + getMsgSerie(novaSerie, estado.produto.code));
            }
            return responder(chatID, `*REM <número>* – remover\n*QTD <número> <qtd>* – alterar quantidade\n*OK* – avançar`);
        }

        // ═══════════════════════════════════════════════
        // ORC – OPCIONAIS
        // ═══════════════════════════════════════════════

        case 'orc_opcionais': {
            if (up === 'OK') {
                setEstado(chatID, { ...estado, status: 'orc_qtd' });
                return responder(chatID,
                    `*Quantidade* do produto *${estado.produto.code}*:\n\n_(Digite ou *OK* para usar 1)_`
                );
            }
            if (up === 'LISTA') return responder(chatID, getMsgOpcionaisSelecionados(estado.opcionaisItems));
            if (up === 'MENU') {
                setEstado(chatID, { ...estado, opcionaisFilter: null });
                return responder(chatID, getMenuOpcionaisCategoria(estado.produto, estado.opcionaisItems));
            }

            // ── Detecta se a entrada é comando numérico ou filtro/busca ──────────
            // Separador de itens: vírgula OU espaço | Decimal: ponto (.)
            const partes = corpo.trim().split(/[\s,]+/).filter(Boolean);
            const eComandoNumerico = partes.every(t => /^-?\d+(?:[xX]\d+(?:\.\d+)?)?$/.test(t));

            if (!eComandoNumerico) {
                // Trata como filtro de categoria ou busca por palavra-chave
                const filtroNovo = corpo.trim().toUpperCase();
                setEstado(chatID, { ...estado, opcionaisFilter: filtroNovo });
                return responder(chatID, getMenuOpcionaisNumerados(estado.produto, estado.opcionaisItems, filtroNovo));
            }

            // ── Sem filtro ativo: pede que o vendedor escolha uma categoria ──────
            const filtroAtivo = estado.opcionaisFilter ?? null;
            if (!filtroAtivo) {
                return responder(chatID,
                    `⚠️ Escolha uma *categoria* ou busque por palavra antes de selecionar.\n\n` +
                    getMenuOpcionaisCategoria(estado.produto, estado.opcionaisItems)
                );
            }

            // ── Monta lista ativa (exclui fromConfig, aplica filtro) ─────────────
            let novosOp    = [...estado.opcionaisItems];
            let novaSerie  = [...estado.serieItems];
            const fromConfigIds  = new Set(novosOp.filter(o => o.fromConfig).map(o => o.ploomesId));
            const todosOrdenados = getOpcionaisOrdenados(estado.produto, novosOp)
                .filter(op => !fromConfigIds.has(op.ploomesId));
            const listaAtiva = aplicarFiltroOpcionais(todosOrdenados, filtroAtivo);

            let alterado = false;
            const msgs = [];

            for (const parte of partes) {
                const t = parte.trim();
                if (!t) continue;

                // "-N" → remover
                if (/^-\d+$/.test(t)) {
                    const n = parseInt(t.slice(1));
                    if (n < 1 || n > listaAtiva.length) { msgs.push(`❌ Item ${n} inválido`); continue; }
                    const op = listaAtiva[n - 1];
                    const idx = novosOp.findIndex(o => o.code === op.code);
                    if (idx >= 0) { novosOp.splice(idx, 1); msgs.push(`🗑️ Removido: ${op.nome}`); alterado = true; }
                    else msgs.push(`⚠️ Item ${n} não estava selecionado`);
                    ({ serieItems: novaSerie, opcionaisItems: novosOp } =
                        aplicarSubstituicaoSeriePorOpcional(estado, novaSerie, novosOp, op, false));
                    continue;
                }

                // "NxQTD" → definir quantidade (decimal com ponto: 3x11.5)
                const mQtd = t.match(/^(\d+)[xX](\d+(?:\.\d+)?)$/);
                if (mQtd) {
                    const n   = parseInt(mQtd[1]);
                    const qtd = parseFloat(mQtd[2]);
                    if (n < 1 || n > listaAtiva.length) { msgs.push(`❌ Item ${n} inválido`); continue; }
                    const op = listaAtiva[n - 1];
                    // Unidades inteiras (UN): não aceita decimal
                    if (op.unit !== 'M' && !Number.isInteger(qtd)) {
                        msgs.push(`❌ Item ${n} usa ${op.unit} — use inteiro (ex: ${n}x${Math.round(qtd)})`);
                        continue;
                    }
                    const idx = novosOp.findIndex(o => o.code === op.code);
                    if (idx >= 0) novosOp[idx] = { ...op, qty: qtd };
                    else novosOp.push({ ...op, qty: qtd });
                    msgs.push(`✅ ${op.nome} × ${qtd} ${op.unit}`);
                    alterado = true;
                    ({ serieItems: novaSerie, opcionaisItems: novosOp } =
                        aplicarSubstituicaoSeriePorOpcional(estado, novaSerie, novosOp, op, true));
                    continue;
                }

                // "N" → toggle
                if (/^\d+$/.test(t)) {
                    const n = parseInt(t);
                    if (n < 1 || n > listaAtiva.length) { msgs.push(`❌ Item ${n} inválido`); continue; }
                    const op = listaAtiva[n - 1];
                    const idx = novosOp.findIndex(o => o.code === op.code);
                    if (idx >= 0) {
                        novosOp.splice(idx, 1);
                        msgs.push(`🗑️ Removido: ${op.nome}`);
                        ({ serieItems: novaSerie, opcionaisItems: novosOp } =
                            aplicarSubstituicaoSeriePorOpcional(estado, novaSerie, novosOp, op, false));
                    } else {
                        novosOp.push({ ...op });
                        msgs.push(`✅ ${op.nome} × ${op.qty} ${op.unit}`);
                        ({ serieItems: novaSerie, opcionaisItems: novosOp } =
                            aplicarSubstituicaoSeriePorOpcional(estado, novaSerie, novosOp, op, true));
                    }
                    alterado = true;
                    continue;
                }
            }

            if (alterado) setEstado(chatID, { ...estado, serieItems: novaSerie, opcionaisItems: novosOp });

            const feedback = msgs.length > 0 ? msgs.join('\n') + '\n\n' : '';
            return responder(chatID, feedback + getMenuOpcionaisNumerados(estado.produto, novosOp, filtroAtivo));
        }

        // ═══════════════════════════════════════════════
        // ORC – QUANTIDADE E DESCONTO
        // ═══════════════════════════════════════════════

        case 'orc_qtd': {
            const qtd = up === 'OK' ? 1 : parseInt(corpo);
            if (isNaN(qtd) || qtd < 1)
                return responder(chatID, `❌ Quantidade inválida. Digite ≥ 1 ou *OK* para 1.`);
            setEstado(chatID, { ...estado, quantidade: qtd, status: 'orc_desconto' });
            return responder(chatID,
                `✅ Quantidade: *${qtd}*\n\n*Desconto* em % (ex: 5 para 5%, 0 sem desconto):`
            );
        }

        case 'orc_desconto': {
            const desc = parseFloat(corpo.replace(',', '.'));
            if (isNaN(desc) || desc < 0 || desc > 100)
                return responder(chatID, `❌ Desconto inválido. Digite entre 0 e 100.`);
            const estadoAtualizado = { ...estado, descontoPerc: desc, status: 'orc_mais_produto' };
            setEstado(chatID, estadoAtualizado);
            return responder(chatID, gerarResumoMiniProduto(estadoAtualizado));
        }

        // ═══════════════════════════════════════════════
        // ORC – ADICIONAR OUTRO PRODUTO OU FINALIZAR
        // ═══════════════════════════════════════════════

        case 'orc_mais_produto': {
            if (up === '1' || up === 'ADICIONAR') {
                // Salva produto atual na lista e volta para seleção de grupo
                const produtosListAtualizada = [
                    ...(estado.produtosList || []),
                    {
                        produto:        estado.produto,
                        serieItems:     estado.serieItems,
                        opcionaisItems: estado.opcionaisItems,
                        quantidade:     estado.quantidade,
                        descontoPerc:   estado.descontoPerc,
                    }
                ];
                setEstado(chatID, {
                    ...estado,
                    produtosList:         produtosListAtualizada,
                    // Limpa campos do produto atual para o próximo
                    produto:              undefined,
                    serieItems:           undefined,
                    opcionaisItems:       undefined,
                    quantidade:           undefined,
                    descontoPerc:         undefined,
                    produtoGrupo:         undefined,
                    produtoMaterial:      undefined,
                    produtosFiltradosKeys: undefined,
                    gruposConfig:         undefined,
                    grupoAtualIdx:        undefined,
                    pendingGrupoItem:     undefined,
                    status:               'orc_grupo',
                });
                return responder(chatID,
                    `✅ *Produto ${produtosListAtualizada.length} salvo!*\n\n` +
                    `Selecione o próximo produto:\n\n` +
                    getMenuGrupos(GRUPOS_PRODUTOS)
                );
            }

            if (up === '2' || up === 'OK' || up === 'FINALIZAR') {
                const estadoFinal = { ...estado, status: 'orc_resumo' };
                setEstado(chatID, estadoFinal);
                return responder(chatID, gerarResumo(estadoFinal));
            }

            return responder(chatID,
                `❌ Opção inválida.\n\n*1.* ➕ Adicionar outro produto\n*2.* ✅ Finalizar e criar proposta`
            );
        }

        // ═══════════════════════════════════════════════
        // ORC – CONFIRMAÇÃO
        // ═══════════════════════════════════════════════

        case 'orc_resumo': {
            if (up === 'CONFIRMAR') {
                await responder(chatID, `⏳ Criando proposta no Ploomes...`);
                try {
                    const payload = montarPayloadProposta(estado);
                    logger.info(`Payload proposta: ${JSON.stringify(payload)}`);

                    const proposta = await criarProposta(payload);

                    // Calcula total geral somando todos os produtos da proposta
                    const todosProdutos = [
                        ...(estado.produtosList || []),
                        { produto: estado.produto, serieItems: estado.serieItems,
                          opcionaisItems: estado.opcionaisItems, quantidade: estado.quantidade,
                          descontoPerc: estado.descontoPerc }
                    ];
                    let totalGeral = 0;
                    for (const { produto, quantidade, descontoPerc, opcionaisItems } of todosProdutos) {
                        const c   = calcular(produto, quantidade, descontoPerc, estado.transacao, opcionaisItems);
                        const ipi = parseFloat((c.total * (produto.code.startsWith('CB') ? 3.25 : 0) / 100).toFixed(2));
                        totalGeral += c.total + ipi;
                    }
                    totalGeral = parseFloat(totalGeral.toFixed(2));
                    delEstado(chatID);

                    const quoteNum = proposta.QuoteNumber || proposta.Id;
                    const infoProd = todosProdutos.length > 1
                        ? `📦 Produtos: *${todosProdutos.length}*\n`
                        : `🚛 Produto: *${estado.produto.code}*\n`;

                    return responder(chatID,
                        `✅ *PROPOSTA CRIADA COM SUCESSO!*\n\n` +
                        `📋 Nº: *${quoteNum}*\n` +
                        infoProd +
                        `💰 Total: *${fmtMoeda(totalGeral)}*\n` +
                        `📁 Negócio: *${estado.dealId}*\n` +
                        `👤 Cliente: *${estado.contactNome}*\n\n` +
                        `_Proposta disponível no Ploomes._\n\nDigite *ORC* para novo orçamento.`
                    );
                } catch (e) {
                    const erro = JSON.stringify(e.response?.data) || e.message;
                    logger.error(`criarProposta: ${erro}`);
                    return responder(chatID,
                        `❌ Erro ao criar proposta:\n_${erro}_\n\nDigite *CONFIRMAR* para tentar novamente ou *CANCELAR*.`
                    );
                }
            }
            return responder(chatID, `Digite *CONFIRMAR* para criar a proposta, ou *CANCELAR*.`);
        }

        default:
            delEstado(chatID);
            return responder(chatID, getMenuPrincipal(vendedor.nome));
    }
}

client.initialize();
