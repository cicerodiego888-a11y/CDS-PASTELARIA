$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

$nodeSource = @'
const { buildNfceXml } = require('./backend/services/fiscal/xmlBuilder');
const { buildNfeXml } = require('./backend/services/fiscal/xmlBuilderNfeVenda');
console.log = () => {};

const config = {
  codigoUf: '23', cnpj: '65957340000150', ie: '073252638', crt: 1, ambiente: 2,
  serie: 1, nomeEmpresa: 'EMPRESA TESTE', logradouro: 'RUA A', numero: '1',
  bairro: 'CENTRO', codigo_municipio: '2307304', municipio: 'JUAZEIRO DO NORTE',
  municipio_nome: 'JUAZEIRO DO NORTE', uf: 'CE', uf_sigla: 'CE',
  cep: '63000000', csosn_padrao: '102'
};
const item = {
  produto_id: 1, produto_nome: 'PRODUTO TESTE', quantidade: 1,
  quantidade_fiscal: 1, quantidade_nao_fiscal: 0, preco_unitario: 78,
  subtotal: 78, valor_fiscal: 78, valor_nao_fiscal: 0,
  produto_ncm: '10063021', cfop: '5102', unidade: 'UN', origem: 0, csosn: '102'
};
const venda = {
  total: 78, desconto: 0, valor_fiscal: 78, cliente_nome: 'CLIENTE TESTE',
  cliente_cpf: '12345678909', forma_pagamento: 'dinheiro',
  pagamentos: [{ forma_pagamento: 'dinheiro', valor: 78, tipo_recebimento: 'fiscal' }]
};

const nfe = buildNfeXml({
  config, venda, itens: [item], numero: 2,
  dadosNfe: { natureza_operacao: 'VENDA', cfop: '5102', frete: 0 }
});
const nfce = buildNfceXml({ config, venda, itens: [item], numero: 3 });
process.stdout.write(JSON.stringify({
  '55': nfe.xmlSemAssinatura,
  '65': nfce.xmlSemAssinatura
}));
'@

$builderOutput = $nodeSource | node -
if ($LASTEXITCODE -ne 0 -or -not $builderOutput) {
  throw 'Não foi possível gerar os XMLs sintéticos dos builders.'
}
$documents = ConvertFrom-Json -InputObject ($builderOutput -join "`n")

# Structural placeholder only; these tests check XSD shape, never cryptographic validity.
$signatureTemplate = '<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/><SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/><Reference URI="{0}"><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/></Transforms><DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/><DigestValue>AA==</DigestValue></Reference></SignedInfo><SignatureValue>AA==</SignatureValue><KeyInfo><X509Data><X509Certificate>AA==</X509Certificate></X509Data></KeyInfo></Signature>'

function Add-StructuralSignature([string] $xml) {
  $id = [regex]::Match($xml, '<infNFe[^>]*\bId="([^"]+)"').Groups[1].Value
  if (-not $id) { throw 'Fixture sem atributo Id em infNFe.' }
  $signature = [string]::Format($signatureTemplate, "#$id")
  return $xml.Replace('</NFe>', "$signature</NFe>")
}

function Add-RtcFixtureGroups([string] $xml) {
  $xml = [regex]::Replace(
    $xml,
    '(<prod>.*?</vProd>)',
    '$1<vUnComLiq>78.00</vUnComLiq><vProdLiq>78.00</vProdLiq>',
    1
  )
  $xml = $xml.Replace('</indTot>', '</indTot><cAtivSN>01</cAtivSN>')
  $xml = $xml.Replace('</CRT>', '</CRT><tpRegimeIBSCBS>1</tpRegimeIBSCBS>')
  $xml = $xml.Replace(
    '</imposto>',
    '<IS><CSTIS>000</CSTIS><cClassTribIS>000000</cClassTribIS></IS><IBSCBS><CST>000</CST><cClassTrib>000000</cClassTrib></IBSCBS></imposto>'
  )
  $xml = $xml.Replace('<total>', '<total><vProdLiqTot>78.00</vProdLiqTot>')
  $xml = $xml.Replace(
    '</ICMSTot>',
    '</ICMSTot><ISTot><vIS>0.00</vIS></ISTot><IBSCBSTot><vBCIBSCBS>0.00</vBCIBSCBS></IBSCBSTot><vNFTot>78.00</vNFTot>'
  )
  return $xml
}

