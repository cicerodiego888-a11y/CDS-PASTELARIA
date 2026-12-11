'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_ROOT = path.resolve(__dirname, '../../schemas/nfe_v4.00');

const COMMON_OFFICIAL_SHA256 = Object.freeze({
  'nfe_v4.00.xsd': 'ADCE3646C13CEB54922EC3142FC1DC45BD4FB839AC35AD583E86C733C07D27DF',
  'tiposBasico_v4.00.xsd': '772619C85723E598840667CA66E7298A250442DF47EEB94B397D2A333CE62047',
  'xmldsig-core-schema_v1.01.xsd': 'F56744A5F51C03F027DE13F39F869307091781A9EF1D91B1EBE14719CE28E1AC'
});

const SCHEMA_PROFILES = Object.freeze({
  CDS_LOCAL_LEGACY_V4_00: Object.freeze({
    schemaPackageId: 'CDS_LOCAL_LEGACY_V4_00',
    schemaVersion: '4.00',
    publishedAt: null,
    origin: 'local-unversioned',
    supportedDocumentKinds: Object.freeze(['legacy']),
    technicalNotes: Object.freeze([]),
    schemaPath: path.join(SCHEMA_ROOT, 'nfe_v4.00.xsd'),
    sha256PorArquivo: Object.freeze({
      'nfe_v4.00.xsd': '87E1564624C60D995A6B7410ACE9D9D53A539EEACBB42DB6BCC8E1427EB77529',
      'leiauteNFe_v4.00.xsd': '160ABAA6C7C18E37B8F77A8B4BC1B24EC7EC0654AD27267AD5856D14BC6FB135',
      'DFeTiposBasicos_v1.00.xsd': 'C1C1F700DE03DA50C82F3FBF23DB7E98929B5D1EE1BDEDB4D546E33EFA498EE6',
      'tiposBasico_v4.00.xsd': 'BCC103536ABF84188D63C63EF5EE79771290067C5F7DB17312E73FC82E825B47',
      'xmldsig-core-schema_v1.01.xsd': '78F924E7C9CBEB1E4BE900B3B1E7FAF2D901972635842980FD43DABB533C512B'
    })
  }),
  'PL_010h_v1.03': Object.freeze({
    schemaPackageId: 'PL_010h_v1.03',
    schemaVersion: '4.00',
    publishedAt: '2026-11-13',
    origin: 'official',
    supportedDocumentKinds: Object.freeze(['legacy', 'rtc']),
    technicalNotes: Object.freeze([
      Object.freeze({ id: '2026.006', version: '1.00' }),
      Object.freeze({ id: '2026.008', version: '1.01' }),
      Object.freeze({ id: '2026.005', version: '1.00' })
    ]),
    vigenciaSchema: Object.freeze({
      homologacao: Object.freeze({ inicio: '2026-11-13' }),
      producao: Object.freeze({ inicio: '2026-11-16', fimExclusivo: '2026-12-14' })
    }),
    schemaPath: path.join(SCHEMA_ROOT, 'versions', 'PL_010h_v1.03', 'nfe_v4.00.xsd'),
    sha256PorArquivo: Object.freeze({
      ...COMMON_OFFICIAL_SHA256,
      'leiauteNFe_v4.00.xsd': 'F1BEDCDF38E8F6536BE2F1A3FB8FB5C27A23364F62A8F7DAB0FF884635A000E6',
      'DFeTiposBasicos_v1.00.xsd': '22CC19E1BB09808EC475D0AD830303699CBF167D630E57023F7D7F1E7C2CB1CC'
    })
  }),
  'PL_010i_v1.02': Object.freeze({
    schemaPackageId: 'PL_010i_v1.02',
    schemaVersion: '4.00',
    publishedAt: '2026-12-07',
    origin: 'official',
    supportedDocumentKinds: Object.freeze(['legacy', 'rtc']),
    technicalNotes: Object.freeze([
      Object.freeze({ id: '2025.002', version: '1.60' }),
      Object.freeze({ id: '2026.011', version: '1.00' })
    ]),
    vigenciaSchema: Object.freeze({
      homologacao: Object.freeze({ inicio: '2026-12-07' }),
      producao: Object.freeze({ inicio: '2026-12-14' })
    }),
    schemaPath: path.join(SCHEMA_ROOT, 'versions', 'PL_010i_v1.02', 'nfe_v4.00.xsd'),
    sha256PorArquivo: Object.freeze({
      ...COMMON_OFFICIAL_SHA256,
      'leiauteNFe_v4.00.xsd': '920EAF722FB4BF1DC807AE23629CC6DCA2829A5DB46661F635392A1E32CD44EA',
      'DFeTiposBasicos_v1.00.xsd': 'E7E675CF0BE2842487ED2B50DA946F1ACC1D9A527D981B6E47BC3F761AF3E851'
    })
  })
});

