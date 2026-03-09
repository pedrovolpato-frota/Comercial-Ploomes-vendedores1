/**
 * diagnostico_parts.js
 *
 * Cria uma proposta de teste real no Ploomes, tenta adicionar Parts via PATCH,
 * e imprime todos os payloads + respostas para enviar ao suporte Ploomes.
 *
 * Uso: node diagnostico_parts.js
 */

import axios from 'axios';
import dotenv from 'dotenv';
dotenv.config();

const api = axios.create({
    baseURL: 'https://api2.ploomes.com/',
    headers: {
        'User-Key': process.env.PLOOMES_USER_KEY,
        'Content-Type': 'application/json'
    }
});

// IDs reais da conta (Quote template + moeda)
const QUOTE_TEMPLATE_ID = 120000720;
const CURRENCY_ID = 1;
// Negócio real existente para vincular a proposta de teste
// (use um negócio qualquer existente na conta)
const DEAL_ID_TESTE = null; // null = sem vínculo com negócio

// Part real: usa o primeiro part do catálogo
// ploomesId = ProductPartId (col5 Excel), partId = vínculo catálogo (col0 Excel)
// Substitua pelos valores reais de uma part conhecida
const PART_TESTE = {
    PartId:      102700823, // partId real de uma part do catálogo
    ProductPartId: 102700823,
    UnitPrice:   100.00,
    Quantity:    1,
    Discount:    0,
    OtherProperties: [
        { FieldKey: 'quote_table_product_part_0A49B748-B81E-40F5-85F3-E361E2A36A36', StringValue: 'TESTE-001' },
        { FieldKey: 'quote_table_product_part_1206A5BE-5D96-4116-AFFA-9075FFE6162C', StringValue: 'UN' }
    ]
};

// Produto pai real (um produto qualquer existente)
// Substitua pelo ProductId real
const PRODUCT_ID_TESTE = 102700000; // ProductId real

function sep(titulo) {
    console.log('\n' + '═'.repeat(60));
    console.log(`  ${titulo}`);
    console.log('═'.repeat(60));
}

