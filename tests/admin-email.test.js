const assert = require('node:assert/strict');
const test = require('node:test');
const { buildSummary } = require('../scripts/enviar-resumo-admin');

test('the admin summary lists due and overdue activities under every technician', () => {
  const users = [
    { username: 'admin', name: 'Administrador', role: 'admin' },
    { username: 'tech1', name: 'Técnico 1', role: 'tecnico' },
    { username: 'tech2', name: 'Técnico 2', role: 'tecnico' }
  ];
  const results = buildSummary(users, [
    { title: 'Hoje', nextDueDate: '2026-12-18', assignedTo: ['tech1', 'tech2'] },
    { title: 'Atraso', nextDueDate: '2026-12-17', assignedTo: ['tech1'] },
    { title: 'Futura', nextDueDate: '2026-12-19', assignedTo: ['tech1'] },
    { title: 'Sem atribuição', nextDueDate: '2026-12-18', assignedTo: [] }
  ], '2026-12-18');
  assert.match(results.text, /2 vencem hoje, 1 atrasadas/);
  assert.match(results.text, /Técnico 1[\s\S]*Hoje[\s\S]*Atraso/);
  assert.match(results.text, /Técnico 2\nVencem hoje: \n• Hoje/);
  assert.match(results.text, /Sem técnico responsável[\s\S]*Sem atribuição/);
  assert.doesNotMatch(results.text, /Futura|Administrador/);
  assert.equal(buildSummary(users, [], '2026-12-18'), null);
});