function criarErroSelecao(codigo, mensagem) {
  const erro = new Error(mensagem);
  erro.code = codigo;
  return erro;
}

function validarDataIso(dataEmissao) {
  if (typeof dataEmissao !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dataEmissao)) {
    throw criarErroSelecao(
      'NFE_SCHEMA_ISSUE_DATE_INVALID',
      'dataEmissao deve ser uma data ISO explícita no formato AAAA-MM-DD'
    );
  }
  const data = new Date(`${dataEmissao}T00:00:00.000Z`);
  if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== dataEmissao) {
    throw criarErroSelecao('NFE_SCHEMA_ISSUE_DATE_INVALID', `dataEmissao inválida: ${dataEmissao}`);
  }
  return dataEmissao;
}

function resolverSchemaNfe({ schemaPackageId, modelo, versaoLeiaute = '4.00' } = {}) {
  const perfil = SCHEMA_PROFILES[schemaPackageId];
  if (!perfil) {
    throw criarErroSelecao(
      'NFE_SCHEMA_PROFILE_UNKNOWN',
      `Pacote de schema NF-e desconhecido: ${schemaPackageId || '(ausente)'}`
    );
  }

  const modeloNormalizado = String(modelo || '');
  if (modeloNormalizado !== '55' && modeloNormalizado !== '65') {
    throw criarErroSelecao('NFE_SCHEMA_MODEL_INVALID', `Modelo NF-e/NFC-e inválido: ${modelo}`);
  }

  if (versaoLeiaute !== perfil.schemaVersion) {
    throw criarErroSelecao(
      'NFE_SCHEMA_LAYOUT_UNSUPPORTED',
      `Leiaute ${versaoLeiaute} não suportado pelo pacote ${perfil.schemaPackageId}`
    );
  }

  if (!fs.existsSync(perfil.schemaPath)) {
    throw criarErroSelecao(
      'NFE_SCHEMA_FILE_MISSING',
      `Schema de entrada ausente para o pacote ${perfil.schemaPackageId}`
    );
  }

  const schemaDirectory = path.dirname(perfil.schemaPath);
  for (const [fileName, expectedHash] of Object.entries(perfil.sha256PorArquivo)) {
    const filePath = path.join(schemaDirectory, fileName);
    if (!fs.existsSync(filePath)) {
      throw criarErroSelecao(
        'NFE_SCHEMA_DEPENDENCY_MISSING',
        `Dependência XSD ausente no pacote ${schemaPackageId}: ${fileName}`
      );
    }

    const actualHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();
    if (actualHash !== expectedHash) {
      throw criarErroSelecao(
        'NFE_SCHEMA_CHECKSUM_MISMATCH',
        `Checksum divergente no pacote ${schemaPackageId}: ${fileName}`
      );
    }
  }

  return Object.freeze({
    ...perfil,
    modelo: modeloNormalizado,
    versaoLeiaute: versaoLeiaute,
    schemaPath: path.resolve(perfil.schemaPath),
    entrypointSha256: perfil.sha256PorArquivo['nfe_v4.00.xsd'],
    leiauteSha256: perfil.sha256PorArquivo['leiauteNFe_v4.00.xsd']
  });
}

