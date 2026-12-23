const decodeError = 'This video could not be decoded. Try a shorter recording or an H.264 MP4.'

function checkCanceled(signal) {
  if (signal?.aborted) throw new DOMException('Scan canceled', 'AbortError')
}

// A seek can finish before the decoder has a drawable frame. Wait for both,
// and release every listener when a clip fails or the user cancels.
function waitForVideo(video, signal, ready) {
  const events = ['loadedmetadata', 'loadeddata', 'durationchange', 'seeked', 'canplay', 'error']
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error(decodeError)), 15000)
    function finish(error) {
      clearTimeout(timer)
      for (const name of events) video.removeEventListener(name, check)
      signal?.removeEventListener('abort', check)
      if (error) reject(error)
      else resolve()
    }
    function check() {
      if (signal?.aborted) finish(new DOMException('Scan canceled', 'AbortError'))
      else if (video.error) finish(new Error(decodeError))
      else if (ready()) finish()
    }
    for (const name of events) video.addEventListener(name, check)
    signal?.addEventListener('abort', check)
    check()
  })
}

export async function sampleClip(file, { signal, onFrame, samples }) {
  checkCanceled(signal)
  if (!file?.size) throw new Error('The recording is empty. Record a new video around the object.')

  // Keep the recording local and paused. The browser can read a large file
  // through its blob URL without loading all the video bytes into JS memory.
  const video = document.createElement('video')
  video.playsInline = true
  video.muted = true
  video.preload = 'auto'
  const url = URL.createObjectURL(file)
  try {
    video.src = url
    video.load()
    await waitForVideo(video, signal, () => video.readyState >= 1)
    if (!video.videoWidth || !video.videoHeight) throw new Error(decodeError)
    if (video.duration === Infinity) {
      // Some MediaRecorder files have no duration header. Seek past the end
      // once to let the decoder locate the last frame of the local file.
      video.currentTime = 1e7
      await waitForVideo(video, signal, () => !video.seeking && Number.isFinite(video.duration))
    }
    const duration = video.duration
    if (!Number.isFinite(duration) || duration <= 0) throw new Error(decodeError)

    // Sample bin centers to avoid seeking to either endpoint. Await each
    // analysis before the next seek so only one decoded candidate is in use.
    const count = samples ?? Math.min(120, Math.ceil(duration * 4))
    for (let i = 0; i < count; i++) {
      const seconds = ((i + 0.5) * duration) / count
      video.currentTime = seconds
      await waitForVideo(video, signal, () => !video.seeking && video.readyState >= 2)
      checkCanceled(signal)
      const stop = await onFrame(video, seconds, duration)
      checkCanceled(signal)
      if (stop === true) break
    }
  } finally {
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}
