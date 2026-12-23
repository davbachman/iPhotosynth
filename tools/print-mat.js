// Vector PDF avoids browser print margins and preserves the physical tag spacing.
import { markers } from '../web/mat.js'
import { writeFile } from 'node:fs/promises'

const pt = (mm) => ((mm * 72) / 25.4).toFixed(5)
let content = 'q 1 0 0 1 306 416 cm\n'
for (const { x, y, size, bits } of markers) {
  content += `0 g ${pt(x - size / 2)} ${pt(y - size / 2)} ${pt(size)} ${pt(size)} re f 1 g\n`
  for (let i = 0; i < bits.length; i++)
    if (bits[i] === '1') {
      content += `${pt(x + (((i % 5) - 2.5) * size) / 7)} ${pt(y + ((1.5 - Math.floor(i / 5)) * size) / 7)} ${pt(size / 7)} ${pt(size / 7)} re f\n`
    }
}
content += `Q
BT /F1 14 Tf 51 735 Td (iPhotosynth     /     Scan mat) Tj ET
BT /F1 11 Tf 51 98 Td (Print at 100% on white paper. Check the line below measures 50 mm.) Tj ET
BT /F1 11 Tf 51 80 Td (Place the object in the center. Keep the sheet flat and use soft, even lighting.) Tj ET
0.5 w 51 48 m 51 58 l 51 53 m ${51 + Number(pt(50))} 53 l ${51 + Number(pt(50))} 48 m ${51 + Number(pt(50))} 58 l S
BT /F1 10 Tf 203 50 Td (50 mm) Tj ET
`
const objs = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
]
let pdf = '%PDF-1.4\n',
  offsets = ''
for (let i = 0; i < objs.length; i++) {
  offsets += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
  pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`
}
pdf += `xref\n0 6\n0000000000 65535 f \n${offsets}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`
await writeFile('public/scan-mat.pdf', pdf)
