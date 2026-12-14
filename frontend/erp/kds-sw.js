/* Service Worker KDS — notificações com tela apagada (Android/PWA). */
/* eslint-disable no-restricted-globals */
'use strict';

const CACHE_NOME = 'cds-kds-sw-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function parsePayload(event) {
  if (!event.data) {
    return {
      titulo: 'Novo pedido na cozinha',
      corpo: 'Há um novo pedido no KDS.',
      tag: 'kds-pedido',
      url: '/erp/',
      page: 'cozinha-kds'
    };
  }
  try {
    const data = event.data.json();
    return {
      titulo: data.titulo || 'Novo pedido na cozinha',
      corpo: data.corpo || 'Há um novo pedido no KDS.',
      tag: data.tag || (data.rodada_id != null ? `kds-rodada-${data.rodada_id}` : 'kds-pedido'),
      url: data.url || '/erp/',
      page: data.page || 'cozinha-kds',
      rodada_id: data.rodada_id,
      pedido_id: data.pedido_id,
      tipo: data.tipo || 'NOVO_PEDIDO_KDS'
    };
  } catch (_e) {
    const texto = event.data.text && event.data.text();
    return {
      titulo: 'Novo pedido na cozinha',
      corpo: texto || 'Há um novo pedido no KDS.',
      tag: 'kds-pedido',
      url: '/erp/',
      page: 'cozinha-kds'
    };
  }
}

self.addEventListener('push', (event) => {
  const info = parsePayload(event);
  const opcoes = {
    body: info.corpo,
    tag: info.tag,
    renotify: true,
    requireInteraction: true,
    vibrate: [300, 120, 300, 120, 500],
    data: {
      url: info.url,
      page: info.page,
      rodada_id: info.rodada_id,
      pedido_id: info.pedido_id,
      tipo: info.tipo,
      tag: info.tag
    }
  };
  event.waitUntil(
    self.registration.showNotification(info.titulo, opcoes).then(() => {
      return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientes) => {
        clientes.forEach((cliente) => {
          try {
            cliente.postMessage({
              tipo: 'KDS_PUSH_RECEBIDO',
              tag: info.tag,
              rodada_id: info.rodada_id,
              pedido_id: info.pedido_id
            });
          } catch (_e) { /* ignore */ }
        });
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const destino = data.url || '/erp/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientes) => {
      for (const cliente of clientes) {
        if (cliente.url && cliente.url.indexOf('/erp') !== -1 && 'focus' in cliente) {
          cliente.postMessage({
            tipo: 'KDS_ABRIR_PAINEL',
            page: data.page || 'cozinha-kds',
            tag: data.tag,
            rodada_id: data.rodada_id
          });
          return cliente.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(destino);
      }
      return undefined;
    })
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.tipo === 'KDS_MOSTRAR_LOCAL') {
    const titulo = data.titulo || 'Novo pedido na cozinha';
    const tag = data.tag || 'kds-local';
    event.waitUntil(self.registration.showNotification(titulo, {
      body: data.corpo || 'Há um novo pedido no KDS.',
      tag,
      renotify: true,
      requireInteraction: true,
      vibrate: [300, 120, 300],
      data: {
        url: data.url || '/erp/',
        page: data.page || 'cozinha-kds',
        tag,
        rodada_id: data.rodada_id
      }
    }));
  }
});
