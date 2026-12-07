// Sandboxed preload for the setup window only. It exposes one function that forwards allowlisted channels;
// the main process validates the channel, the sender and the payload again. Keep this list equal to src/ipc.js.
const { contextBridge, ipcRenderer } = require('electron');

const channels = ['wizard:state', 'wizard:language', 'wizard:hub', 'wizard:enroll', 'wizard:doctor', 'wizard:key', 'wizard:schedule', 'wizard:terms', 'wizard:probe', 'wizard:goto', 'wizard:finish', 'settings:login-item', 'settings:open-logs'];

contextBridge.exposeInMainWorld('offpeak', {
  call(channel, payload) {
    if (!channels.includes(channel)) return Promise.reject(new Error('Unknown channel'));
    return ipcRenderer.invoke('offpeak', channel, payload ?? {});
  },
});
