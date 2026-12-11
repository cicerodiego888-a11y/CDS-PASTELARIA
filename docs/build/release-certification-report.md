# Release Certification Report — RC4.32.0

## Ambiente

- Versão: 1.0.3
- Commit: 488c804
- Build: 2026-11-23T11:28:39.008Z
- Hash app.asar: `9d12276c84a7883990f4e466a72ce8445efe6e082fdc96bf6b161bad0d93310c`
- Origem: fonte
- Data: 2026-12-08T11:51:43.006Z

## Resultados

✔ Inicialização do ERP
  - DB ok | pacote: fonte | asar: N/A…
✔ Login
  - user=rc4320_1796730701656 perfil=SUPER_ADMIN
✔ Cadastro de Produtos
  - CRUD ok | embalagem CX×12 | codigo=RC4320-1796730697334-P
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
  - 5.7s | mem 29.1MB | sql=16

## Estatísticas

- Tempo total: 5.7s
- Memória máxima: 29.1 MB
- CPU user: 2797 ms
- Testes/etapas: 12
- Exceções: 0
- Consultas SQL: 16
- Cobertura funcional: 100%

## Status da Release

**APROVADA**
