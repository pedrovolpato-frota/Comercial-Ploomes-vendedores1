import axios from 'axios';
import dotenv from 'dotenv';
import { readFileSync, writeFileSync, existsSync } from 'fs';
dotenv.config();

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// INSTÂNCIA AXIOS – PLOOMES API2
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const ploomesApi = axios.create({
    baseURL: 'https://api2.ploomes.com/',
    headers: {
        'User-Key': process.env.PLOOMES_USER_KEY,
        'Content-Type': 'application/json'
    }
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// REPRESENTANTES (vendedores autorizados a usar este bot)
// id = OwnerId no Ploomes | tel = número WhatsApp (sem +, sem @)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export const REPRESENTANTES = [
    { nome: 'TULIO',    id: 40084264,  tel: '559191822706'  },
    { nome: 'DOUGLAS',  id: 40059176,  tel: '554498525495'  },
    { nome: 'EDER',     id: 40059178,  tel: '554499728428'  },
    { nome: 'EDMILSON', id: 40062636,  tel: '556984865000'  },
    { nome: 'RICARDO',  id: 40059177,  tel: '554498150636'  },
    { nome: 'PETERSON', id: 40061237,  tel: '5519981320024' },
    { nome: 'ROBSON',   id: 40061295,  tel: '554499366387'  },
    { nome: 'PEDRO',    id: 40083801,  tel: '554498780926'  },
    { nome: 'ANDREY',   id: 40051421,  tel: '554491058465'}
];

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// CAMPOS CUSTOMIZADOS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// GUID do campo "Origem" em Contatos (OtherProperties).
const CAMPO_ORIGEM_CONTATO = 'contact_D2DCF498-717C-456F-B8F2-0E5BCF6E7F6E';

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SEGMENTOS DO CLIENTE (LineOfBusinessId)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export const SEGMENTOS = {
    '1': { nome: 'Agricultor',       id: 40563118  },
    '2': { nome: 'Autônomo',         id: 40551914  },
    '3': { nome: 'Construção Civil', id: 40666010  },
    '4': { nome: 'Frigorífico',      id: 40551915  },
    '5': { nome: 'Pecuária',         id: 40355006  },
    '6': { nome: 'Transportes',      id: 40355035  },
    '7': { nome: 'Outros',           id: 120000114 }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ORIGENS DO NEGÓCIO (OtherProperties do Deal)
// GUID: deal_C9074870-2B69-4DD4-A514-A541478FD82E
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
export const ORIGENS_NEGOCIO = {
    '1': { nome: 'Facebook',  id: 422984127 },
    '2': { nome: 'Google',    id: 422984125 },
    '3': { nome: 'Instagram', id: 422984123 },
    '4': { nome: 'Site',      id: 422984119 },
    '5': { nome: 'Outros',    id: null      }
};

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// HELPERS LOCAIS
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** Retorna o representante pelo número de WhatsApp (remove @c.us se vier) */
export function buscarVendedorPorTel(tel) {
    const telLimpo = tel.replace('@c.us', '');
    return REPRESENTANTES.find(r => r.tel === telLimpo) || null;
}

/**
 * Formata um telefone normalizado (ex: "5544998780926") para exibição:
 * "(44) 99878-0926"
 * Suporta números de 8 e 9 dígitos (sem o DDD).
 */
function formatarTelefoneExibicao(telNorm) {
    const semDDI = telNorm.startsWith('55') ? telNorm.slice(2) : telNorm;
    const ddd = semDDI.slice(0, 2);
    const num = semDDI.slice(2);
    if (num.length === 9) return `(${ddd}) ${num.slice(0, 5)}-${num.slice(5)}`;
    if (num.length === 8) return `(${ddd}) ${num.slice(0, 4)}-${num.slice(4)}`;
    return telNorm;
}

/** Retorna todas as variantes de formato de um telefone normalizado */
function variantesTelefone(telefone) {
    const semDDI    = telefone.startsWith('55') ? telefone.slice(2) : telefone;
    const comDDI    = telefone.startsWith('55') ? telefone : '55' + telefone;
    const formatted = formatarTelefoneExibicao(comDDI);
    return [comDDI, semDDI, formatted]; // ex: ["5544998780926","44998780926","(44) 99878-0926"]
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// CACHE LOCAL DE TELEFONE → CONTATO
// Evita duplicatas mesmo quando a API Ploomes não permite
// filtrar contatos por telefone (retorna 403 Forbidden).
// Arquivo: phone-cache.json no diretório do bot.
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const PHONE_CACHE_FILE = './phone-cache.json';

function _lerCache() {
    try {
        if (existsSync(PHONE_CACHE_FILE))
            return JSON.parse(readFileSync(PHONE_CACHE_FILE, 'utf8'));
    } catch (e) {
        console.error('[phone-cache] Erro ao ler:', e.message);
    }
    return {};
}

function _salvarCache(cache) {
    try {
        writeFileSync(PHONE_CACHE_FILE, JSON.stringify(cache, null, 2));
    } catch (e) {
        console.error('[phone-cache] Erro ao salvar:', e.message);
    }
}

/** Busca contato no cache local por qualquer variante do telefone. */
function buscarNoCache(telefone) {
    const cache = _lerCache();
    for (const v of variantesTelefone(telefone)) {
        if (cache[v]) {
            console.log(`[phone-cache] Encontrado via '${v}'`);
            return cache[v];
        }
    }
    return null;
}

/** Salva contato no cache sob todas as variantes do telefone. */
function salvarNoCache(telefone, contato) {
    const cache = _lerCache();
    for (const v of variantesTelefone(telefone)) {
        cache[v] = { Id: contato.Id, Name: contato.Name, OwnerId: contato.OwnerId, PersonType: contato.PersonType };
    }
    _salvarCache(cache);
    console.log(`[phone-cache] Salvo: ${contato.Name} (${variantesTelefone(telefone)[0]})`);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// CONTATOS (Contacts)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Busca contato pelo número de telefone.
 * 1º: cache local (phone-cache.json) — sem depender da API
 * 2º: API Ploomes com PhoneNumber (3 variantes, filtro URL-encoded)
 * telefone deve ser a string normalizada com DDI: "5544998780926".
 * Retorna {Id, Name, OwnerId, PersonType} ou null.
 */
export async function buscarClientePorTelefone(telefone) {
    // 1. Cache local — rápido e não depende de permissão da API
    const cached = buscarNoCache(telefone);
    if (cached) return cached;

    // 2. API Ploomes — tenta 3 variantes com filtro URL-encoded
    for (const v of variantesTelefone(telefone)) {
        try {
            const filter = encodeURIComponent(`Phones/any(p: p/PhoneNumber eq '${v}')`);
            const resp = await ploomesApi.get(
                `Contacts?$filter=${filter}&$select=Id,Name,OwnerId,PersonType`
            );
            if (resp.data.value?.length > 0) {
                const contato = resp.data.value[0];
                console.log(`[ploomes] Encontrado via API PhoneNumber='${v}'`);
                salvarNoCache(telefone, contato); // popula cache para próximas vezes
                return contato;
            }
        } catch (e) {
            console.error(`buscarClientePorTelefone ['${v}']:`, e.response?.data || e.message);
        }
    }
    return null;
}

/** Busca cidades pelo nome (parcial). Retorna array com até 5 resultados. */
export async function buscarCidade(nome) {
    try {
        const nomeLower = nome.toLowerCase().trim().replace(/'/g, "''");
        const resp = await ploomesApi.get(
            `Cities?$filter=contains(tolower(Name),'${nomeLower}')&$select=Id,Name,StateId,CountryId&$top=5`
        );
        return resp.data.value || [];
    } catch (e) {
        console.error('buscarCidade:', e.response?.data || e.message);
        return [];
    }
}

/** Busca contato pelo ID Ploomes. Retorna {Id, Name, OwnerId} ou null. */
export async function buscarClientePorId(id) {
    try {
        const resp = await ploomesApi.get(
            `Contacts?$filter=Id eq ${id}&$select=Id,Name,OwnerId,PersonType`
        );
        return resp.data.value?.length > 0 ? resp.data.value[0] : null;
    } catch (e) {
        console.error('buscarClientePorId:', e.response?.data || e.message);
        return null;
    }
}

/**
 * Cria um novo contato no Ploomes.
 * @param {Object} dados - { nome, telefone, personType (1=PF|2=PJ), ownerId }
 * @returns {Object} { Id, Name, ... }
 */
export async function criarContato({ nome, telefone, personType, ownerId, origemId, lineOfBusinessId, cityId, stateId }) {
    // Mapeamento: PF (1) → PersonType 2 no Ploomes; PJ (2) → PersonType 1
    const tipoCorreto = personType === 1 ? 2 : 1;
    const payload = {
        Name: nome,
        PersonType: tipoCorreto,
        TypeId: tipoCorreto,
        OwnerId: ownerId,
        Phones: [{
            PhoneNumber:       formatarTelefoneExibicao(telefone), // ex: "(44) 99878-0926"
            SearchPhoneNumber: parseInt(telefone),                  // ex: 5544998780926
            TypeId:            2,
            CountryId:         76
        }]
    };
    if (lineOfBusinessId) payload.LineOfBusinessId = lineOfBusinessId;
    if (cityId)  { payload.CityId = cityId; payload.StateId = stateId; payload.CountryId = 76; }
    // ✅ FORMATO CORRETO: Array de objetos tipados (padrão Ploomes API)
    if (origemId && CAMPO_ORIGEM_CONTATO) {
        payload.OtherProperties = [{ FieldKey: CAMPO_ORIGEM_CONTATO, IntegerValue: origemId }];
    }
    const resp = await ploomesApi.post('Contacts', payload);
    const novoContato = resp.data.value[0];
    // Registra no cache local para evitar duplicata em buscas futuras
    salvarNoCache(telefone, novoContato);
    return novoContato;
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// NEGÓCIOS (Deals)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/** Lista os últimos 5 negócios de um cliente no funil de vendedores. */
export async function listarNegociosCliente(clienteId) {
    try {
        const resp = await ploomesApi.get(
            `Deals?$filter=ContactId eq ${clienteId} and PipelineId eq 40034874` +
            `&$select=Id,Title,PipelineId&$orderby=CreateDate desc&$top=5`
        );
        return resp.data.value || [];
    } catch (e) {
        console.error('listarNegociosCliente:', e.response?.data || e.message);
        return [];
    }
}

/**
 * Cria um negócio no funil dos vendedores (PipelineId 40034874 / StageId 40173328).
 * @param {Object} dados - { clienteId, nomeCliente, ownerId, titulo?, origemNegocioId?, produtosInteresse? }
 * @returns {Object} { Id, Title, ... }
 */
export async function criarNegocioVendedor({ clienteId, nomeCliente, ownerId, titulo, origemNegocioId, produtosInteresse }) {
    const agora = new Date();
    const pad = n => String(n).padStart(2, '0');
    const dataStr = `${pad(agora.getDate())}/${pad(agora.getMonth()+1)}/${agora.getFullYear()} ` +
                    `${pad(agora.getHours())}:${pad(agora.getMinutes())}:${pad(agora.getSeconds())}`;

    // ✅ FORMATO CORRETO: Array de objetos tipados (padrão Ploomes API)
    const otherProps = [
        { FieldKey: 'deal_D1A51527-0806-41DC-852C-13785CC95F87', IntegerValue: 1 },
        { FieldKey: 'deal_DA70969B-8E9B-4A66-93C4-9A2F8FF5C823', StringValue: dataStr }
    ];
    if (origemNegocioId) {
        otherProps.push({ FieldKey: 'deal_C9074870-2B69-4DD4-A514-A541478FD82E', IntegerValue: origemNegocioId });
    }
    if (produtosInteresse?.length > 0) {
        for (const id of produtosInteresse) {
            otherProps.push({ FieldKey: 'deal_8D4B37A9-552B-453F-8FE5-BD705141CA9D', IntegerValue: id });
        }
    }

    const payload = {
        Title: titulo || `Proposta – ${nomeCliente}`,
        PipelineId: 40034874,
        StageId: 40173328,
        ContactId: clienteId,
        OwnerId: ownerId,
        OtherProperties: otherProps
    };
    console.info('[criarNegocioVendedor] payload:', JSON.stringify(payload));
    try {
        const resp = await ploomesApi.post('Deals', payload);
        return resp.data.value[0];
    } catch (e) {
        console.error('[criarNegocioVendedor] erro Ploomes:', JSON.stringify(e.response?.data), '| status:', e.response?.status, '| payload:', JSON.stringify(payload));
        throw e;
    }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// PROPOSTAS (Quotes)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Cria uma proposta (Quote) completa no Ploomes.
 * O Ploomes processa Products no POST mas ignora Parts.
 * Fluxo: POST (com Products, sem Parts) → GET (Section/SectionProduct.Id) → PATCH (Parts)
 * @param {Object} payload - JSON montado pelo index.js
 * @returns {Object} { Id, QuoteNumber, ... }
 */
export async function criarProposta(payload) {
    // POST sem Parts (Ploomes não processa Parts nested no POST)
    const payloadSemParts = {
        ...payload,
        Sections: payload.Sections.map(section => ({
            ...section,
            Products: section.Products.map(({ Parts: _pp, ...prod }) => prod)
        }))
    };

    const resp = await ploomesApi.post('Quotes', payloadSemParts);
    const quote = resp.data.value[0];
    if (!quote?.Id) return quote;

    // Verifica se algum produto tem Parts para adicionar
    const totalParts = payload.Sections.reduce(
        (sum, s) => sum + s.Products.reduce((pSum, p) => pSum + (p.Parts?.length || 0), 0), 0
    );
    if (totalParts === 0) return quote;

    // PATCH: adicionar Parts em todas as sections em um único PATCH.
    // O Ploomes faz reset de TODAS as parts da proposta a cada PATCH,
    // por isso é obrigatório enviar todas as sections de uma vez.
    try {
        const qResp = await ploomesApi.get(
            `Quotes?$filter=Id eq ${quote.Id}&$expand=Sections($expand=Products)`
        );
        const returnedSections = qResp.data.value?.[0]?.Sections || [];

        // Monta array com todas as sections para um único PATCH
        const sectionsParaPatch = [];
        for (let i = 0; i < payload.Sections.length; i++) {
            const payloadSection = payload.Sections[i];

            // Localiza a section retornada pelo Ploomes pelo Code (fallback: índice)
            const retSection = returnedSections.find(s => s.Code === payloadSection.Code)
                ?? returnedSections[i];

            if (!retSection?.Id) {
                console.error(`[criarProposta] Section Code=${payloadSection.Code} não encontrada. ` +
                    `Retornadas: ${JSON.stringify(returnedSections.map(s => ({ Id: s.Id, Code: s.Code })))}`);
                continue;
            }

            // Faz match de cada produto pelo índice (Ordination) dentro da section
            const retProducts = retSection.Products || [];
            const patchProducts = payloadSection.Products.map((payloadProduct, pIdx) => {
                const { Parts: partsForProduct, ...productData } = payloadProduct;
                const retProduct = retProducts[pIdx];

                if (!retProduct?.Id) {
                    console.error(`[criarProposta] Product idx=${pIdx} não encontrado na Section Code=${payloadSection.Code}`);
                    return null;
                }

                return {
                    ...productData,
                    Id: retProduct.Id,
                    Parts: partsForProduct || []
                };
            }).filter(Boolean);

            sectionsParaPatch.push({
                Id: retSection.Id,
                Code: payloadSection.Code,
                CurrencyId: payloadSection.CurrencyId,
                Total: payloadSection.Total,
                OtherProperties: payloadSection.OtherProperties,
                Products: patchProducts
            });
        }

        if (sectionsParaPatch.length > 0) {
            const patchResp = await ploomesApi.patch(`Quotes(${quote.Id})`, {
                Sections: sectionsParaPatch
            });
            console.info(`[criarProposta] PATCH todas as sections (${sectionsParaPatch.length}):`,
                JSON.stringify(patchResp.data).slice(0, 300));
        }

        // Verificar total de Parts criadas via endpoint correto
        const verResp = await ploomesApi.get(
            `Quotes%40Products%40Parts?$filter=QuoteId eq ${quote.Id}&$select=Id`
        );
        const partsCount = verResp.data.value?.length ?? 0;
        console.info(`[criarProposta] quoteId=${quote.Id} | Parts criadas: ${partsCount}/${totalParts}`);
    } catch (e) {
        console.error('[criarProposta] Erro ao adicionar Parts:', JSON.stringify(e.response?.data) || e.message);
    }

    return quote;
}

/**
 * Busca uma proposta existente pelo número (ex: "ORC-1234") ou ID numérico.
 * Retorna { quote, parts } ou null se não encontrada.
 */
export async function buscarPropostaPorNumero(quoteIdentifier) {
    const isNumeric = /^\d+$/.test(String(quoteIdentifier).trim());
    const filter = isNumeric
        ? `Id eq ${quoteIdentifier}`
        : `QuoteNumber eq '${quoteIdentifier}'`;

    const resp = await ploomesApi.get(
        `Quotes?$filter=${filter}&$expand=Sections($expand=Products),Contact`
    );
    const quote = resp.data.value?.[0];
    if (!quote) return null;

    // Parts via endpoint correto (Quotes@Products@Parts)
    const partsResp = await ploomesApi.get(
        `Quotes%40Products%40Parts?$filter=QuoteId eq ${quote.Id}`
    );
    const parts = partsResp.data.value || [];

    console.info(`[buscarPropostaPorNumero] quoteId=${quote.Id} | QuoteNumber=${quote.QuoteNumber} | parts=${parts.length}`);
    return { quote, parts };
}

/**
 * Atualiza uma proposta existente com novo payload (dados + Parts).
 * Fluxo: GET (section/product IDs) → PATCH (dados + Parts).
 */
export async function atualizarProposta(quoteId, payload) {
    // 1. Buscar IDs das Sections e SectionProducts existentes na proposta
    const qResp = await ploomesApi.get(
        `Quotes?$filter=Id eq ${quoteId}&$expand=Sections($expand=Products)`
    );
    const existingSections = qResp.data.value?.[0]?.Sections || [];

    if (existingSections.length === 0) {
        throw new Error('[atualizarProposta] Nenhuma Section encontrada na proposta existente.');
    }

    // 2. Envia o PATCH geral (metadados do Quote) sem Sections para atualizar
    //    campos como Amount, Discount, OtherProperties do Quote
    const { Sections: _s, ...quoteMeta } = payload;
    await ploomesApi.patch(`Quotes(${quoteId})`, quoteMeta);

    // 3. Monta todas as sections e envia em um único PATCH.
    // O Ploomes faz reset de TODAS as parts da proposta a cada PATCH,
    // por isso é obrigatório enviar todas as sections de uma vez.
    const totalParts = payload.Sections.reduce(
        (sum, s) => sum + (s.Products?.[0]?.Parts?.length || 0), 0
    );

    const sectionsParaPatch = [];
    for (let i = 0; i < payload.Sections.length; i++) {
        const payloadSection = payload.Sections[i];
        const { Parts: partsForSection, ...productData } = payloadSection.Products?.[0] || {};

        // Localiza a section existente pelo Code (fallback: índice)
        const existingSection = existingSections.find(s => s.Code === payloadSection.Code)
            ?? existingSections[i];
        const existingProduct = existingSection?.Products?.[0];

        if (!existingSection?.Id || !existingProduct?.Id) {
            console.warn(`[atualizarProposta] Section Code=${payloadSection.Code} não encontrada ` +
                `na proposta existente. Existentes: ${JSON.stringify(existingSections.map(s => ({ Id: s.Id, Code: s.Code })))}`);
            continue;
        }

        sectionsParaPatch.push({
            Id: existingSection.Id,
            Code: payloadSection.Code,
            CurrencyId: payloadSection.CurrencyId,
            Total: payloadSection.Total,
            OtherProperties: payloadSection.OtherProperties,
            Products: [{
                ...productData,
                Id: existingProduct.Id,
                Parts: (partsForSection || [])
            }]
        });
    }

    if (sectionsParaPatch.length > 0) {
        const patchResp = await ploomesApi.patch(`Quotes(${quoteId})`, {
            Sections: sectionsParaPatch
        });
        console.info(`[atualizarProposta] PATCH todas as sections (${sectionsParaPatch.length}):`,
            JSON.stringify(patchResp.data).slice(0, 300));
    }

    // 4. Verificar Parts
    const verResp = await ploomesApi.get(
        `Quotes%40Products%40Parts?$filter=QuoteId eq ${quoteId}&$select=Id`
    );
    const partsCount = verResp.data.value?.length ?? 0;
    console.info(`[atualizarProposta] quoteId=${quoteId} | Parts: ${partsCount}/${totalParts}`);

    return { Id: quoteId, QuoteNumber: qResp.data.value?.[0]?.QuoteNumber };
}

/**
 * Mapa: primeiros 5 dígitos do nome da opção (ex: '90111') → Id da opção no Ploomes (IntegerValue).
 * Populado automaticamente ao chamar buscarOpcoesTransacao() no startup.
 */
export let TRANSACAO_OPTIONS_MAP = {};

/**
 * Busca as opções do campo TRANSAÇÃO (dropdown) e popula TRANSACAO_OPTIONS_MAP.
 * Chamar uma vez no startup para descobrir os IntegerValue corretos de cada opção.
 */
export async function buscarOpcoesTransacao() {
    try {
        const resp = await ploomesApi.get(
            `Fields?$filter=Key eq 'quote_D34F8D24-0943-4AD0-ABAF-17A1704708A9'&$expand=Options`
        );
        const field = resp.data.value?.[0];
        if (field?.Options?.length) {
            // Mapeia os primeiros 5 dígitos do nome da opção (CFOP) → Id da opção
            for (const opt of field.Options) {
                const code = String(opt.Name || '').substring(0, 5);
                if (code) TRANSACAO_OPTIONS_MAP[code] = opt.Id;
            }
            console.info('[buscarOpcoesTransacao] TRANSACAO_OPTIONS_MAP populado:',
                JSON.stringify(TRANSACAO_OPTIONS_MAP));
        } else {
            console.warn('[buscarOpcoesTransacao] Campo não encontrado ou sem opções. Resposta:', JSON.stringify(resp.data).slice(0, 500));
        }
        return field?.Options || [];
    } catch (e) {
        console.error('[buscarOpcoesTransacao] erro:', JSON.stringify(e.response?.data) || e.message);
        return [];
    }
}
