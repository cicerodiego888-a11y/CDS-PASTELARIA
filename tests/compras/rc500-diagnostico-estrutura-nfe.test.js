/**
 * Diagnóstico isolado da estrutura fiscal da NF-e 18012.
 * Executar: node tests/compras/rc500-diagnostico-estrutura-nfe.test.js
 */

'use strict';

const assert = require('assert');
const NFeParserService = require('../../backend/shared/nfe/NFeParserService');
const { montarResumoFiscalEntrada } = require('../../backend/services/compras/EscrituracaoEntradaCompra');
const databasePath = require.resolve('../../backend/database');
let consultasBancoBloqueadas = 0;

require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    all(_sql, _params, callback) {
      consultasBancoBloqueadas += 1;
      callback(new Error('Acesso ao banco bloqueado pelo teste isolado.'));
    }
  }
};

const { classificarEntrada } = require('../../backend/services/compras/ClassificadorEntradaCompra');

const XML_ESTRUTURA = `<?xml version="1.0"?>
<nfeProc>
  <NFe>
    <infNFe Id="NFe23261227643161000150550010000180121252730389">
      <ide><nNF>18012</nNF><serie>1</serie><mod>55</mod></ide>
      <emit><CNPJ>27643161000150</CNPJ><xNome>Fornecedor de teste</xNome></emit>
      <det nItem="1">
        <prod><cProd>18666</cProd><xProd>Item tributado</xProd><uCom>UN1</uCom><qCom>3.0000</qCom><vUnCom>3.99</vUnCom><vProd>11.97</vProd><CFOP>5403</CFOP></prod>
        <imposto>
          <ICMS><ICMS90><orig>0</orig><CST>90</CST><vBC>9.58</vBC><pICMS>18.0000</pICMS></ICMS90></ICMS>
          <PIS><PISAliq><CST>01</CST><vBC>9.58</vBC><pPIS>1.6500</pPIS><vPIS>0.16</vPIS></PISAliq></PIS>
          <COFINS><COFINSAliq><CST>01</CST><vBC>9.58</vBC><pCOFINS>7.6000</pCOFINS><vCOFINS>0.73</vCOFINS></COFINSAliq></COFINS>
          <retTrib/>
          <IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></IBSCBS>
        </imposto>
      </det>
      <det nItem="2">
        <prod><cProd>18666</cProd><xProd>Item não tributado</xProd><uCom>UN1</uCom><qCom>1.0000</qCom><vUnCom>3.99</vUnCom><vProd>3.99</vProd><CFOP>5403</CFOP></prod>
        <imposto>
          <ICMS><ICMS60><orig>0</orig><CST>60</CST><vBCSTRet>3.99</vBCSTRet></ICMS60></ICMS>
          <PIS><PISNT><CST>06</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>06</CST></COFINSNT></COFINS>
          <retTrib/>
          <IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></IBSCBS>
        </imposto>
      </det>
      <total>
        <ICMSTot><vProd>15.96</vProd><vNF>15.96</vNF></ICMSTot>
        <IBSCBSTot><vBCIBSCBS>15.96</vBCIBSCBS><gIBS><vIBS>0.00</vIBS></gIBS><gCBS><vCBS>0.00</vCBS></gCBS></IBSCBSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;

async function main() {
  const parsed = await NFeParserService.parse(XML_ESTRUTURA);

  assert.strictEqual(parsed.numero_nf, '18012');
  assert.strictEqual(parsed.itens.length, 2);
  assert.deepStrictEqual(parsed.itens.map((item) => item.cProd), ['18666', '18666']);
  assert.deepStrictEqual(parsed.itens.map((item) => item.unidade), ['UN1', 'UN1']);
  assert.deepStrictEqual(parsed.itens.map((item) => item.quantidade), [3, 1]);
  assert.deepStrictEqual(parsed.itens.map((item) => item.preco_unitario), [3.99, 3.99]);
  assert.deepStrictEqual(parsed.itens.map((item) => item.subtotal), [11.97, 3.99]);
  assert.deepStrictEqual(parsed.itens.map((item) => item.cst), ['90', '60']);
  assert.deepStrictEqual(parsed.itens.map((item) => item.cst_pis), ['01', '06']);
  assert.deepStrictEqual(parsed.itens.map((item) => item.cst_cofins), ['01', '06']);
  assert.strictEqual(parsed.itens[0].nfe_item_original.imposto.IBSCBS.CST, '000');
  assert.strictEqual(parsed.itens[0].nfe_item_original.imposto.retTrib, '');
  assert.strictEqual(parsed.itens[0].nfe_item_original.imposto.PIS.PISAliq.vBC, '9.58');
  assert.strictEqual(parsed.itens[0].nfe_item_original.imposto.PIS.PISAliq.pPIS, '1.6500');

  const resumo = montarResumoFiscalEntrada({
    xml: XML_ESTRUTURA,
    tipo_entrada: 'REVENDA',
    dadosCompra: { fornecedor: 'Fornecedor de teste', valor_total_nota: parsed.valor_total_nota }
  });

  assert.strictEqual(resumo.original.cfop, '5403');
  assert.strictEqual(resumo.valorTotal, 15.96);
  assert.strictEqual(resumo.xmlImutavel, true);

  const cnpj = '27643161000150';
  const classificacao = await classificarEntrada({
    xml: XML_ESTRUTURA,
    fornecedor_cnpj: cnpj,
    dadosCompra: { xml: XML_ESTRUTURA, fornecedor_cnpj: cnpj }
  });

  assert.strictEqual(classificacao.tipoEntrada, 'REVENDA');
  assert.strictEqual(classificacao.sinais.cfop, '5403');
  assert.strictEqual(classificacao.sinais.historico, null);
  assert.strictEqual(consultasBancoBloqueadas, 1);

  console.log('OK: estrutura fiscal processada por resumo/classificação; consulta ao banco real bloqueada.');
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
