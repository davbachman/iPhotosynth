// js-aruco2@2 exposes its modules through top-level `this`, which is
// undefined in ES modules. Adapt its two entry points for Vite and workers.
function arucoExports() {
  return {
    name: 'aruco-esm',
    enforce: 'pre',
    transform(code, id) {
      id = id.split('?')[0]
      if (id.endsWith('/js-aruco2/src/cv.js')) {
        return code.replace('this.CV = CV;', 'export default { CV };')
      }
      if (id.endsWith('/js-aruco2/src/aruco.js')) {
        return code
          .replace("var CV = this.CV || require('./cv').CV;", "import cv from './cv.js'; const CV = cv.CV;")
          .replace('this.AR = AR;', 'export default { AR };')
      }
    },
  }
}

export default {
  base: './',
  plugins: [arucoExports()],
  optimizeDeps: { exclude: ['js-aruco2', 'colmap-wasm'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 750 },
  worker: { format: 'es', plugins: () => [arucoExports()] },
}
