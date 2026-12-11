# NF-e 4.00 versioned schemas

The official schema sets below are additive. The existing files in
`backend/schemas/nfe_v4.00` remain unchanged and are registered as the
unversioned CDS legacy profile.

## Official sources

Both packages were downloaded from the Portal Nacional da NF-e's official
**Esquemas XML** index. The folders contain the five XSD files in each
package's `NFe/` directory; event schemas are outside this invoice-document
validation set.

| Package | Published | Package NT references | `leiauteNFe_v4.00.xsd` SHA-256 |
|---|---|---|---|
| `PL_010h_v1.03` | 2026-11-13 | NT 2026.006 v1.00, NT 2026.008 v1.01, NT 2026.005 v1.00 | `F1BEDCDF38E8F6536BE2F1A3FB8FB5C27A23364F62A8F7DAB0FF884635A000E6` |
| `PL_010i_v1.02` | 2026-12-07 | NT 2025.002 v1.60, NT 2026.011 v1.00 | `920EAF722FB4BF1DC807AE23629CC6DCA2829A5DB46661F635392A1E32CD44EA` |

Package-level RTC schema windows are recorded separately from schema selection:

| Package | Homologation available from | Production valid from | Production valid until (exclusive) |
|---|---|---|---|
| `PL_010h_v1.03` | 2026-11-13 | 2026-11-16 | 2026-12-14 |
| `PL_010i_v1.02` | 2026-12-07 | 2026-12-14 | — |

The production cutover is based on the implementation dates in the referenced
Technical Notes. The caller must provide both the document issue date and the
validation environment; no dates are inferred from the machine clock.

SHA-256 inventory, ordered as 010i / 010h:

| XSD | PL 010i v1.02 | PL 010h v1.03 |
|---|---|---|
| `nfe_v4.00.xsd` | `ADCE3646C13CEB54922EC3142FC1DC45BD4FB839AC35AD583E86C733C07D27DF` | `ADCE3646C13CEB54922EC3142FC1DC45BD4FB839AC35AD583E86C733C07D27DF` |
| `leiauteNFe_v4.00.xsd` | `920EAF722FB4BF1DC807AE23629CC6DCA2829A5DB46661F635392A1E32CD44EA` | `F1BEDCDF38E8F6536BE2F1A3FB8FB5C27A23364F62A8F7DAB0FF884635A000E6` |
| `DFeTiposBasicos_v1.00.xsd` | `E7E675CF0BE2842487ED2B50DA946F1ACC1D9A527D981B6E47BC3F761AF3E851` | `22CC19E1BB09808EC475D0AD830303699CBF167D630E57023F7D7F1E7C2CB1CC` |
| `tiposBasico_v4.00.xsd` | `772619C85723E598840667CA66E7298A250442DF47EEB94B397D2A333CE62047` | `772619C85723E598840667CA66E7298A250442DF47EEB94B397D2A333CE62047` |
| `xmldsig-core-schema_v1.01.xsd` | `F56744A5F51C03F027DE13F39F869307091781A9EF1D91B1EBE14719CE28E1AC` | `F56744A5F51C03F027DE13F39F869307091781A9EF1D91B1EBE14719CE28E1AC` |

Official archive links:

- [PL 010i v1.02](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=DPdtd5rxWgs=)
- [PL 010h v1.03](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=YhWikFoTxUo=)
- [Official schema index](https://www.nfe.fazenda.gov.br/portal/listaConteudo.aspx?tipoConteudo=BMPFMBoln3w=)

## XSD dependency graph

For both packages:

```text
nfe_v4.00.xsd
└── leiauteNFe_v4.00.xsd
    ├── xmldsig-core-schema_v1.01.xsd (import)
    ├── tiposBasico_v4.00.xsd (include)
    └── DFeTiposBasicos_v1.00.xsd (include)
```

All five files are kept together so relative XSD references resolve locally.
The 010i `leiauteNFe_v4.00.xsd` hash above is the acceptance checksum. The
package-specific `leiauteNFe_v4.00.xsd` and `DFeTiposBasicos_v1.00.xsd` differ
between 010h and 010i; the other three dependency files have matching hashes.
The current CDS root set was left untouched; its `leiauteNFe_v4.00.xsd` is
345,934 bytes and has SHA-256
`160ABAA6C7C18E37B8F77A8B4BC1B24EC7EC0654AD27267AD5856D14BC6FB135`.
The registry checks the pinned SHA-256 of every XSD in the selected set before
returning its entrypoint, and reports missing or modified dependencies rather
than silently falling back to another package.

## Compatibility and selection

The 010h and 010i invoice schemas both declare NF-e model 55 and NFC-e model
65 in the shared v4.00 layout. Model-specific constraints such as the
restriction of `ICMSPrevistoPagtoAntecip` to model 55 remain business-rule
checks; XSD acceptance alone does not establish fiscal validity.

`backend/services/fiscal/nfeSchemaRegistry.js` resolves a schema only when a
caller supplies a package ID, model, and layout version. It does not choose a
profile from the machine clock. `criarContextoValidacaoNfe` additionally
records document type, emission date, validation environment, parser version,
and catalog version. For RTC documents, it checks that the explicitly selected
package falls within its registered package-level normative window. Legacy
documents are marked structural-compatibility-only. This package-level gate
does not validate the effective date of each individual tax field or business
rule; business-rule and catalog validation remain explicitly unevaluated until
their respective RTC components are implemented. The emission date is not used
to silently select a schema.

The schema argument to `validarSchemaXsd` is optional. Omitting it preserves
the current local legacy schema; selecting `PL_010h_v1.03` or `PL_010i_v1.02`
is opt-in and does not activate or change any emitter.
