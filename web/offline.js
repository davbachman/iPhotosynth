// Each Home Screen installation must check its own storage. An open tab
// in Safari can have a separate service worker and separate app data.
function checkFiles(worker) {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const timeout = setTimeout(() => finish(false), 45000)
    function finish(ready) {
      clearTimeout(timeout)
      port1.close()
      if (ready) resolve()
      else reject(Error('Scanner files unavailable'))
    }
    port1.onmessage = (event) => finish(event.data?.ready)
    worker.postMessage('check-offline', [port2])
  })
}

export function setupOffline() {
  const button = document.getElementById('offline')
  const field = document.getElementById('field')
  const retry = document.getElementById('retry-offline')
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone
  document.getElementById('install-guide').hidden = !!standalone
  document.querySelector('.local').hidden = true
  document.getElementById('close-field').onclick = () => field.close()
  button.hidden = false
  button.onclick = () => field.showModal()

  function display(state, label, detail) {
    button.dataset.state = state
    button.lastElementChild.textContent = label
    document.getElementById('offline-status').textContent = detail
    retry.hidden = state !== 'failed'
  }
  const sw = navigator.serviceWorker
  if (!sw) {
    display(
      'unsupported',
      'Online only',
      'Offline storage is unavailable. Open this link in a regular Safari window.',
    )
    return
  }
  let checking = false
  async function check() {
    if (checking) return
    checking = true
    if (button.dataset.state !== 'ready')
      display(
        'pending',
        'Saving app…',
        'Keep this window open while the scanner saves about 8 MB of app files.',
      )
    try {
      // An already installed app can verify its cache without registering
      // again, even on a cold launch with no network.
      if (!sw.controller || sw.controller.scriptURL !== new URL('./sw.js', document.baseURI).href) {
        const registration = await sw.register('./sw.js', { scope: './', updateViaCache: 'none' })
        await new Promise((resolve, reject) => {
          const installing = registration.installing
          const timer = setTimeout(() => done(false), 60000)
          function done(ok) {
            clearTimeout(timer)
            installing?.removeEventListener('statechange', changed)
            sw.removeEventListener('controllerchange', changed)
            if (ok) resolve()
            else reject(Error('Installation failed'))
          }
          function changed() {
            if (sw.controller?.scriptURL === new URL('./sw.js', document.baseURI).href) done(true)
            else if (installing?.state === 'redundant') done(false)
          }
          sw.addEventListener('controllerchange', changed)
          installing?.addEventListener('statechange', changed)
          changed()
        })
      }
      await checkFiles(sw.controller)
      display(
        'ready',
        'Offline ready',
        standalone
          ? 'All scanner files are on this device. You can open this app and build models without a connection.'
          : 'The scanner is saved in this browser. For reliable offline launches on iPhone, finish setup from the Home Screen.',
      )
    } catch {
      display(
        'failed',
        'Setup failed',
        'The scanner could not save all its files. Reconnect, check free space and try again before going offline.',
      )
    } finally {
      checking = false
    }
  }
  retry.onclick = check
  window.addEventListener('online', check)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
  check()
}
