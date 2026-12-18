// Execute com credenciais administrativas do projeto de homologação primeiro.
const { randomBytes } = require('node:crypto');
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');

async function main() {
  const [projectId, username, email, role, name, technicianUsername] = process.argv.slice(2);
  if (!projectId || !/^[a-z0-9_-]+$/.test(username || '') ||
      !email || !['admin', 'tecnico'].includes(role) || !name) {
    throw new Error('Informe projeto, usuário existente ou novo, e-mail, perfil e nome.');
  }

  const app = initializeApp({ projectId, credential: applicationDefault() });
  const auth = getAuth(app);
  const db = getFirestore(app);
  const profile = db.collection('users').doc(username);
  const uid = `rota:${username}`;
  const link = db.collection('accessProfiles').doc(uid);
  if (technicianUsername) {
    if (role !== 'admin' || !/^[a-z0-9_-]+$/.test(technicianUsername) || technicianUsername === username) {
      throw new Error('O segundo perfil deve ser um técnico distinto.');
    }
    const technician = await db.collection('users').doc(technicianUsername).get();
    if (!technician.exists || technician.data().role !== 'tecnico') {
      throw new Error('Perfil técnico adicional não encontrado.');
    }
  }
  const priorLink = await link.get();
  const priorProfile = await profile.get();
  if ((priorLink.exists && priorLink.data().username !== username) ||
      (priorProfile.exists && priorProfile.data().role !== role) ||
      (priorLink.exists && !priorProfile.exists)) {
    throw new Error('Cadastro existente conflita com o perfil solicitado. Revise o vínculo.');
  }

  let user;
  try {
    user = await auth.getUser(uid);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    user = await auth.createUser({
      uid, email, displayName: name,
      password: randomBytes(32).toString('base64url')
    });
  }
  if (user.disabled || user.email?.toLowerCase() !== email.toLowerCase()) {
    throw new Error('A conta existente está desativada ou usa outro e-mail.');
  }

  await db.runTransaction(async transaction => {
    const [profileSnapshot, linkSnapshot] = await transaction.getAll(profile, link);
    if ((linkSnapshot.exists && linkSnapshot.data().username !== username) ||
        (profileSnapshot.exists && profileSnapshot.data().role !== role) ||
        (linkSnapshot.exists && !profileSnapshot.exists)) {
      throw new Error('O perfil foi alterado durante o cadastro.');
    }
    transaction.set(profile, {
      username, role, name
    }, { merge: true });
    transaction.set(link, technicianUsername ? { username, technicianUsername } : { username }, { merge: true });
  });
  console.log('Conta vinculada. O titular pode solicitar o link pela tela de login.');
}

main().catch(error => {
  console.error('Falha no cadastro:', error.code || error.message);
  process.exitCode = 1;
});
