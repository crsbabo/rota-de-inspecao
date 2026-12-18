/* Application Logic for Rota de Inspeção PWA */

// Global State
let currentUser = null;
let activitiesList = [];
let usersList = [];
let historyList = [];
let html5QrScanner = null;
let currentExecutingActivity = null;
let qrScanProcessing = false;

// Firebase configuration state
let db = null;
let useFirebase = false;
let appServiceWorkerRegistrationPromise = null;
let sessionRevision = 0;
let alternateProfile = null;
const localPilot = window.location.hostname === 'localhost'
  && new URLSearchParams(window.location.search).has('emulador');

// =====================================================
// FIREBASE CONFIG — conectado automaticamente em
// qualquer dispositivo sem necessidade de configuração
// =====================================================
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAGv6HsPs35R4mUXPqhpLkizy1dNRpkkuU",
  authDomain: "rotas-de-inspecao.firebaseapp.com",
  projectId: "rotas-de-inspecao",
  storageBucket: "rotas-de-inspecao.firebasestorage.app",
  messagingSenderId: "917565341973",
  appId: "1:917565341973:web:326999b01b419b031c291c"
};


// VAPID Key para Firebase Cloud Messaging (Push Notifications)
const FCM_VAPID_KEY = 'BM790p-_0RTCfUGid5jR817oiY53axShuSrB6wAqR6L_Dfjosgqb5_KQiO-Uy5hKBnzXcPl3rk9DeqLmRCSMazU';

// FCM Messaging instance
let messaging = null;


// Helper: Calculate future date
function getFutureDate(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  d.setHours(0,0,0,0);
  return formatDateKey(d);
}

// Date-only values are business dates, not UTC timestamps. Constructing
// `new Date('YYYY-MM-DD')` interprets the value as UTC and shifts it to the
// previous day in Brazil, which made activities due today appear overdue.
function parseDateOnlyLocal(dateStr) {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;

  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setHours(0, 0, 0, 0);
  return date;
}

function formatDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isDateOverdue(dateStr, referenceDate = new Date()) {
  const dueDate = parseDateOnlyLocal(dateStr);
  if (!dueDate) return false;

  const today = new Date(referenceDate);
  today.setHours(0, 0, 0, 0);
  return dueDate < today;
}

// ----------------------------------------------------
// DATABASE & STORAGE LAYER (LocalStorage / Firebase)
// ----------------------------------------------------

// Inicializa Firebase automaticamente com config embutida
function loadFirebaseConfig() {
  try {
    // Verifica se já foi inicializado anteriormente
    if (!firebase.apps.length) {
      firebase.initializeApp(localPilot
        ? { ...FIREBASE_CONFIG, projectId: 'demo-rota-inspecao' }
        : FIREBASE_CONFIG);
    }
    db = firebase.firestore();
    if (localPilot) {
      firebase.auth().useEmulator('http://localhost:9099');
      db.useEmulator('localhost', 8080);
    }
    useFirebase = true;
    console.log("Firebase Firestore conectado automaticamente!");

    // Initialize FCM Messaging
    try {
      messaging = localPilot ? null : firebase.messaging();
      console.log('Firebase Messaging inicializado.');

      // Escutar mensagens quando o aplicativo estiver aberto em primeiro plano
      messaging?.onMessage((payload) => {
        console.log('Mensagem Push recebida em 1º plano:', payload);
        const title = payload.notification?.title || payload.data?.title || '⚠️ Inspeção Pendente';
        const body = payload.notification?.body || payload.data?.body || 'Você possui inspeções de manutenção pendentes.';

        if (Notification.permission === 'granted') {
          try {
            new Notification(title, { body: body, icon: './icon.svg' });
          } catch (e) {
            console.warn('Erro ao criar Notification em 1º plano:', e);
          }
        }

        alert(`🔔 NOTIFICAÇÃO PUSH RECEBIDA:\n\n${title}\n${body}`);
      });
    } catch (msgErr) {
      console.warn('Firebase Messaging não disponível neste navegador:', msgErr.message);
      messaging = null;
    }

    const statusEl = document.getElementById('db-status');
    if (statusEl) statusEl.innerHTML = '<span class="badge badge-success">ONLINE</span>';
    return true;
  } catch (e) {
    console.error("Erro ao inicializar Firebase.", e);
    useFirebase = false;
    const statusEl = document.getElementById('db-status');
    if (statusEl) statusEl.innerHTML = '<span class="badge badge-warning">OFFLINE</span>';
    return false;
  }
}

async function syncDataFromFirebase(user, revision = sessionRevision) {
  const admin = user.role === 'admin';
  const activities = db.collection('activities');
  const [tasks, profiles, history] = await Promise.all([
    (admin ? activities : activities.where('assignedTo', 'array-contains', user.username)).get(),
    admin ? db.collection('users').get() : null,
    admin ? db.collection('history').get() : null
  ]);
  if (revision !== sessionRevision) return;
  activitiesList = tasks.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  usersList = profiles ? profiles.docs.map(doc => ({ ...doc.data(), username: doc.id })) : [];
  historyList = history ? history.docs.map(doc => doc.data())
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)) : [];
}

// ----------------------------------------------------
// ROUTING & NAVIGATION
// ----------------------------------------------------
function showPage(pageId) {
  // If it's an admin sub-page
  if (pageId.startsWith('admin-')) {
    // 1. Ensure the parent admin dashboard is active, hide other top-level pages
    document.querySelectorAll('.page').forEach(page => {
      if (page.id === 'admin-dashboard') {
        page.classList.add('active');
      } else {
        page.classList.remove('active');
      }
    });
    
    // 2. Manage active states on admin sub-pages
    document.querySelectorAll('.admin-sub-page').forEach(subPage => {
      if (subPage.id === pageId) {
        subPage.classList.add('active');
      } else {
        subPage.classList.remove('active');
      }
    });
    
    // Manage sidebar buttons
    document.querySelectorAll('.sidebar-btn').forEach(btn => {
      btn.classList.remove('active');
      if (btn.getAttribute('onclick').includes(pageId)) {
        btn.classList.add('active');
      }
    });
  } else {
    // It's a top-level page (login-page, tech-home, tech-execute)
    document.querySelectorAll('.page').forEach(page => {
      if (page.id === pageId) {
        page.classList.add('active');
      } else {
        page.classList.remove('active');
      }
    });
  }

  // Stopping scanner if leaving execution screen
  if (pageId !== 'tech-execute' && html5QrScanner) {
    stopScanner();
  }
}

