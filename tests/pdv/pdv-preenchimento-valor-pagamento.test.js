'use strict';

const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..', '..');
const PDV = fs.readFileSync(path.join(ROOT, 'frontend/pdv/js/pdv.js'), 'utf8');
const FORMAS = require(path.join(ROOT, 'frontend/shared/js/cds-formas-pagamento.js'));

test('saldo restante usa centavos e nunca retorna valor negativo', () => {
  assert.equal(FORMAS.calcularSaldoRestante(21.99, []), 21.99);
  assert.equal(FORMAS.calcularSaldoRestante(21.99, [{ valor: 10 }]), 11.99);
  assert.equal(FORMAS.calcularSaldoRestante(50, [{ valor: 20 }]), 30);
  assert.equal(FORMAS.calcularSaldoRestante(10, [{ valor: 12 }]), 0);
});

test('modal direto preenche todas as formas com o saldo restante', () => {
  assert.match(PDV, /campoValorDireto\.val\(ValorMonetarioPdv\.formatar\(visao\.restante\)\)/);
  assert.match(PDV, /opcoes\.limparValor \|\| !valorDigitadoAtual/);
  assert.match(PDV, /rotuloFormaDireta/);
  assert.match(PDV, /cartao_debito/);
  assert.match(PDV, /cartao_credito/);
  assert.match(PDV, /data-forma="pix"/);
  assert.match(PDV, /data-forma="dinheiro"/);
});

test('pagamento misto preenche o campo ao escolher cada modalidade', () => {
  assert.match(PDV, /valorParcelaSequencial'\)\.val\(saldoRestante > 0 \? saldoRestante\.toFixed\(2\) : ''\)/);
  assert.match(PDV, /btn-escolher-forma-mista/);
  assert.match(PDV, /escolha\.restante/);
});

test('modal legado preenche dinheiro, PIX e cartões e valida negativo', () => {
  assert.match(PDV, /valor-recebido'\)\.val\(saldoRestante\.toFixed\(2\)\)/);
  assert.match(PDV, /Informe um valor maior que zero/);
  assert.match(PDV, /saldo restante da venda/);
  assert.match(PDV, /valorRecebido.*saldoRestante/);
});
