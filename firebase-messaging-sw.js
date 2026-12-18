// Firebase Cloud Messaging Service Worker (Background Push Notifications)
importScripts('https://www.gstatic.com/firebasejs/9.6.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.6.1/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: "AIzaSyAGv6HsPs35R4mUXPqhpLkizy1dNRpkkuU",
  authDomain: "rotas-de-inspecao.firebaseapp.com",
  projectId: "rotas-de-inspecao",
  storageBucket: "rotas-de-inspecao.firebasestorage.app",
  messagingSenderId: "917565341973",
  appId: "1:917565341973:web:326999b01b419b031c291c"
};

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();

// The PWA cache and Firebase Messaging share this single service worker.
// Registering separate workers for the same scope causes one to replace the
// other, disabling either offline caching or background notifications.
const CACHE_NAME = 'rota-inspecao-v13';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './firebase-messaging-sw.js',
  './sw.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.map(key => key !== CACHE_NAME ? caches.delete(key) : undefined)
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then(cachedResponse => cachedResponse || fetch(event.request))
  );
});

// Handle background messages when app is closed or in background
messaging.onBackgroundMessage((payload) => {
  console.log('[firebase-messaging-sw.js] Mensagem recebida em segundo plano:', payload);

  // Se o payload já possui objeto 'notification', o próprio Chrome/FCM exibe a notificação automaticamente.
  // Só chamamos showNotification manualmente se for uma mensagem do tipo 'data' sem objeto 'notification'.
  if (!payload.notification) {
    const title = (payload.data && payload.data.title) || '⚠️ Inspeção Pendente';
    const options = {
      body: (payload.data && payload.data.body) || 'Você possui inspeções de manutenção pendentes.',
      icon: './icon.svg',
      badge: './icon.svg',
      tag: 'inspecao-diaria',
      data: payload.data || {}
    };

    self.registration.showNotification(title, options);
  }
});

// Click notification to focus/open the PWA app window
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow('./');
      }
    })
  );
});
