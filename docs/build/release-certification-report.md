# Release Certification Report — RC4.32.0

## Ambiente

- Versão: 1.0.3
- Commit: a7b21c9
- Build: 2026-11-22T14:20:56.148Z
- Hash app.asar: `60d61cdb9865aff692c3d299cdecc869eb84c3361d933cbc67dda2a363ccd664`
- Origem: instalador-desatualizado
- Data: 2026-11-23T11:28:38.282Z

## Resultados

✔ Inicialização do ERP
  - DB ok | pacote: instalador-desatualizado | asar: 60d61cdb9865…
✔ Login
  - user=rc4320_1795433316866 perfil=SUPER_ADMIN
✔ Cadastro de Produtos
  - CRUD ok | embalagem CX×12 | codigo=RC4320-1795433309518-P
✔ Compras
  - NF-e …00000064 | status=EM_REVISAO | empresa=1
✔ Financeiro
  - parser financeiro OK | parcela R$500 | registros financeiro=0
✔ Estoque
  - fiscal=6+3 | total=15 UN
✔ MIIP
  - MUC 10×12 → 120 UN (MULTIPLICADOR)
✔ Central Inteligente
  - documento 000064 processado
✔ NFC-e
  - homologação dest.xNome + módulo emissor presente
✔ NF-e
  - autorização cStat=100 | protocolo=123
✔ Relatórios
  - compras=0 fin=0 prod=0
✔ Performance
  - 8.8s | mem 33.6MB | sql=16

## Estatísticas

- Tempo total: 8.8s
- Memória máxima: 33.6 MB
- CPU user: 3031 ms
- Testes/etapas: 12
- Exceções: 0
- Consultas SQL: 16
- Cobertura funcional: 100%

## Status da Release

**APROVADA**