function updateHeader() {
  const header = document.getElementById('app-header');
  const switchButton = document.getElementById('switch-profile');
  if (!currentUser) {
    header.style.display = 'none';
    return;
  }
  
  header.style.display = 'flex';
  switchButton.hidden = !alternateProfile;
  switchButton.textContent = currentUser.role === 'admin' ? 'Usar como técnico' : 'Usar como administrador';
  
  const nameEl = document.getElementById('logged-user-name');
  const badgeEl = document.getElementById('logged-user-badge');

  if (currentUser.role === 'admin') {
    badgeEl.style.display = 'flex';
    badgeEl.className = 'user-badge admin';
    badgeEl.innerText = 'Administrador';
    nameEl.style.display = 'none';
    nameEl.innerText = '';
  } else {
    badgeEl.style.display = 'none';
    badgeEl.innerText = '';
    nameEl.style.display = 'none';
    nameEl.innerText = '';
  }
  
  const configBtn = document.getElementById('header-config-btn');
  if (configBtn) {
    configBtn.style.display = 'none';
  }
}

function loginFeedback(message) {
  const el = document.getElementById('login-error');
  el.textContent = message;
  el.style.display = message ? 'block' : 'none';
}

async function logout() {
  if (currentUser?.role === 'tecnico') await unregisterCurrentNotificationDevice(currentUser.username);
  await firebase.auth().signOut();
}

async function handleLogin(event) {
  event.preventDefault();
  const email = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password');
  try {
    await firebase.auth().signInWithEmailAndPassword(email, password.value);
  } catch (error) {
    loginFeedback(error.code === 'auth/network-request-failed'
      ? 'Sem conexão. Tente novamente.'
      : 'Não foi possível entrar. Verifique o e-mail e a senha.');
  } finally {
    password.value = '';
  }
}

async function resetLoginPassword() {
  const email = document.getElementById('login-username');
  if (!email.value.trim() || !email.checkValidity()) {
    loginFeedback('Informe um e-mail válido.');
    return;
  }
  try {
    await firebase.auth().sendPasswordResetEmail(email.value.trim());
  } catch (error) {
    if (error.code !== 'auth/user-not-found') {
      loginFeedback('Não foi possível solicitar o link. Tente novamente mais tarde.');
      return;
    }
  }
  loginFeedback('Se houver uma conta para esse e-mail, você receberá um link para definir a senha.');
}

async function switchProfile() {
  const account = firebase.auth().currentUser;
  if (!account || !alternateProfile || !currentUser) return;
  await applyAuthSession(account, currentUser.role === 'admin');
}

async function applyAuthSession(account, preferTechnician = false) {
  const revision = ++sessionRevision;
  currentUser = null;
  alternateProfile = null;
  usersList = [];
  activitiesList = [];
  historyList = [];
  updateHeader();
  showPage('login-page');
  if (!account) return;
  try {
    const link = await db.collection('accessProfiles').doc(account.uid).get();
    if (!link.exists) throw new Error('Perfil ausente');
    const { username: primary, technicianUsername } = link.data();
    const username = preferTechnician && technicianUsername ? technicianUsername : primary;
    const profile = await db.collection('users').doc(username).get();
    if (!profile.exists || !['admin', 'tecnico'].includes(profile.data().role)) {
      throw new Error('Perfil sem acesso');
    }
    const user = { username, name: profile.data().name, role: profile.data().role };
    if (revision !== sessionRevision || firebase.auth().currentUser?.uid !== account.uid) return;
    await syncDataFromFirebase(user, revision);
    if (revision !== sessionRevision || firebase.auth().currentUser?.uid !== account.uid) return;
    currentUser = user;
    alternateProfile = technicianUsername || null;
    loginFeedback('');
    updateHeader();
    if (user.role === 'admin') {
      loadAdminUsers();
      loadAdminActivities();
      showPage('admin-activities');
    } else {
      loadTechnicianActivities();
      showPage('tech-home');
      checkNotificationBanner();
    }
  } catch (error) {
    if (revision !== sessionRevision || firebase.auth().currentUser?.uid !== account.uid) return;
    await firebase.auth().signOut();
    loginFeedback('A conta está sem acesso ou sem conexão. Consulte o administrador.');
  }
}

// ----------------------------------------------------
// ADMIN: USER MANAGEMENT
// ----------------------------------------------------
function loadAdminUsers() {
  const container = document.getElementById('users-cards-grid');
  container.innerHTML = '';

  usersList.forEach(user => {
    // Don't show delete options for primary 'admin'
    const isPrimaryAdmin = user.username === 'admin';
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="card-header">
        <div>
          <div class="card-title">${escapeReportHtml(user.name)}</div>
          <div class="card-meta">@${escapeReportHtml(user.username)}</div>
        </div>
        <span class="badge ${user.role === 'admin' ? 'badge-warning' : 'badge-info'}">
          ${user.role === 'admin' ? 'Admin' : 'Técnico'}
        </span>
      </div>
      <div class="card-actions" style="${isPrimaryAdmin ? 'display:none;' : ''}">
        <button class="btn btn-secondary btn-sm" onclick="openUserModal('${user.username}')">Editar</button>
        <button class="btn btn-danger btn-sm" onclick="deleteUser('${user.username}')">Excluir</button>
      </div>
    `;
    container.innerHTML += card.outerHTML;
  });
}

function openUserModal(username = '') {
  const modal = document.getElementById('user-modal');
  const title = document.getElementById('user-modal-title');
  
  // Clear fields
  document.getElementById('user-username').value = '';
  document.getElementById('user-username').disabled = false;
  document.getElementById('user-name').value = '';
  document.getElementById('user-role').value = 'tecnico';
  
  if (username) {
    title.innerText = 'Editar Usuário';
    const user = usersList.find(u => u.username === username);
    if (user) {
      document.getElementById('user-username').value = user.username;
      document.getElementById('user-username').disabled = true; // Username is primary key
      document.getElementById('user-name').value = user.name;
      document.getElementById('user-role').value = user.role;
    }
  } else {
    title.innerText = 'Novo Usuário';
  }
  
  modal.classList.add('active');
}

function closeUserModal() {
  document.getElementById('user-modal').classList.remove('active');
}

async function saveUserForm(event) {
  event.preventDefault();
  const username = document.getElementById('user-username').value;
  const name = document.getElementById('user-name').value.trim();
  const role = document.getElementById('user-role').value;
  const existing = usersList.find(user => user.username === username);
  if (!existing || !name || !['admin', 'tecnico'].includes(role)) return;
  if (username === currentUser.username && role !== currentUser.role) {
    alert('Peça que outro administrador altere o seu perfil.');
    return;
  }
  try {
    await db.collection('users').doc(username).update({ name, role });
    Object.assign(existing, { name, role });
    loadAdminUsers();
    closeUserModal();
  } catch (error) {
    console.error('Erro ao editar perfil:', error);
    alert('Não foi possível editar o perfil.');
  }
}

async function deleteUser(username) {
  if (username === 'admin' || username === currentUser.username) return;
  if (!confirm(`Revogar o acesso de @${username}?`)) return;
  try {
    const assigned = await db.collection('activities').where('assignedTo', 'array-contains', username).get();
    const batch = db.batch();
    batch.delete(db.collection('users').doc(username));
    assigned.docs.forEach(doc => {
      batch.update(doc.ref, { assignedTo: firebase.firestore.FieldValue.arrayRemove(username) });
    });
    await batch.commit();
    await syncDataFromFirebase(currentUser);
    loadAdminUsers();
    loadAdminActivities();
  } catch (error) {
    console.error('Erro ao revogar acesso:', error);
    alert('Não foi possível revogar o acesso.');
  }
}

// ----------------------------------------------------
// ADMIN: ACTIVITY MANAGEMENT
// ----------------------------------------------------
function loadAdminActivities() {
  const container = document.getElementById('activities-cards-grid');
  container.innerHTML = '';

  activitiesList.forEach(act => {
    // Map technician usernames to names
    const assignedNames = (act.assignedTo || []).map(username => {
      const u = usersList.find(user => user.username === username);
      return u ? u.name : username;
    }).join(', ') || 'Nenhum técnico';

    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="card-header">
        <div>
          <div class="card-title">${act.title}</div>
          <div class="card-meta">A cada ${act.periodicity} dias • QR: <strong>${act.qrCode}</strong></div>
        </div>
      </div>
      <div class="card-body">
        <p style="white-space: pre-line; margin-bottom: 0.75rem;">${act.description}</p>
        <div style="font-size: 0.8rem; color: var(--text-secondary);">
          <strong>Atribuído a:</strong> ${assignedNames}
        </div>
        <div style="font-size: 0.8rem; color: var(--text-secondary); margin-top: 0.25rem;">
          <strong>Próxima Inspeção:</strong> ${act.nextDueDate ? formatDateBR(act.nextDueDate) : 'Pendente'}
        </div>
      </div>
      <div class="card-actions">
        <button class="btn btn-secondary btn-sm" onclick="openActivityModal('${act.id}')">Editar</button>
        <button class="btn btn-danger btn-sm" onclick="deleteActivity('${act.id}')">Excluir</button>
      </div>
    `;
    container.innerHTML += card.outerHTML;
  });
}