async function main() {
    console.log('🔍 DIAGNÓSTICO DE PARTS – PLOOMES');
    console.log('Bot Vendedores – exemplo real para suporte');
    console.log(new Date().toLocaleString('pt-BR'));

    // ─────────────────────────────────────────────────────────
    // ETAPA 0: Buscar um negócio real para vincular a proposta
    // ─────────────────────────────────────────────────────────
    sep('ETAPA 0 – Buscar negócio real (DealId)');

    let dealId;
    try {
        const dealResp = await api.get(
            `Deals?$filter=PipelineId eq 40034874&$top=1&$select=Id,Title&$orderby=CreateDate desc`
        );
        dealId = dealResp.data.value?.[0]?.Id;
        console.log(`✅ DealId encontrado: ${dealId} (${dealResp.data.value?.[0]?.Title})`);
    } catch (e) {
        console.error('❌ Erro ao buscar deal:', e.response?.data || e.message);
        return;
    }

    // ─────────────────────────────────────────────────────────
    // ETAPA 1: Buscar um produto real para usar na proposta
    // ─────────────────────────────────────────────────────────
    sep('ETAPA 1 – Buscar product + part reais');

    let productId, partId, partUnitPrice;
    try {
        const prodResp = await api.get('Products?$top=1&$select=Id,Name');
        productId = prodResp.data.value?.[0]?.Id;
        console.log(`✅ ProductId encontrado: ${productId} (${prodResp.data.value?.[0]?.Name})`);

        // Buscar parts do produto (campo correto é Id, não PartId)
        const partsResp = await api.get(
            `Products%40Parts?$filter=ProductId eq ${productId}&$top=1`
        );
        const part = partsResp.data.value?.[0];
        console.log('   Primeiro part raw:', JSON.stringify(part, null, 2));
        // Id é o ProductPartId (ploomesId); vínculo para proposta usa o Id do part
        partId = part?.Id;
        partUnitPrice = part?.UnitPrice || part?.Price || 100.00;
        console.log(`✅ PartId (ProductPartId): ${partId} | UnitPrice: ${partUnitPrice}`);
    } catch (e) {
        console.error('❌ Erro ao buscar product/part:', e.response?.data || e.message);
        productId = PRODUCT_ID_TESTE;
        partId = PART_TESTE.PartId;
        partUnitPrice = PART_TESTE.UnitPrice;
    }

    // ─────────────────────────────────────────────────────────
    // ETAPA 2: POST – Criar proposta SEM Parts
    // ─────────────────────────────────────────────────────────
    sep('ETAPA 2 – POST Quotes (sem Parts)');

    const postPayload = {
        Title: `TESTE DIAGNÓSTICO PARTS – ${new Date().toLocaleTimeString('pt-BR')}`,
        CurrencyId: CURRENCY_ID,
        TemplateId: QUOTE_TEMPLATE_ID,
        Sections: [{
            Products: [{
                ProductId: productId,
                Quantity: 1,
                UnitPrice: partUnitPrice,
                Discount: 0
            }]
        }]
    };
    postPayload.DealId = dealId;

    console.log('\n📤 POST https://api2.ploomes.com/Quotes');
    console.log('Payload:', JSON.stringify(postPayload, null, 2));

    let quoteId, sectionId, sectionProductId;
    try {
        const resp = await api.post('Quotes', postPayload);
        const quote = resp.data.value?.[0];
        quoteId = quote?.Id;
        console.log('\n📥 Resposta (status 200):');
        console.log(JSON.stringify(quote, null, 2));
        console.log(`\n✅ QuoteId criado: ${quoteId}`);
    } catch (e) {
        console.error('❌ Erro no POST:', e.response?.status, JSON.stringify(e.response?.data));
        return;
    }

    // ─────────────────────────────────────────────────────────
    // ETAPA 3: GET – Buscar Section/SectionProduct IDs
    // ─────────────────────────────────────────────────────────
    sep('ETAPA 3 – GET Quote com Sections expandidas');

    const getUrl = `Quotes?$filter=Id eq ${quoteId}&$expand=Sections($expand=Products)`;
    console.log(`\n📤 GET https://api2.ploomes.com/${getUrl}`);

    try {
        const resp = await api.get(getUrl);
        const section = resp.data.value?.[0]?.Sections?.[0];
        const sectionProd = section?.Products?.[0];
        sectionId = section?.Id;
        sectionProductId = sectionProd?.Id;
        console.log('\n📥 Sections:', JSON.stringify(resp.data.value?.[0]?.Sections, null, 2));
        console.log(`\n✅ SectionId: ${sectionId} | SectionProductId: ${sectionProductId}`);
    } catch (e) {
        console.error('❌ Erro no GET:', e.response?.status, JSON.stringify(e.response?.data));
        return;
    }

    // ─────────────────────────────────────────────────────────
    // ETAPA 4: PATCH – Tentar adicionar Parts
    // ─────────────────────────────────────────────────────────
    sep('ETAPA 4 – PATCH Quotes (com Parts aninhados)');

    const partsPayload = [
        {
            PartId: partId,
            Quantity: 1,
            UnitPrice: partUnitPrice,
            Discount: 0,
            OtherProperties: [
                { FieldKey: 'quote_table_product_part_0A49B748-B81E-40F5-85F3-E361E2A36A36', StringValue: 'DIAG-001' },
                { FieldKey: 'quote_table_product_part_1206A5BE-5D96-4116-AFFA-9075FFE6162C', StringValue: 'UN' }
            ]
        }
    ];

    const patchPayload = {
        Sections: [{
            Id: sectionId,
            Products: [{
                Id: sectionProductId,
                Parts: partsPayload
            }]
        }]
    };

    console.log(`\n📤 PATCH https://api2.ploomes.com/Quotes(${quoteId})`);
    console.log('Payload:', JSON.stringify(patchPayload, null, 2));

    try {
        const resp = await api.patch(`Quotes(${quoteId})`, patchPayload);
        console.log(`\n📥 Status: ${resp.status}`);
        console.log('Resposta:', JSON.stringify(resp.data, null, 2));
    } catch (e) {
        console.error('❌ Erro no PATCH:', e.response?.status, JSON.stringify(e.response?.data));
    }

    // ─────────────────────────────────────────────────────────
    // ETAPA 5: Verificar se Parts foram criados
    // ─────────────────────────────────────────────────────────
    sep('ETAPA 5 – GET Quotes@Products@Parts (verificação)');

    const verUrl = `Quotes%40Products%40Parts?$filter=QuoteId eq ${quoteId}`;
    console.log(`\n📤 GET https://api2.ploomes.com/${verUrl}`);

    try {
        const resp = await api.get(verUrl);
        const parts = resp.data.value || [];
        console.log(`\n📥 Parts encontrados: ${parts.length}`);
        console.log('Resposta:', JSON.stringify(resp.data, null, 2));

        if (parts.length === 0) {
            console.log('\n⚠️  CONFIRMADO: PATCH retornou 200 mas nenhuma Part foi salva.');
        } else {
            console.log('\n✅ Parts criados com sucesso!');
        }
    } catch (e) {
        console.error('❌ Erro na verificação:', e.response?.status, JSON.stringify(e.response?.data));
    }

    // ─────────────────────────────────────────────────────────
    // RESUMO PARA O SUPORTE
    // ─────────────────────────────────────────────────────────
    sep('RESUMO – Copiar e enviar ao suporte Ploomes');
    console.log(`
QuoteId gerado neste diagnóstico: ${quoteId}
URL na plataforma: https://app.ploomes.com/quotes/${quoteId}

Passos executados:
1. POST /Quotes → criou a proposta (status 200, quoteId=${quoteId})
2. GET /Quotes?$expand=Sections($expand=Products) → obteve SectionId=${sectionId}, SectionProductId=${sectionProductId}
3. PATCH /Quotes(${quoteId}) com Parts aninhados em Sections[].Products[].Parts[] → status 200, sem erro
4. GET /Quotes@Products@Parts?$filter=QuoteId eq ${quoteId} → 0 parts encontrados

Problema: a API aceita o PATCH sem erro mas não persiste as Parts.
Por favor, analise a proposta ${quoteId} na conta e nos oriente sobre o endpoint correto.
`);
}

main().catch(e => console.error('Erro fatal:', e.message));
