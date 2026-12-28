const { contextBridge, ipcRenderer } = require('electron')

const call = (name) => async (...args) => {
  const r = await ipcRenderer.invoke(name, ...args)
  if (r.error) throw new Error(r.error)
  return r.value
}
contextBridge.exposeInMainWorld('api', {
  ...Object.fromEntries(['state', 'add', 'toggle', 'asked', 'scan', 'save', 'remove', 'move', 'check', 'task', 'removeTask', 'refresh', 'preview', 'prefs', 'open', 'hide', 'link', 'unlink', 'record', 'price', 'removeRecord', 'rate', 'search'].map((n) => [n, call(n)])),
  onState: (f) => { ipcRenderer.on('state', (_, s) => f(s)) },
})