function openActivityModal(id = '') {
  const modal = document.getElementById('activity-modal');
  const title = document.getElementById('activity-modal-title');
  const techContainer = document.getElementById('activity-tech-checkboxes');
  const firstDateInput = document.getElementById('activity-first-date');
  const firstDateHelp = document.getElementById('activity-first-date-help');
  
  // Render technicians checklist
  techContainer.innerHTML = '';
  usersList.filter(u => u.role === 'tecnico').forEach(t => {
    techContainer.innerHTML += `
      <label class="checkbox-item">
        <input type="checkbox" name="assignedTechs" value="${t.username}">
        <span>${t.name} (@${t.username})</span>
      </label>
    `;
  });

  // Clear fields
  document.getElementById('activity-id').value = '';
  document.getElementById('activity-title').value = '';
  document.getElementById('activity-description').value = '';
  document.getElementById('activity-periodicity').value = '';
  firstDateInput.value = getFutureDate(0);
  firstDateInput.disabled = false;
  firstDateInput.required = true;
  firstDateHelp.innerText = 'Após a primeira execução, as próximas datas serão calculadas pela periodicidade.';
  document.getElementById('activity-qrcode').value = '';

  if (id) {
    title.innerText = 'Editar Atividade';
    const act = activitiesList.find(a => a.id === id);
    if (act) {
      document.getElementById('activity-id').value = act.id;
      document.getElementById('activity-title').value = act.title;
      document.getElementById('activity-description').value = act.description;
      document.getElementById('activity-periodicity').value = act.periodicity;
      document.getElementById('activity-qrcode').value = act.qrCode;

      if (act.lastExecuted) {
        // The recurrence cycle has already started, so its next date must keep
        // following the last execution instead of being reset by this form.
        firstDateInput.value = act.firstDueDate || '';
        firstDateInput.disabled = true;
        firstDateInput.required = false;
        firstDateHelp.innerText = 'O ciclo já foi iniciado. A próxima inspeção continua sendo calculada a partir da última execução.';
      } else {
        firstDateInput.value = act.firstDueDate || act.nextDueDate || getFutureDate(0);
      }

      // Select assigned techs
      const checkboxes = document.querySelectorAll('input[name="assignedTechs"]');
      checkboxes.forEach(cb => {
        if (act.assignedTo && act.assignedTo.includes(cb.value)) {
          cb.checked = true;
        }
      });
    }
  } else {
    title.innerText = 'Nova Atividade';
  }

  modal.classList.add('active');
}

function closeActivityModal() {
  document.getElementById('activity-modal').classList.remove('active');
}

async function saveActivityForm(e) {
  e.preventDefault();
  const id = document.getElementById('activity-id').value;
  const title = document.getElementById('activity-title').value.trim();
  const description = document.getElementById('activity-description').value.trim();
  const periodicity = parseInt(document.getElementById('activity-periodicity').value);
  const firstDueDate = document.getElementById('activity-first-date').value;
  const qrCode = document.getElementById('activity-qrcode').value.trim();

  // Get selected techs
  const assignedTo = [];
  document.querySelectorAll('input[name="assignedTechs"]:checked').forEach(cb => {
    assignedTo.push(cb.value);
  });

  const existingActivity = id ? activitiesList.find(a => a.id === id) : null;
  const cycleAlreadyStarted = Boolean(existingActivity && existingActivity.lastExecuted);

  if (!title || !periodicity || !qrCode || (!cycleAlreadyStarted && !firstDueDate)) {
    alert("Por favor, preencha os campos obrigatórios (Título, Periodicidade, Primeira Inspeção e Código QR).");
    return;
  }

  if (firstDueDate && !parseDateOnlyLocal(firstDueDate)) {
    alert('Informe uma data válida para a primeira inspeção.');
    return;
  }

  if (id && !existingActivity) return;
  const collection = db.collection('activities');
  const ref = id ? collection.doc(id) : collection.doc();
  const fields = { title, description, periodicity, qrCode, assignedTo };
  try {
    await db.runTransaction(async transaction => {
      if (id) {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) throw new Error('Atividade não encontrada');
        transaction.update(ref, snapshot.data().lastExecuted
          ? fields
          : { ...fields, firstDueDate, nextDueDate: firstDueDate });
      } else {
        transaction.set(ref, {
          ...fields, id: ref.id, lastExecuted: null, firstDueDate, nextDueDate: firstDueDate
        });
      }
    });
    await syncDataFromFirebase(currentUser);
  } catch (error) {
    console.error('Erro ao salvar atividade:', error);
    alert('Não foi possível salvar a atividade.');
    return;
  }
  loadAdminActivities();
  closeActivityModal();
}

