/**
 * Validação de recurso de implantação — Hotfix RC1
 * Resposta padronizada: MODULO_NAO_LICENCIADO
 */

'use strict';

const configService = require('../services/configuracaoService');
const { responderModuloNaoLicenciado } = require('./errosLicenciamento');

function exigirRecurso(nomeRecurso) {
  return (req, res, next) => {
    if (configService.recursoHabilitado(nomeRecurso)) {
      return next();
    }
    return responderModuloNaoLicenciado(res, nomeRecurso);
  };
}

function exigirQualquerRecurso(nomesRecursos) {
  const nomes = Array.isArray(nomesRecursos) ? nomesRecursos : [];
  return (req, res, next) => {
    const habilitado = nomes.some((nome) => configService.recursoHabilitado(nome));
    if (habilitado) return next();
    const nomePrincipal = nomes[0] || 'modulo';
    return responderModuloNaoLicenciado(res, nomePrincipal);
  };
}

module.exports = {
  exigirRecurso,
  exigirQualquerRecurso
};