function Get-XsdErrors([string] $xml, [string] $schemaPath) {
  $schemaSet = New-Object System.Xml.Schema.XmlSchemaSet
  $null = $schemaSet.Add('http://www.portalfiscal.inf.br/nfe', $schemaPath)
  $schemaSet.Compile()

  $errors = New-Object 'System.Collections.Generic.List[string]'
  $settings = New-Object System.Xml.XmlReaderSettings
  $settings.ValidationType = [System.Xml.ValidationType]::Schema
  $settings.Schemas = $schemaSet
  $settings.add_ValidationEventHandler({
    param($sender, $eventArgs)
    $errors.Add($eventArgs.Message) | Out-Null
  })

  $reader = [System.Xml.XmlReader]::Create([System.IO.StringReader]::new($xml), $settings)
  try {
    while ($reader.Read()) {}
  } finally {
    $reader.Dispose()
  }
  return $errors
}

$passed = 0
$failed = 0
function Assert-XsdValid([string] $name, [string] $xml, [string] $schemaPath) {
  $script:passed++
  $errors = Get-XsdErrors $xml $schemaPath
  if ($errors.Count -gt 0) {
    $script:passed--
    $script:failed++
    throw "${name}: $($errors[0])"
  }
  Write-Output "PASS $name"
}

function Assert-XsdInvalid([string] $name, [string] $xml, [string] $schemaPath) {
  $errors = Get-XsdErrors $xml $schemaPath
  if ($errors.Count -eq 0) {
    $script:failed++
    throw "${name}: XML invalido foi aceito."
  }
  $script:passed++
  Write-Output "PASS $name"
}

$legacySchema = Join-Path (Get-Location) 'backend\schemas\nfe_v4.00\nfe_v4.00.xsd'
$schema010h = Join-Path (Get-Location) 'backend\schemas\nfe_v4.00\versions\PL_010h_v1.03\nfe_v4.00.xsd'
$schema010i = Join-Path (Get-Location) 'backend\schemas\nfe_v4.00\versions\PL_010i_v1.02\nfe_v4.00.xsd'

$legacy55 = Add-StructuralSignature ([string]$documents.'55')
$legacy65 = Add-StructuralSignature ([string]$documents.'65')
Assert-XsdValid 'NF-e 55 legado / schema local' $legacy55 $legacySchema
Assert-XsdValid 'NFC-e 65 legado / schema local' $legacy65 $legacySchema
Assert-XsdValid 'NF-e 55 legado / pacote 010i' $legacy55 $schema010i
Assert-XsdValid 'NFC-e 65 legado / pacote 010i' $legacy65 $schema010i

$rtc55 = Add-StructuralSignature (Add-RtcFixtureGroups ([string]$documents.'55'))
$rtc65 = Add-StructuralSignature (Add-RtcFixtureGroups ([string]$documents.'65'))
Assert-XsdValid 'NF-e 55 RTC / pacote 010i' $rtc55 $schema010i
Assert-XsdValid 'NFC-e 65 RTC / pacote 010i' $rtc65 $schema010i
Assert-XsdValid 'NF-e 55 RTC / compatibilidade 010h' $rtc55 $schema010h
Assert-XsdValid 'NFC-e 65 RTC / compatibilidade 010h' $rtc65 $schema010h

$invalid55 = $rtc55.Replace('<CST>000</CST>', '<CST>00</CST>')
$invalid65 = $rtc65.Replace('<CST>000</CST>', '<CST>00</CST>')
Assert-XsdInvalid 'CST invalido rejeitado / modelo 55' $invalid55 $schema010i
Assert-XsdInvalid 'CST invalido rejeitado / modelo 65' $invalid65 $schema010i

Write-Output "Resultado: $passed aprovados, $failed reprovados."
