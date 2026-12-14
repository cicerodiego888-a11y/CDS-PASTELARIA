/**
 * Schema — usuario_empresas (Fase 2 / 03.3).
 * Vínculo de autorização. Sem produto_empresa. Sem estoque_empresa.
 *
 * @module services/empresas/usuarioEmpresasSchema
 */
'use strict';

const DDL = `
  CREATE TABLE IF NOT EXISTS usuario_empresas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(usuario_id, empresa_id),
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
    FOREIGN KEY (empresa_id) REFERENCES empresas(id)
  )
`;

const INDICE = `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_usuario_empresas_unico
    ON usuario_empresas(usuario_id, empresa_id)
`;

/**
 * PDV MULTIEMPRESA SPRINT 01 — permissões operacionais por empresa.
 * Mesma catálogo de permissões de usuario_permissoes, agora com escopo
 * (usuario_id, empresa_id, permissao). Aditiva: não altera a tabela global.
 */
const DDL_PERMISSOES_EMPRESA = `
  CREATE TABLE IF NOT EXISTS usuario_empresa_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL,
    permissao TEXT NOT NULL,
    permitido INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(usuario_id, empresa_id, permissao),
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
    FOREIGN KEY (empresa_id) REFERENCES empresas(id)
  )
`;

const INDICE_PERMISSOES_EMPRESA = `
  CREATE UNIQUE INDEX IF NOT EXISTS idx_usuario_empresa_permissoes_unico
    ON usuario_empresa_permissoes(usuario_id, empresa_id, permissao)
`;

function garantirSchemaUsuarioEmpresas(db, callback) {
  const done = typeof callback === 'function' ? callback : () => {};
  if (!db) return done(new Error('db obrigatório para schema usuario_empresas'));

  db.run(DDL, (err) => {
    if (err) {
      console.error('Erro ao criar tabela usuario_empresas:', err.message);
      return done(err);
    }
    db.run(INDICE, (idxErr) => {
      if (idxErr) {
        console.error('Erro ao criar índice usuario_empresas:', idxErr.message);
        return done(idxErr);
      }
      db.run(DDL_PERMISSOES_EMPRESA, (errP) => {
        if (errP) {
          console.error('Erro ao criar tabela usuario_empresa_permissoes:', errP.message);
          return done(errP);
        }
        db.run(INDICE_PERMISSOES_EMPRESA, (idxErrP) => {
          if (idxErrP) {
            console.error('Erro ao criar índice usuario_empresa_permissoes:', idxErrP.message);
            return done(idxErrP);
          }
          console.log('Tabela usuario_empresas criada/verificada');
          console.log('Tabela usuario_empresa_permissoes criada/verificada');
          done(null);
        });
      });
    });
  });
}

function garantirSchemaUsuarioEmpresasAsync(db) {
  return new Promise((resolve, reject) => {
    garantirSchemaUsuarioEmpresas(db, (err) => (err ? reject(err) : resolve()));
  });
}

module.exports = {
  garantirSchemaUsuarioEmpresas,
  garantirSchemaUsuarioEmpresasAsync
};
