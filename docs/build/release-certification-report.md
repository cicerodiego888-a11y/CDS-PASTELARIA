# Release Certification Report — RC4.32.0

## Ambiente

- Versão: 1.0.3
- Commit: f15380d
- Build: 2026-12-12T23:20:50.384Z
- Hash app.asar: `dc13cd0a0fc8a261d0a8212ef25eb19eda3b5018cd2bfd19f7d03e6f10ab9241`
- Origem: instalador-desatualizado
- Data: 2026-12-14T03:20:26.242Z

## Resultados

✔ Inicialização do ERP
  - DB ok | pacote: instalador-desatualizado | asar: dc13cd0a0fc8…
✔ Login
  - user=rc4320_1797218425081 perfil=SUPER_ADMIN
✔ Cadastro de Produtos
  - CRUD ok | embalagem CX×12 | codigo=RC4320-1797218418799-P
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
  - 7.4s | mem 31.5MB | sql=16

## Estatísticas

- Tempo total: 7.4s
- Memória máxima: 31.5 MB
- CPU user: 5375 ms
- Testes/etapas: 12
- Exceções: 0
- Consultas SQL: 16
- Cobertura funcional: 100%

## Status da Release

**APROVADA**
