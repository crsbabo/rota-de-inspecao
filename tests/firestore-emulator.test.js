const assert = require('node:assert/strict');
const test = require('node:test');

const project = 'demo-rota-inspecao';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const dbHost = process.env.FIRESTORE_EMULATOR_HOST;
const dbRoot = `projects/${project}/databases/(default)/documents`;
const string = stringValue => ({ stringValue });
const list = values => ({ arrayValue: { values: values.map(string) } });
const fields = values => Object.fromEntries(Object.entries(values).map(([key, value]) =>
  [key, Array.isArray(value) ? list(value) : string(value)]));

function request(path, token, method = 'GET', body) {
  return fetch(`http://${dbHost}/v1/${dbRoot}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  });
}

async function seed(path, values) {
  const response = await request(path, 'owner', 'PATCH', { fields: fields(values) });
  assert.equal(response.status, 200, await response.text());
}

async function createIdentity(username, role, extraProfile = {}) {
  const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${username}@example.test`, password: 'test-only-password', returnSecureToken: true })
  });
  const account = await response.json();
  assert.equal(response.status, 200, JSON.stringify(account.error || {}));
  await seed(`/users/${username}`, { name: username, role });
  await seed(`/accessProfiles/${account.localId}`, { username, ...extraProfile });
  return account.idToken;
}

test('Firebase accepts a new password after first-access recovery', { skip: !authHost }, async () => {
  const email = 'primeiro-acesso@example.test';
  const authRequest = (operation, body) => fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:${operation}?key=demo-key`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );
  assert.equal((await authRequest('signUp', { email, password: 'old-test-password' })).status, 200);
  assert.equal((await authRequest('sendOobCode', { requestType: 'PASSWORD_RESET', email })).status, 200);
  const response = await fetch(`http://${authHost}/emulator/v1/projects/${project}/oobCodes`);
  assert.equal(response.status, 200);
  const { oobCodes } = await response.json();
  const code = oobCodes.find(entry => entry.email === email);
  assert.ok(code);
  assert.equal((await authRequest('resetPassword', {
    oobCode: code.oobCode, newPassword: 'new-test-password'
  })).status, 200);
  assert.equal((await authRequest('signInWithPassword', { email, password: 'old-test-password' })).status, 400);
  assert.equal((await authRequest('signInWithPassword', { email, password: 'new-test-password' })).status, 200);
});

test('Firestore evaluates access by account and records only a paired inspection', {
  skip: !authHost || !dbHost
}, async () => {
  const admin = await createIdentity('admin', 'admin');
  const tech = await createIdentity('tech', 'tecnico');
  const dual = await createIdentity('responsavel', 'admin', { technicianUsername: 'tech' });
  await seed('/activities/assigned', { title: 'Teste', assignedTo: ['tech'], nextDueDate: '2026-10-10' });
  await seed('/activities/private', { title: 'Outra', assignedTo: ['other'] });

  assert.equal((await request('/activities/assigned')).status, 403);
  assert.equal((await request('/activities/private', admin)).status, 200);
  assert.equal((await request('/activities/private', dual)).status, 200);
  assert.equal((await request('/activities/assigned', tech)).status, 200);
  assert.equal((await request('/activities/private', tech)).status, 403);
  assert.equal((await request('/users', tech)).status, 403);
  const preferencePath = '/notificationSettings/adminDailyEmail';
  const enabled = { fields: { enabled: { booleanValue: true } } };
  assert.equal((await request(preferencePath, tech)).status, 403);
  assert.equal((await request(preferencePath, tech, 'PATCH', enabled)).status, 403);
  assert.equal((await request(preferencePath, admin, 'PATCH', enabled)).status, 403);
  assert.equal((await request('/notificationSettings/adminEmailTransport', 'owner', 'PATCH', {
    fields: { ready: { booleanValue: true } }
  })).status, 200);
  assert.equal((await request(preferencePath, admin, 'PATCH', enabled)).status, 200);
  assert.equal((await request('/history', tech)).status, 403);
  assert.equal((await request('/activities/private', tech, 'DELETE')).status, 403);
  const unfiltered = await request(':runQuery', tech, 'POST', {
    structuredQuery: { from: [{ collectionId: 'activities' }] }
  });
  assert.equal(unfiltered.status, 403, await unfiltered.text());
  const query = await request(':runQuery', tech, 'POST', {
    structuredQuery: {
      from: [{ collectionId: 'activities' }],
      where: { fieldFilter: { field: { fieldPath: 'assignedTo' }, op: 'ARRAY_CONTAINS', value: string('tech') } }
    }
  });
  assert.equal(query.status, 200, await query.clone().text());
  assert.equal((await query.json()).filter(result => result.document).length, 1);

  const execution = {
    update: { name: `${dbRoot}/activities/assigned`, fields: fields({
      lastExecutionId: 'execution', lastExecuted: '2026-10-10', nextDueDate: '2026-10-17'
    }) },
    updateMask: { fieldPaths: ['lastExecutionId', 'lastExecuted', 'nextDueDate'] }
  };
  const record = {
    update: { name: `${dbRoot}/history/execution`, fields: fields({
      activityId: 'assigned', activityTitle: 'Teste', techUsername: 'tech',
      techName: 'tech', timestamp: '2026-10-10T12:00:00Z', comment: ''
    }) }
  };
  assert.equal((await request(':commit', tech, 'POST', { writes: [execution] })).status, 403);
  assert.equal((await request(':commit', tech, 'POST', { writes: [record] })).status, 403);
  const result = await request(':commit', tech, 'POST', { writes: [execution, record] });
  assert.equal(result.status, 200, await result.text());
  assert.equal((await request('/history/execution', admin)).status, 200);
  assert.equal((await request('/notificationDevices/pilot', dual, 'PATCH', {
    fields: fields({ token: 'pilot-token', username: 'tech', updatedAt: '2026-10-10T12:00:00Z' })
  })).status, 200);
});
