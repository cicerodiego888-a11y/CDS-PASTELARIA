'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const childProcess = require('node:child_process');

const {
  resolverSchemaNfe,
  validarVigenciaNormativaNfe,
  criarContextoValidacaoNfe
} = require('../../backend/services/fiscal/nfeSchemaRegistry');
const { validarSchemaXsd } = require('../../backend/services/fiscal/validarXmlFiscal');
const NFeParserService = require('../../backend/shared/nfe/NFeParserService');

const SCHEMA_ROOT = path.join(__dirname, '../../backend/schemas/nfe_v4.00');

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();
}

describe('RTC-12 — seleção explícita de schema NF-e', () => {
  it('resolve os pacotes oficiais 010i e 010h com seus leiautes versionados', () => {
    const schema010i = resolverSchemaNfe({
      schemaPackageId: 'PL_010i_v1.02',
      modelo: '55',
      versaoLeiaute: '4.00'
    });
    const schema010h = resolverSchemaNfe({
      schemaPackageId: 'PL_010h_v1.03',
      modelo: '65',
      versaoLeiaute: '4.00'
    });

    assert.equal(
      sha256(schema010i.schemaPath.replace('nfe_v4.00.xsd', 'leiauteNFe_v4.00.xsd')),
      '920EAF722FB4BF1DC807AE23629CC6DCA2829A5DB46661F635392A1E32CD44EA'
    );
    assert.equal(
      sha256(schema010h.schemaPath.replace('nfe_v4.00.xsd', 'leiauteNFe_v4.00.xsd')),
      'F1BEDCDF38E8F6536BE2F1A3FB8FB5C27A23364F62A8F7DAB0FF884635A000E6'
    );
    assert.equal(schema010i.publishedAt, '2026-12-07');
    assert.equal(schema010h.publishedAt, '2026-11-13');
    assert.notEqual(schema010i.schemaPath, schema010h.schemaPath);
    for (const profile of [schema010i, schema010h]) {
      for (const file of [
        'leiauteNFe_v4.00.xsd',
        'DFeTiposBasicos_v1.00.xsd',
        'tiposBasico_v4.00.xsd',
        'xmldsig-core-schema_v1.01.xsd'
      ]) {
        assert.ok(fs.existsSync(path.join(path.dirname(profile.schemaPath), file)), `${file} missing`);
      }
    }
  });

  it('mantém o conjunto local legado disponível sem tratá-lo como pacote oficial versionado', () => {
    const legacy = resolverSchemaNfe({
      schemaPackageId: 'CDS_LOCAL_LEGACY_V4_00',
      modelo: 55
    });

    assert.equal(legacy.origin, 'local-unversioned');
    assert.equal(legacy.publishedAt, null);
    assert.equal(legacy.schemaPath, path.join(SCHEMA_ROOT, 'nfe_v4.00.xsd'));
    assert.equal(sha256(legacy.schemaPath), legacy.entrypointSha256);
  });

  it('seleciona explicitamente 55 e 65 e preserva o modelo no contexto', () => {
    const nf55 = criarContextoValidacaoNfe({
      schemaPackageId: 'PL_010i_v1.02',
      modelo: '55',
      versaoLeiaute: '4.00',
      tipoDocumento: 'rtc',
      dataEmissao: '2026-12-08',
      ambienteValidacao: 'homologacao',
      versaoParser: 'parser-rtc12',
      versaoCatalogo: null
    });
    const nfce65 = criarContextoValidacaoNfe({
      schemaPackageId: 'PL_010i_v1.02',
      modelo: '65',
      versaoLeiaute: '4.00',
      tipoDocumento: 'legacy',
      dataEmissao: '2026-06-01',
      ambienteValidacao: 'producao',
      versaoParser: 'parser-rtc12',
      versaoCatalogo: null
    });

    assert.equal(nf55.modelo, '55');
    assert.equal(nfce65.modelo, '65');
    assert.equal(nf55.schemaPath, nfce65.schemaPath);
    assert.equal(nf55.notasTecnicas[0].version, '1.60');
    assert.equal(
      nf55.sha256Leiaute,
      '920EAF722FB4BF1DC807AE23629CC6DCA2829A5DB46661F635392A1E32CD44EA'
    );
    assert.equal(nf55.versaoCatalogo, null);
    assert.equal(nf55.validacaoEstrutural, 'NAO_EXECUTADA');
    assert.equal(nf55.vigenciaNormativa, 'VIGENTE_NA_DATA');
    assert.equal(nf55.validacaoNegocio, 'NAO_EXECUTADA');
    assert.equal(nf55.validacaoCatalogo, 'NAO_EXECUTADA');
    assert.equal(nfce65.vigenciaNormativa, 'COMPATIBILIDADE_ESTRUTURAL');
  });

  it('valida a janela explícita de homologação e produção para pacotes RTC', () => {
    assert.equal(
      validarVigenciaNormativaNfe({
        schemaPackageId: 'PL_010h_v1.03',
        modelo: '55',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-11-20',
        ambienteValidacao: 'producao'
      }),
      'VIGENTE_NA_DATA'
    );
    assert.equal(
      validarVigenciaNormativaNfe({
        schemaPackageId: 'PL_010i_v1.02',
        modelo: '65',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-12-08',
        ambienteValidacao: 'homologacao'
      }),
      'VIGENTE_NA_DATA'
    );
    assert.equal(
      validarVigenciaNormativaNfe({
        schemaPackageId: 'PL_010i_v1.02',
        modelo: '55',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-12-14',
        ambienteValidacao: 'producao'
      }),
      'VIGENTE_NA_DATA'
    );
    assert.throws(
      () => validarVigenciaNormativaNfe({
        schemaPackageId: 'PL_010i_v1.02',
        modelo: '55',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-12-08',
        ambienteValidacao: 'producao'
      }),
      { code: 'NFE_SCHEMA_NOT_EFFECTIVE' }
    );
    assert.throws(
      () => validarVigenciaNormativaNfe({
        schemaPackageId: 'PL_010h_v1.03',
        modelo: '65',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-12-14',
        ambienteValidacao: 'producao'
      }),
      { code: 'NFE_SCHEMA_SUPERSEDED' }
    );
    assert.throws(
      () => validarVigenciaNormativaNfe({
        schemaPackageId: 'PL_010i_v1.02',
        modelo: '65',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-12-08'
      }),
      { code: 'NFE_SCHEMA_VALIDATION_ENVIRONMENT_REQUIRED' }
    );
  });

  it('rejeita seleção ambígua, modelo inválido e leiaute fora dos perfis instalados', () => {
    assert.throws(
      () => resolverSchemaNfe({ modelo: '55' }),
      { code: 'NFE_SCHEMA_PROFILE_UNKNOWN' }
    );
    assert.throws(
      () => resolverSchemaNfe({ schemaPackageId: 'PL_010i_v1.02', modelo: '57' }),
      { code: 'NFE_SCHEMA_MODEL_INVALID' }
    );
    assert.throws(
      () => resolverSchemaNfe({
        schemaPackageId: 'PL_010i_v1.02',
        modelo: '65',
        versaoLeiaute: '3.10'
      }),
      { code: 'NFE_SCHEMA_LAYOUT_UNSUPPORTED' }
    );
  });

  it('exige contexto explícito para data, parser e catálogo, sem inferir pelo relógio local', () => {
    const base = {
      schemaPackageId: 'PL_010i_v1.02',
      modelo: '65',
      tipoDocumento: 'rtc',
      dataEmissao: '2026-12-08',
      ambienteValidacao: 'homologacao',
      versaoParser: 'parser-rtc12',
      versaoCatalogo: null
    };

    assert.throws(
      () => criarContextoValidacaoNfe({ ...base, dataEmissao: '08/12/2026' }),
      { code: 'NFE_SCHEMA_ISSUE_DATE_INVALID' }
    );
    assert.throws(
      () => criarContextoValidacaoNfe({ ...base, versaoParser: '' }),
      { code: 'NFE_SCHEMA_PARSER_VERSION_REQUIRED' }
    );
    assert.throws(
      () => criarContextoValidacaoNfe({ ...base, versaoCatalogo: '' }),
      { code: 'NFE_SCHEMA_CATALOG_VERSION_INVALID' }
    );
  });

  it('impede usar o perfil local legado para classificar documento RTC', () => {
    assert.throws(
      () => criarContextoValidacaoNfe({
        schemaPackageId: 'CDS_LOCAL_LEGACY_V4_00',
        modelo: '55',
        tipoDocumento: 'rtc',
        dataEmissao: '2026-12-08',
        ambienteValidacao: 'homologacao',
        versaoParser: 'parser-rtc12',
        versaoCatalogo: null
      }),
      { code: 'NFE_SCHEMA_DOCUMENT_KIND_UNSUPPORTED' }
    );
  });

  it('encaminha validação XSD ao pacote selecionado sem alterar o default legado', () => {
    const originalSpawnSync = childProcess.spawnSync;
    let scriptExecutado = '';

    childProcess.spawnSync = (command, args) => {
      assert.equal(command, 'python');
      scriptExecutado = args[1];
      return { status: 0, stdout: 'OK\n', stderr: '' };
    };

    try {
      const resultado = validarSchemaXsd('<NFe/>', {
        schemaPackageId: 'PL_010i_v1.02',
        modeloDoc: '55'
      });

      assert.equal(resultado.status, 'XSD_OK');
      assert.match(scriptExecutado, /versions\/PL_010i_v1\.02\/nfe_v4\.00\.xsd/);
      assert.match(scriptExecutado, /nfe_v4\.00\/versions\/PL_010i_v1\.02/);
    } finally {
      childProcess.spawnSync = originalSpawnSync;
    }
  });

  it('mantém a falha estrutural XSD distinta das demais validações', () => {
    const originalSpawnSync = childProcess.spawnSync;
    childProcess.spawnSync = () => ({ status: 0, stdout: 'FAIL\nElemento inesperado', stderr: '' });

    try {
      assert.throws(
        () => validarSchemaXsd('<NFe/>', {
          schemaPackageId: 'PL_010i_v1.02',
          modeloDoc: '65'
        }),
        { code: 'XML_XSD_INVALIDO' }
      );
    } finally {
      childProcess.spawnSync = originalSpawnSync;
    }
  });

  it('preserva grupos RTC e desconhecidos no item original do parser', async () => {
    const fixturePath = path.join(__dirname, '../shared/nfe/fixtures/nfe-proc-sample.xml');
    const fixture = fs.readFileSync(fixturePath, 'utf8');
    const xml = fixture.replace(
      '</det>',
      '<imposto><IBSCBS><CST>000</CST><cClassTrib>000000</cClassTrib></IBSCBS>' +
        '<grupoNaoCatalogado><valor>mantido</valor></grupoNaoCatalogado></imposto></det>'
    );
    const parsed = await NFeParserService.parse(xml);
    const impostoOriginal = parsed.itens[0].nfe_item_original.imposto;

    assert.equal(impostoOriginal.IBSCBS.CST, '000');
    assert.equal(impostoOriginal.IBSCBS.cClassTrib, '000000');
    assert.equal(impostoOriginal.grupoNaoCatalogado.valor, 'mantido');
  });
});