function avaliarVigenciaNormativaNfe(schema, {
  tipoDocumento,
  dataEmissao,
  ambienteValidacao
} = {}) {
  validarDataIso(dataEmissao);

  if (!schema.supportedDocumentKinds.includes(tipoDocumento)) {
    throw criarErroSelecao(
      'NFE_SCHEMA_DOCUMENT_KIND_UNSUPPORTED',
      `Pacote ${schema.schemaPackageId} não está registrado para documentos ${tipoDocumento || '(ausente)'}`
    );
  }

  if (tipoDocumento === 'legacy') {
    return 'COMPATIBILIDADE_ESTRUTURAL';
  }

  if (ambienteValidacao !== 'homologacao' && ambienteValidacao !== 'producao') {
    throw criarErroSelecao(
      'NFE_SCHEMA_VALIDATION_ENVIRONMENT_REQUIRED',
      'ambienteValidacao deve ser homologacao ou producao'
    );
  }

  const vigencia = schema.vigenciaSchema && schema.vigenciaSchema[ambienteValidacao];
  if (!vigencia) {
    throw criarErroSelecao(
      'NFE_SCHEMA_VIGENCY_UNAVAILABLE',
      `Vigência normativa não cadastrada para ${schema.schemaPackageId} em ${ambienteValidacao}`
    );
  }

  if (dataEmissao < vigencia.inicio) {
    throw criarErroSelecao(
      'NFE_SCHEMA_NOT_EFFECTIVE',
      `Pacote ${schema.schemaPackageId} não estava vigente em ${ambienteValidacao} na data ${dataEmissao}`
    );
  }
  if (vigencia.fimExclusivo && dataEmissao >= vigencia.fimExclusivo) {
    throw criarErroSelecao(
      'NFE_SCHEMA_SUPERSEDED',
      `Pacote ${schema.schemaPackageId} foi substituído para ${ambienteValidacao} a partir de ${vigencia.fimExclusivo}`
    );
  }

  return 'VIGENTE_NA_DATA';
}

function validarVigenciaNormativaNfe({
  schemaPackageId,
  modelo,
  versaoLeiaute = '4.00',
  ...contexto
} = {}) {
  const schema = resolverSchemaNfe({ schemaPackageId, modelo, versaoLeiaute });
  return avaliarVigenciaNormativaNfe(schema, contexto);
}

function criarContextoValidacaoNfe({
  schemaPackageId,
  modelo,
  versaoLeiaute = '4.00',
  tipoDocumento,
  dataEmissao,
  ambienteValidacao,
  versaoParser,
  versaoCatalogo
} = {}) {
  const schema = resolverSchemaNfe({ schemaPackageId, modelo, versaoLeiaute });
  const statusVigencia = avaliarVigenciaNormativaNfe(schema, {
    tipoDocumento,
    dataEmissao,
    ambienteValidacao
  });

  if (typeof versaoParser !== 'string' || !versaoParser.trim()) {
    throw criarErroSelecao('NFE_SCHEMA_PARSER_VERSION_REQUIRED', 'versaoParser explícita é obrigatória');
  }

  if (versaoCatalogo !== null && (typeof versaoCatalogo !== 'string' || !versaoCatalogo.trim())) {
    throw criarErroSelecao(
      'NFE_SCHEMA_CATALOG_VERSION_INVALID',
      'versaoCatalogo deve ser uma versão explícita ou null'
    );
  }

  return Object.freeze({
    schemaPackageId: schema.schemaPackageId,
    notasTecnicas: schema.technicalNotes,
    dataPublicacaoSchema: schema.publishedAt,
    sha256Leiaute: schema.leiauteSha256 || null,
    modelo: schema.modelo,
    versaoLeiaute: schema.versaoLeiaute,
    tipoDocumento,
    dataEmissao,
    ambienteValidacao,
    versaoParser: versaoParser.trim(),
    versaoCatalogo,
    schemaPath: schema.schemaPath,
    validacaoEstrutural: 'NAO_EXECUTADA',
    vigenciaNormativa: statusVigencia,
    validacaoNegocio: 'NAO_EXECUTADA',
    validacaoCatalogo: 'NAO_EXECUTADA'
  });
}

module.exports = {
  SCHEMA_PROFILES,
  resolverSchemaNfe,
  validarVigenciaNormativaNfe,
  criarContextoValidacaoNfe
};
