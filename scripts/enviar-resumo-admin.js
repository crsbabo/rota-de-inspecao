const { getDateInTimeZone, getPendingActivities } = require('./notification-utils');

function buildSummary(users, activities, today) {
  const pending = getPendingActivities(activities, today);
  if (!pending.length) return null;
  const technicians = users.filter(user => user.role === 'tecnico')
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const assigned = new Set(technicians.map(user => user.username));
  const groups = technicians.map(user => ({
    label: user.name,
    items: pending.filter(activity => activity.assignedTo?.includes(user.username))
  }));
  const unassigned = pending.filter(activity => !activity.assignedTo?.some(username => assigned.has(username)));
  if (unassigned.length) groups.push({ label: 'Sem técnico responsável', items: unassigned });
  const date = key => key.split('-').reverse().join('/');
  const item = activity => '• ' + (activity.title || 'Inspeção') + ' (' + date(activity.nextDueDate) + ')';
  const lines = [
    'Resumo de inspeções de ' + date(today),
    pending.filter(activity => activity.nextDueDate === today).length + ' vencem hoje, '
      + pending.filter(activity => activity.nextDueDate < today).length + ' atrasadas.'
  ];

  for (const { label, items } of groups) {
    const todayItems = items.filter(activity => activity.nextDueDate === today);
    const overdue = items.filter(activity => activity.nextDueDate < today)
      .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
    lines.push('', label,
      'Vencem hoje: ' + (todayItems.length ? '' : 'nenhuma'), ...todayItems.map(item),
      'Atrasadas: ' + (overdue.length ? '' : 'nenhuma'), ...overdue.map(item));
  }
  lines.push('', 'Abra o aplicativo: https://crsbabo.github.io/rota-de-inspecao/');
  return { subject: 'Rota de Inspeção | Resumo de ' + date(today), text: lines.join('\n') };
}

async function main() {
  const admin = require('firebase-admin');
  const credentials = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(credentials) });
  const db = admin.firestore();
  const { RESEND_API_KEY, ADMIN_EMAIL_FROM, ADMIN_EMAIL_TO } = process.env;
  if (!RESEND_API_KEY || !ADMIN_EMAIL_FROM || !ADMIN_EMAIL_TO) {
    console.log('Resumo por e-mail aguarda remetente autorizado.');
    return;
  }

  const settings = db.collection('notificationSettings');
  const preference = settings.doc('adminDailyEmail');
  if ((await preference.get()).data()?.enabled !== true) return;
  const destination = await admin.auth().getUser('rota:admin');
  if (destination.disabled || !destination.email ||
      destination.email.toLowerCase() !== ADMIN_EMAIL_TO.trim().toLowerCase()) {
    throw new Error('Destinatário não corresponde à conta administrativa.');
  }
  const { dateKey } = getDateInTimeZone();
  const delivery = db.collection('adminEmailDeliveries').doc(dateKey);
  const [usersSnapshot, activitiesSnapshot] = await Promise.all([
    db.collection('users').get(),
    db.collection('activities').get()
  ]);
  const users = usersSnapshot.docs.map(doc => ({
    username: doc.id, role: doc.data().role, name: doc.data().name || doc.id
  }));
  const activities = activitiesSnapshot.docs.map(doc => doc.data());
  const summary = buildSummary(users, activities, dateKey);
  const payload = await db.runTransaction(async tx => {
    const [setting, existing] = await tx.getAll(preference, delivery);
    if (setting.data()?.enabled !== true || existing.data()?.sentAt) return null;
    if (existing.exists) return existing.data().payload;
    if (!summary) return null;
    const content = { ...summary, from: ADMIN_EMAIL_FROM, to: [destination.email] };
    tx.create(delivery, { payload: content });
    return content;
  });
  if (!payload) return;
  if (payload.to[0].toLowerCase() !== destination.email.toLowerCase()) {
    throw new Error('O destinatário do resumo mudou durante o dia.');
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + RESEND_API_KEY,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'rota-inspecao-admin/' + dateKey
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('O serviço de e-mail retornou HTTP ' + response.status);
  const result = await response.json();
  await delivery.set({
    sentAt: admin.firestore.FieldValue.serverTimestamp(), providerId: result.id,
    payload: admin.firestore.FieldValue.delete()
  }, { merge: true });
  console.log('Resumo do administrador aceito pelo serviço de e-mail.');
}

module.exports = { buildSummary };
if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