async function deleteActivity(id) {
  if (confirm("Tem certeza que deseja excluir esta atividade de inspeção?")) {
    const nextActivities = activitiesList.filter(a => a.id !== id);

    try {
      if (useFirebase) {
        await db.collection('activities').doc(id).delete();
      } else {
        localStorage.setItem('inspec_activities', JSON.stringify(nextActivities));
      }

      activitiesList = nextActivities;
      loadAdminActivities();
    } catch (e) {
      console.error('Erro ao excluir atividade:', e);
      alert('Erro ao excluir atividade:\n' + e.message);
    }
  }
}

// ----------------------------------------------------
// ADMIN: HISTORY LOGS
// ----------------------------------------------------
function loadAdminHistory() {
  const tbody = document.getElementById('history-table-body');
  tbody.innerHTML = '';

  if (historyList.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: var(--text-secondary);">Nenhum histórico registrado.</td></tr>';
    return;
  }

  historyList.forEach(hist => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeReportHtml(formatDateTime(hist.timestamp))}</td>
      <td><strong>${escapeReportHtml(hist.activityTitle)}</strong></td>
      <td>${escapeReportHtml(hist.techName)}</td>
      <td style="font-style: italic; color: #cbd5e1;">"${escapeReportHtml(hist.comment || '-')}"</td>
    `;
    tbody.appendChild(tr);
  });
}

function getHistoryExportRows(records = historyList) {
  return records.map(hist => ({
    dataHora: formatDateTime(hist.timestamp),
    atividade: hist.activityTitle || '-',
    tecnico: hist.techName || hist.techUsername || '-',
    comentario: hist.comment || '-'
  }));
}

function protectSpreadsheetCell(value) {
  const text = String(value ?? '');
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function escapeCsvCell(value) {
  const text = protectSpreadsheetCell(value).replace(/"/g, '""');
  return `"${text}"`;
}

function buildHistoryCsv(records = historyList) {
  const headers = ['Data/Hora', 'Atividade', 'Técnico', 'Comentário do Técnico'];
  const rows = getHistoryExportRows(records).map(row => [
    row.dataHora,
    row.atividade,
    row.tecnico,
    row.comentario
  ]);

  return '\uFEFF' + [headers, ...rows]
    .map(row => row.map(escapeCsvCell).join(';'))
    .join('\r\n');
}

function downloadHistoryFile(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportHistoryToExcel() {
  if (historyList.length === 0) {
    alert('Não há registros no histórico para exportar.');
    return;
  }

  const filename = `historico-inspecoes-${formatDateKey(new Date())}.csv`;
  downloadHistoryFile(buildHistoryCsv(), 'text/csv;charset=utf-8;', filename);
}

function escapeReportHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildHistoryPrintDocument(records = historyList) {
  const rows = getHistoryExportRows(records);
  const tableRows = rows.map(row => `
    <tr>
      <td>${escapeReportHtml(row.dataHora)}</td>
      <td>${escapeReportHtml(row.atividade)}</td>
      <td>${escapeReportHtml(row.tecnico)}</td>
      <td>${escapeReportHtml(row.comentario)}</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
  <html lang="pt-BR">
  <head>
    <meta charset="UTF-8">
    <title>Histórico de Inspeções Realizadas</title>
    <style>
      @page { size: A4 landscape; margin: 12mm; }
      * { box-sizing: border-box; }
      body { color: #111827; font-family: Arial, sans-serif; font-size: 10pt; margin: 0; }
      h1 { font-size: 18pt; margin: 0 0 4px; }
      .meta { color: #4b5563; margin: 0 0 18px; }
      table { border-collapse: collapse; table-layout: fixed; width: 100%; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; page-break-inside: avoid; }
      th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; vertical-align: top; word-break: break-word; }
      th { background: #1e3a5f; color: white; }
      th:nth-child(1), td:nth-child(1) { width: 18%; }
      th:nth-child(2), td:nth-child(2) { width: 30%; }
      th:nth-child(3), td:nth-child(3) { width: 22%; }
      th:nth-child(4), td:nth-child(4) { width: 30%; }
      tbody tr:nth-child(even) { background: #f8fafc; }
    </style>
  </head>
  <body>
    <h1>Histórico de Inspeções Realizadas</h1>
    <p class="meta">${rows.length} registro(s) - relatório gerado em ${escapeReportHtml(formatDateTime(new Date().toISOString()))}</p>
    <table>
      <thead>
        <tr>
          <th>Data/Hora</th>
          <th>Atividade</th>
          <th>Técnico</th>
          <th>Comentário do Técnico</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>
  </body>
  </html>`;
}

function exportHistoryToPdf() {
  if (historyList.length === 0) {
    alert('Não há registros no histórico para exportar.');
    return;
  }

  const reportWindow = window.open('', '_blank');
  if (!reportWindow) {
    alert('O navegador bloqueou a janela do relatório. Permita pop-ups para salvar o PDF.');
    return;
  }

  reportWindow.addEventListener('load', () => {
    reportWindow.focus();
    reportWindow.print();
  }, { once: true });
  reportWindow.document.write(buildHistoryPrintDocument());
  reportWindow.document.close();
}

// ----------------------------------------------------
// ADMIN: ACTIVITY STATUS REPORT
// ----------------------------------------------------
function getActivityReportRows(records = activitiesList, users = usersList, referenceDate = new Date()) {
  const todayKey = formatDateKey(referenceDate);
  const userNames = new Map(users.map(user => [user.username, user.name || user.username]));
  const statusPriority = { overdue: 0, today: 1, 'on-time': 2, 'no-date': 3 };

  return records.map(activity => {
    let statusKey = 'no-date';
    let statusLabel = 'Sem data';

    if (activity.nextDueDate) {
      if (activity.nextDueDate < todayKey) {
        statusKey = 'overdue';
        statusLabel = 'Atrasada';
      } else if (activity.nextDueDate === todayKey) {
        statusKey = 'today';
        statusLabel = 'Vence hoje';
      } else {
        statusKey = 'on-time';
        statusLabel = 'Em dia';
      }
    }

    const assignedUsernames = activity.assignedTo || [];
    const technicianNames = assignedUsernames.map(username => userNames.get(username) || `@${username}`);

    return {
      id: activity.id,
      title: activity.title || '-',
      nextDueDate: activity.nextDueDate || '',
      nextDueDateLabel: activity.nextDueDate ? formatDateBR(activity.nextDueDate) : '-',
      periodicity: Number(activity.periodicity) || 0,
      periodicityLabel: activity.periodicity ? `A cada ${activity.periodicity} dias` : '-',
      assignedUsernames,
      technicianNames,
      techniciansLabel: technicianNames.length ? technicianNames.join(', ') : 'Não atribuído',
      statusKey,
      statusLabel,
      statusPriority: statusPriority[statusKey]
    };
  }).sort((a, b) => {
    if (a.statusPriority !== b.statusPriority) return a.statusPriority - b.statusPriority;
    if (a.nextDueDate !== b.nextDueDate) return a.nextDueDate.localeCompare(b.nextDueDate);
    return a.title.localeCompare(b.title, 'pt-BR');
  });
}

function populateReportTechnicianFilter() {
  const filter = document.getElementById('report-tech-filter');
  if (!filter) return;

  const previousValue = filter.value || 'all';
  const technicians = usersList
    .filter(user => user.role === 'tecnico')
    .sort((a, b) => (a.name || a.username).localeCompare(b.name || b.username, 'pt-BR'));

  filter.innerHTML = '<option value="all">Todos os técnicos</option>' + technicians
    .map(user => `<option value="${escapeReportHtml(user.username)}">${escapeReportHtml(user.name || user.username)}</option>`)
    .join('');

  filter.value = technicians.some(user => user.username === previousValue) ? previousValue : 'all';
}

function getFilteredActivityReportRows() {
  const rows = getActivityReportRows();
  const statusFilter = document.getElementById('report-status-filter')?.value || 'all';
  const techFilter = document.getElementById('report-tech-filter')?.value || 'all';

  return rows.filter(row => {
    const matchesStatus = statusFilter === 'all' || row.statusKey === statusFilter;
    const matchesTechnician = techFilter === 'all' || row.assignedUsernames.includes(techFilter);
    return matchesStatus && matchesTechnician;
  });
}

function loadAdminReport() {
  loadAdminEmailSetting();
  populateReportTechnicianFilter();

  const allRows = getActivityReportRows();
  document.getElementById('report-overdue-count').innerText = allRows.filter(row => row.statusKey === 'overdue').length;
  document.getElementById('report-today-count').innerText = allRows.filter(row => row.statusKey === 'today').length;
  document.getElementById('report-on-time-count').innerText = allRows.filter(row => row.statusKey === 'on-time').length;
  document.getElementById('report-unassigned-count').innerText = allRows.filter(row => row.assignedUsernames.length === 0).length;

  const rows = getFilteredActivityReportRows();
  const tbody = document.getElementById('activity-report-table-body');
  tbody.innerHTML = '';

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-secondary);">Nenhuma atividade encontrada para os filtros selecionados.</td></tr>';
    return;
  }

  const badgeClassByStatus = {
    overdue: 'badge-danger',
    today: 'badge-warning',
    'on-time': 'badge-success',
    'no-date': 'badge-info'
  };

  rows.forEach(row => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="badge ${badgeClassByStatus[row.statusKey]}">${escapeReportHtml(row.statusLabel)}</span></td>
      <td><strong>${escapeReportHtml(row.title)}</strong></td>
      <td>${escapeReportHtml(row.nextDueDateLabel)}</td>
      <td>${escapeReportHtml(row.periodicityLabel)}</td>
      <td>${escapeReportHtml(row.techniciansLabel)}</td>
    `;
    tbody.appendChild(tr);
  });
}

async function loadAdminEmailSetting() {
  const section = document.getElementById('admin-email-section');
  const checkbox = document.getElementById('admin-email-enabled');
  const message = document.getElementById('admin-email-message');
  const revision = sessionRevision;
  section.hidden = currentUser?.role !== 'admin' || currentUser.username !== 'admin';
  if (section.hidden) return;
  checkbox.disabled = true;
  message.textContent = 'Verificando o envio de e-mails…';
  try {
    const settings = db.collection('notificationSettings');
    const [preference, transport] = await Promise.all([
      settings.doc('adminDailyEmail').get(),
      settings.doc('adminEmailTransport').get()
    ]);
    if (revision !== sessionRevision) return;
    checkbox.checked = preference.data()?.enabled === true;
    checkbox.disabled = transport.data()?.ready !== true && !checkbox.checked;
    message.textContent = transport.data()?.ready === true
      ? 'Um resumo nos dias úteis, no horário dos lembretes da manhã.'
      : 'O envio aguarda a configuração do remetente.';
  } catch {
    if (revision === sessionRevision) message.textContent = 'Não foi possível consultar a configuração.';
  }
}

async function saveAdminEmailSetting() {
  if (currentUser?.role !== 'admin' || currentUser.username !== 'admin') return;
  const checkbox = document.getElementById('admin-email-enabled');
  const message = document.getElementById('admin-email-message');
  const revision = sessionRevision;
  const enabled = checkbox.checked;
  checkbox.disabled = true;
  try {
    await db.collection('notificationSettings').doc('adminDailyEmail').set({ enabled });
    if (revision === sessionRevision) message.textContent = enabled
      ? 'Você receberá o resumo nos dias úteis.'
      : 'Resumo diário desativado.';
  } catch {
    if (revision === sessionRevision) {
      checkbox.checked = !enabled;
      message.textContent = 'Não foi possível salvar. Tente novamente.';
    }
  } finally {
    if (revision === sessionRevision) checkbox.disabled = false;
  }
}

function buildActivityReportCsv(rows = getFilteredActivityReportRows()) {
  const headers = ['Situação', 'Atividade', 'Próxima inspeção', 'Periodicidade', 'Técnicos responsáveis'];
  const dataRows = rows.map(row => [
    row.statusLabel,
    row.title,
    row.nextDueDateLabel,
    row.periodicityLabel,
    row.techniciansLabel
  ]);

  return '\uFEFF' + [headers, ...dataRows]
    .map(row => row.map(escapeCsvCell).join(';'))
    .join('\r\n');
}

function exportActivityReportToExcel() {
  const rows = getFilteredActivityReportRows();
  if (rows.length === 0) {
    alert('Não há atividades no relatório para exportar.');
    return;
  }

  const filename = `relatorio-atividades-${formatDateKey(new Date())}.csv`;
  downloadHistoryFile(buildActivityReportCsv(rows), 'text/csv;charset=utf-8;', filename);
}

function buildActivityReportPrintDocument(rows = getFilteredActivityReportRows()) {
  const tableRows = rows.map(row => `
    <tr>
      <td>${escapeReportHtml(row.statusLabel)}</td>
      <td>${escapeReportHtml(row.title)}</td>
      <td>${escapeReportHtml(row.nextDueDateLabel)}</td>
      <td>${escapeReportHtml(row.periodicityLabel)}</td>
      <td>${escapeReportHtml(row.techniciansLabel)}</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
  <html lang="pt-BR">
  <head>
    <meta charset="UTF-8">
    <title>Relatório de Atividades</title>
    <style>
      @page { size: A4 landscape; margin: 12mm; }
      * { box-sizing: border-box; }
      body { color: #111827; font-family: Arial, sans-serif; font-size: 10pt; margin: 0; }
      h1 { font-size: 18pt; margin: 0 0 4px; }
      .meta { color: #4b5563; margin: 0 0 18px; }
      table { border-collapse: collapse; table-layout: fixed; width: 100%; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; page-break-inside: avoid; }
      th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; vertical-align: top; word-break: break-word; }
      th { background: #1e3a5f; color: white; }
      th:nth-child(1), td:nth-child(1) { width: 14%; }
      th:nth-child(2), td:nth-child(2) { width: 28%; }
      th:nth-child(3), td:nth-child(3) { width: 17%; }
      th:nth-child(4), td:nth-child(4) { width: 17%; }
      th:nth-child(5), td:nth-child(5) { width: 24%; }
      tbody tr:nth-child(even) { background: #f8fafc; }
    </style>
  </head>
  <body>
    <h1>Relatório de Atividades</h1>
    <p class="meta">${rows.length} atividade(s) - relatório gerado em ${escapeReportHtml(formatDateTime(new Date().toISOString()))}</p>
    <table>
      <thead>
        <tr>
          <th>Situação</th>
          <th>Atividade</th>
          <th>Próxima inspeção</th>
          <th>Periodicidade</th>
          <th>Técnicos responsáveis</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>
  </body>
  </html>`;
}

function exportActivityReportToPdf() {
  const rows = getFilteredActivityReportRows();
  if (rows.length === 0) {
    alert('Não há atividades no relatório para exportar.');
    return;
  }

  const reportWindow = window.open('', '_blank');
  if (!reportWindow) {
    alert('O navegador bloqueou a janela do relatório. Permita pop-ups para salvar o PDF.');
    return;
  }

  reportWindow.addEventListener('load', () => {
    reportWindow.focus();
    reportWindow.print();
  }, { once: true });
  reportWindow.document.write(buildActivityReportPrintDocument(rows));
  reportWindow.document.close();
}

// ----------------------------------------------------
// TECHNICIAN: HOME & FILTERING
// ----------------------------------------------------
function loadTechnicianActivities() {
  const container = document.getElementById('tech-activities-grid');
  container.innerHTML = '';

  // Filter activities assigned to the logged-in technician
  let myActivities = activitiesList.filter(act => 
    act.assignedTo && act.assignedTo.includes(currentUser.username)
  );

  // Apply filters
  const dateFilter = document.getElementById('filter-date').value;
  const periodFilter = document.getElementById('filter-period').value;

  if (dateFilter) {
    // Filter for a specific date (is next due date on or before selected date?)
    const targetDate = parseDateOnlyLocal(dateFilter);
    myActivities = myActivities.filter(act => {
      if (!act.nextDueDate) return true;
      const due = parseDateOnlyLocal(act.nextDueDate);
      return due && targetDate ? due <= targetDate : true;
    });
  } else if (periodFilter && periodFilter !== 'all') {
    const today = new Date();
    today.setHours(0,0,0,0);
    const limitDate = new Date();
    limitDate.setHours(0,0,0,0);

    if (periodFilter === 'today') {
      // Limit to today
      limitDate.setDate(today.getDate());
    } else if (periodFilter === 'week') {
      // Next 7 days
      limitDate.setDate(today.getDate() + 7);
    } else if (periodFilter === 'month') {
      // Next 30 days
      limitDate.setDate(today.getDate() + 30);
    }

    myActivities = myActivities.filter(act => {
      if (!act.nextDueDate) return true;
      const due = parseDateOnlyLocal(act.nextDueDate);
      return due ? due <= limitDate : true;
    });
  }

  if (myActivities.length === 0) {
    container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 3rem; color: var(--text-secondary);">Nenhuma atividade pendente para os filtros selecionados.</div>';
    return;
  }

  // Sort by nextDueDate
  myActivities.sort((a,b) => new Date(a.nextDueDate) - new Date(b.nextDueDate));

  myActivities.forEach(act => {
    // Check if overdue
    const isOverdue = isDateOverdue(act.nextDueDate);
    
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="card-header">
        <div>
          <div class="card-title">${act.title}</div>
          <div class="card-meta">A cada ${act.periodicity} dias</div>
        </div>
        <span class="badge ${isOverdue ? 'badge-danger' : 'badge-success'}">
          ${isOverdue ? 'Atrasado' : 'No prazo'}
        </span>
      </div>
      <div class="card-body">
        <p style="white-space: pre-line; margin-bottom: 0.75rem;">${act.description.substring(0, 120)}${act.description.length > 120 ? '...' : ''}</p>
        <div style="font-size: 0.85rem; font-weight: 600; color: ${isOverdue ? '#ef4444' : '#60a5fa'};">
          Vence em: ${formatDateBR(act.nextDueDate)}
        </div>
      </div>
      <div class="card-actions">
        <button class="btn btn-primary btn-sm" onclick="openExecutionPage('${act.id}')">Executar Inspeção</button>
      </div>
    `;
    container.innerHTML += card.outerHTML;
  });
}

function applyTechFilters() {
  loadTechnicianActivities();
}

function clearTechFilters() {
  document.getElementById('filter-date').value = '';
  document.getElementById('filter-period').value = 'all';
  loadTechnicianActivities();
}

// ----------------------------------------------------
// TECHNICIAN: EXECUTE ACTIVITY & QR CODE
// ----------------------------------------------------
function openExecutionPage(id) {
  const act = activitiesList.find(a => a.id === id);
  if (!act) return;

  currentExecutingActivity = act;

  document.getElementById('exec-activity-title').innerText = act.title;
  document.getElementById('exec-instruction').innerText = act.description;
  document.getElementById('exec-qrcode-expected').innerText = act.qrCode;
  document.getElementById('exec-comment').value = '';
  qrScanProcessing = false;

  // Setup UI
  document.getElementById('scanner-feedback').style.display = 'none';
  document.getElementById('qr-scanner-visual').style.display = 'flex';
  document.getElementById('btn-start-scanner').style.display = 'block';

  showPage('tech-execute');
}

async function startScanner() {
  if (html5QrScanner || qrScanProcessing) return;

  const startButton = document.getElementById('btn-start-scanner');
  startButton.style.display = 'none';
  const feedback = document.getElementById('scanner-feedback');
  feedback.style.display = 'none';

  try {
    if (typeof Html5Qrcode !== 'function') {
      throw new Error('QR_READER_UNAVAILABLE');
    }

    // Initialize HTML5 QR Code Scanner
    html5QrScanner = new Html5Qrcode("qr-reader");

    const config = {
      fps: 10,
      qrbox: { width: 250, height: 250 }
    };

    await html5QrScanner.start(
      { facingMode: "environment" },
      config,
      onScanSuccess,
      onScanFailure
    );
  } catch (err) {
    console.error("Erro ao iniciar câmera: ", err);
    html5QrScanner = null;
    startButton.style.display = 'block';
    feedback.className = 'badge badge-danger';
    feedback.innerText = err && err.message === 'QR_READER_UNAVAILABLE'
      ? 'O leitor de QR Code não carregou. Atualize a página e tente novamente.'
      : 'Não foi possível acessar a câmera. Verifique a permissão e tente novamente.';
    feedback.style.display = 'inline-block';
  }
}

function stopScanner() {
  if (html5QrScanner) {
    html5QrScanner.stop().then(() => {
      html5QrScanner = null;
      document.getElementById('btn-start-scanner').style.display = 'block';
    }).catch(err => {
      console.error("Falha ao desligar câmera: ", err);
    });
  }
}

async function onScanSuccess(decodedText, decodedResult) {
  if (qrScanProcessing) return;
  qrScanProcessing = true;

  console.log(`Scan result: ${decodedText}`, decodedResult);
  stopScanner();

  const completed = await validateAndExecute(decodedText);
  if (!completed) qrScanProcessing = false;
}

function onScanFailure(error) {
  // Silent logs to avoid flooding console, as it queries every frame
}

async function validateAndExecute(scannedCode) {
  const expectedCode = currentExecutingActivity.qrCode;
  const feedback = document.getElementById('scanner-feedback');

  if (scannedCode === expectedCode) {
    feedback.className = 'badge badge-success';
    feedback.innerText = 'Código QR validado com sucesso! Registrando inspeção...';
    feedback.style.display = 'inline-block';

    const comment = document.getElementById('exec-comment').value.trim();
    
    const activity = currentExecutingActivity;
    const user = currentUser;
    const now = new Date();
    const ref = db.collection('activities').doc(activity.id);
    const history = db.collection('history').doc();
    try {
      const dates = await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        const latest = snapshot.data();
        if (!latest || latest.qrCode !== scannedCode ||
            latest.nextDueDate !== activity.nextDueDate ||
            latest.lastExecutionId !== activity.lastExecutionId) {
          throw new Error('Atividade alterada desde a abertura');
        }
        const next = new Date(now);
        next.setDate(next.getDate() + Number(latest.periodicity));
        const update = {
          lastExecuted: formatDateKey(now),
          nextDueDate: formatDateKey(next),
          lastExecutionId: history.id
        };
        transaction.set(history, {
          activityId: activity.id, activityTitle: latest.title,
          techUsername: user.username, techName: user.name,
          timestamp: now.toISOString(), comment
        });
        transaction.update(ref, update);
        return update;
      });
      const existing = activitiesList.find(item => item.id === activity.id);
      if (existing) Object.assign(existing, dates);
    } catch (error) {
      console.error('Erro ao concluir atividade:', error);
      feedback.className = 'badge badge-danger';
      feedback.innerText = 'A inspeção não foi registrada. Reabra a atividade e tente novamente.';
      return false;
    }

    setTimeout(() => {
      alert("Atividade concluída com sucesso!");
      loadTechnicianActivities();
      showPage('tech-home');
    }, 1000);
    return true;

  } else {
    feedback.className = 'badge badge-danger';
    feedback.innerText = `Código inválido. Lido: "${scannedCode}". Esperado: "${expectedCode}".`;
    feedback.style.display = 'inline-block';
    return false;
  }
}



// ----------------------------------------------------
// FCM PUSH NOTIFICATIONS
// ----------------------------------------------------

/**
 * Updates the notification status section on the technician page.
 * Always visible — shows current status and enable button when needed.
 */
function setNotificationBannerState(iconValue, message, color, buttonLabel = null) {
  const icon = document.getElementById('notif-status-icon');
  const text = document.getElementById('notif-status-text');
  const btn = document.getElementById('btn-enable-notifications');
  if (!icon || !text || !btn) return;

  icon.textContent = iconValue;
  text.textContent = message;
  text.style.color = color;
  btn.textContent = buttonLabel || 'Ativar Notificações';
  btn.style.display = buttonLabel ? 'inline-flex' : 'none';
}

function isNotificationEnvironmentSupported() {
  const isLocalFile = window.location && window.location.protocol === 'file:';
  const isExplicitlyInsecure = window.isSecureContext === false;
  return !isLocalFile && !isExplicitlyInsecure;
}

async function checkNotificationBanner() {
  const section = document.getElementById('notification-section');
  const icon = document.getElementById('notif-status-icon');
  const text = document.getElementById('notif-status-text');
  const btn = document.getElementById('btn-enable-notifications');
  
  if (!section || !icon || !text || !btn) return;
  
  // Only show for technicians
  if (!currentUser || currentUser.role !== 'tecnico') {
    section.style.display = 'none';
    return;
  }
  
  section.style.display = 'block';

  if (!isNotificationEnvironmentSupported()) {
    setNotificationBannerState(
      '⚠️',
      'Notificações indisponíveis no arquivo local. Abra a versão publicada do aplicativo.',
      '#f59e0b'
    );
    return;
  }

  // Check if browser supports notifications
  if (!('Notification' in window)) {
    setNotificationBannerState('🚫', 'Seu navegador não suporta notificações push.', 'var(--text-secondary)');
    return;
  }

  // Check if messaging is available
  if (!messaging) {
    setNotificationBannerState('⚠️', 'Firebase Messaging não disponível. Verifique a conexão.', '#f59e0b');
    return;
  }

  if (Notification.permission === 'granted') {
    setNotificationBannerState('⏳', 'Confirmando o cadastro deste aparelho...', 'var(--text-secondary)');
    const registered = await registerFcmToken(false);
    if (registered) {
      setNotificationBannerState('✅', 'Notificações ativadas — alertas nos dias úteis.', '#22c55e');
    } else {
      setNotificationBannerState(
        '⚠️',
        'Permissão concedida, mas o aparelho ainda não foi registrado.',
        '#f59e0b',
        'Tentar novamente'
      );
    }
  } else if (Notification.permission === 'denied') {
    setNotificationBannerState('🔕', 'Notificações bloqueadas. Ative nas configurações do navegador.', '#ef4444');
  } else {
    setNotificationBannerState('🔔', 'Receba alertas de inspeções pendentes.', 'var(--text-secondary)', 'Ativar Notificações');
  }
}

/**
 * Called when technician clicks "Ativar Notificações".
 * Requests browser permission and saves FCM token to Firestore.
 */
async function requestNotificationPermission() {
  if (!isNotificationEnvironmentSupported()) {
    await checkNotificationBanner();
    alert('Abra a versão publicada do aplicativo para ativar as notificações.');
    return;
  }
  if (!messaging) {
    alert('Notificações Push não são suportadas neste navegador.');
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission === 'granted') {
      setNotificationBannerState('⏳', 'Registrando este aparelho...', 'var(--text-secondary)');
      const registered = await registerFcmToken(true);
      if (registered) {
        setNotificationBannerState('✅', 'Notificações ativadas — alertas nos dias úteis.', '#22c55e');
        alert('✅ Notificações ativadas! Você receberá alertas de inspeções pendentes nos dias úteis.');
      } else {
        setNotificationBannerState(
          '⚠️',
          'Permissão concedida, mas o aparelho ainda não foi registrado.',
          '#f59e0b',
          'Tentar novamente'
        );
      }
    } else {
      await checkNotificationBanner();
      alert('Permissão de notificação negada. Você pode ativar novamente nas configurações do seu navegador.');
    }
  } catch (err) {
    console.error('Erro ao solicitar permissão de notificação:', err);
    alert('Erro ao solicitar permissão: ' + err.message);
  }
}

/**
 * Builds a stable Firestore-safe identifier without exposing the FCM token in
 * the document path. Two independent hashes make collisions very unlikely.
 */
function createNotificationDeviceId(token) {
  let hashA = 2166136261;
  let hashB = 5381;
  for (let index = 0; index < token.length; index++) {
    const code = token.charCodeAt(index);
    hashA ^= code;
    hashA = Math.imul(hashA, 16777619);
    hashB = Math.imul(hashB, 33) ^ code;
  }
  return `device-${(hashA >>> 0).toString(16).padStart(8, '0')}${(hashB >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Gets the FCM token for this device and associates it with the current user.
 * The token-keyed document is overwritten when another user signs in on the
 * same browser, preventing one device from belonging to two users.
 */
async function registerFcmToken(showErrors = true) {
  if (!messaging || !useFirebase || !currentUser) return false;
  try {
    let swReg = null;
    if ('serviceWorker' in navigator) {
      swReg = await registerAppServiceWorker();
    }

    const tokenOptions = { vapidKey: FCM_VAPID_KEY };
    if (swReg) {
      tokenOptions.serviceWorkerRegistration = swReg;
    }

    const token = await messaging.getToken(tokenOptions);
    if (token) {
      const deviceId = createNotificationDeviceId(token);
      await db.collection('notificationDevices').doc(deviceId).set({
        token, username: currentUser.username, updatedAt: new Date().toISOString()
      });

      localStorage.setItem('notification_device_id', deviceId);
      localStorage.setItem('notification_device_user', currentUser.username);
      console.log('FCM Token salvo no Firestore com sucesso.');
      return true;
    } else {
      console.warn('Nenhum FCM Token obtido. Verifique o Service Worker e a VAPID Key.');
      if (showErrors) {
        alert('⚠️ O navegador concedeu a permissão, mas o token de notificação não pôde ser gerado.');
      }
      return false;
    }
  } catch (err) {
    console.error('Erro ao obter/salvar FCM Token:', err);
    if (showErrors) alert('⚠️ Erro ao registrar notificações: ' + err.message);
    return false;
  }
}

/**
 * Explicit logout removes only this browser's association. Other devices for
 * the same technician continue receiving notifications.
 */
async function unregisterCurrentNotificationDevice(username) {
  if (!useFirebase || !db) return;

  const deviceId = localStorage.getItem('notification_device_id');
  const deviceUser = localStorage.getItem('notification_device_user');
  if (!deviceId || deviceUser !== username) return;

  try {
    await db.collection('notificationDevices').doc(deviceId).delete();
    localStorage.removeItem('notification_device_id');
    localStorage.removeItem('notification_device_user');
  } catch (error) {
    console.warn('Não foi possível desvincular as notificações deste aparelho:', error.message);
  }
}

/**
 * Returns the next business day (Mon-Fri) date string from a given date.
 * Used to determine which day a weekend-due notification should fire.
 * @param {Date} date
 * @returns {string} YYYY-MM-DD
 */
function getNextBusinessDay(date) {
  const d = new Date(date);
  const day = d.getDay(); // 0=Sun, 6=Sat
  if (day === 6) d.setDate(d.getDate() + 2); // Sat -> Mon
  else if (day === 0) d.setDate(d.getDate() + 1); // Sun -> Mon
  return formatDateKey(d);
}

function registerAppServiceWorker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!appServiceWorkerRegistrationPromise) {
    appServiceWorkerRegistrationPromise = navigator.serviceWorker
      .register('./firebase-messaging-sw.js')
      .catch(error => {
        appServiceWorkerRegistrationPromise = null;
        throw error;
      });
  }
  return appServiceWorkerRegistrationPromise;
}

// ----------------------------------------------------
// HELPER FUNCTIONS
// ----------------------------------------------------
function formatDateBR(dateStr) {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatDateTime(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${day}/${month}/${year} ${hours}:${minutes}`;
}

// ----------------------------------------------------
// INITIALIZATION ON LOAD
// ----------------------------------------------------
window.addEventListener('DOMContentLoaded', async () => {
  // Service Worker Registration
  if (!localPilot && 'serviceWorker' in navigator) {
    registerAppServiceWorker()
      .then(reg => console.log('Service Worker registrado com sucesso!', reg))
      .catch(err => console.error('Erro ao registrar Service Worker:', err));
  }

  sessionStorage.removeItem('logged_user');
  localStorage.removeItem('inspec_users');
  if (!loadFirebaseConfig() || typeof firebase.auth !== 'function') {
    loginFeedback('Não foi possível conectar ao Firebase. Verifique a conexão e recarregue.');
    return;
  }
  firebase.auth().languageCode = 'pt';
  firebase.auth().onAuthStateChanged(applyAuthSession);
  document.getElementById('login-reset').addEventListener('click', resetLoginPassword);

  // Bind Form Submits
  document.getElementById('login-form').addEventListener('submit', handleLogin);
  document.getElementById('user-form').addEventListener('submit', saveUserForm);
  document.getElementById('activity-form').addEventListener('submit', saveActivityForm);
});
