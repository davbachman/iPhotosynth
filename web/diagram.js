import { matSVG } from './mat.js'

// Side view of the camera path and a small object, drawn in the same projection.
export function diagram(mat, free = false) {
  const sheet = matSVG().replace('190mm', '190').replace('190mm', '190')
  return `<svg viewBox="0 0 330 142" fill="none" role="presentation" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <marker id="arrow" markerWidth="7" markerHeight="7" refX="5" refY="3.5" orient="auto"><path fill="#e65e28" d="M0 0 7 3.5 0 7 2 3.5Z"/></marker>
      <linearGradient id="light"><stop stop-color="#f6ad7e"/><stop offset="1" stop-color="#ef793d"/></linearGradient>
    </defs>
    ${
      free
        ? `
      <ellipse cx="170" cy="95" rx="76" ry="11" fill="#e4e9dc"/>
      <path d="M170 96Q174 73 169 55" stroke="#588358" stroke-width="4"/>
      <path d="M171 87Q145 89 136 70Q163 69 171 87M171 78Q179 58 204 61Q198 81 171 78" fill="#7baa6a"/>
      <path d="M61 51C93 10 276 18 291 66c16 54-167 78-230 35" stroke="#e65e28" stroke-width="1.6" stroke-dasharray="4 5" stroke-linecap="round" marker-end="url(#arrow)"/>
      <path d="M143 44Q139 22 157 26Q174 11 183 26Q203 21 201 45Z" fill="#e66a32"/>
      <ellipse cx="171" cy="42" rx="17" ry="9" fill="#ffbd55"/>
      <path d="M170 60Q145 60 135 33Q158 28 173 46Q185 32 205 34Q196 62 170 60" fill="url(#light)" stroke="#ec7c42"/>
    `
        : mat
          ? `
      <path d="m168 32 99 39-99 40-99-40Z" fill="#26251e" opacity=".09" transform="translate(0 4)"/>
      <path d="m168 32 99 39-99 40-99-40Z" fill="white" stroke="#a6a6a2"/>
      <g transform="matrix(.5 .2 -.5 .2 168 33)" opacity=".78">${sheet}</g>
      <path d="M61 51C93 10 276 18 291 66c16 54-167 78-230 35" stroke="#e65e28" stroke-width="1.6" stroke-dasharray="4 5" stroke-linecap="round" marker-end="url(#arrow)"/>
    `
          : `
      <path fill="#d5d5d0" stroke="#8d908c" d="M93 73v10a79 27 0 0 0 158 0V73Z"/>
      <ellipse cx="172" cy="73" rx="79" ry="27" fill="white" stroke="#989b96"/>
      <path d="M105 43C172 5 285 34 270 81c-9 34-110 55-168 25" stroke="#e65e28" stroke-width="1.6" stroke-dasharray="4 5" marker-end="url(#arrow)"/>
      <path d="M51 77v19m0-4-14 25m14-25 14 25m-14-25v30" stroke="#636361" stroke-width="3"/>
    `
    }
    ${
      free
        ? ''
        : `<ellipse cx="172" cy="73" rx="30" ry="8" fill="#48443d" opacity=".12"/>
    <path d="M149 67V39l22-10 22 10v28l-22 10Z" fill="url(#light)"/>
    <path d="M171 49v28l22-10V39Z" fill="#c54b1c"/><path d="M149 39l22-10 22 10-22 10Z" fill="#ffbd97"/>
    `
    }
    <g transform="translate(51 ${mat ? 69 : 58}) rotate(${mat ? -16 : 0})">
      <path d="M0 -21 97 -35v48L0 21Z" fill="#e65e28" opacity=".11"/>
      <path d="M10 -20 92 -34M11 20l81-8" stroke="#ee9568" stroke-dasharray="3 4"/>
      <rect x="-13" y="-24" width="27" height="49" rx="5" fill="#7a7c7b"/>
      <rect x="-15" y="-25" width="26" height="48" rx="5" fill="#363937"/>
      <rect x="-12.5" y="-22.5" width="21" height="43" rx="3" fill="#fff"/>
      <path d="M-9 -3 -2 -6 5 -3V5L-2 8 -9 5Z" fill="#f17e48"/><path d="M-2 0v8l7-3v-8Z" fill="#cb5020"/>
      <circle cy="15" cx="-2" r="2.5" stroke="#363937"/><path d="M-5-21h6" stroke="#363937" stroke-linecap="round" stroke-width="2"/>
    </g>
  </svg>`
}
