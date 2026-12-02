// Builds real downloadable files in the browser, with no extra packages:
// pdf, docx, xlsx, pptx and zip, plus any plain-text format. Everything is
// generated from the text the AI wrote, so the server does no extra work and
// it all runs on the free Render plan.
//
// Office files are ZIP containers of XML, so one small ZIP writer (no
// compression) is the base for docx, xlsx, pptx and zip. PDF pages are drawn
// on a canvas and stored as images; that keeps Hindi and every other script
// correct, at the cost of text that cannot be selected.

const enc = new TextEncoder()

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0)
  const out = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

function toBlob(bytes: Uint8Array, type: string): Blob {
  return new Blob([bytes as unknown as BlobPart], { type })
}

// ── ZIP ─────────────────────────────────────────────────────────────────────

let crcTable: Uint32Array | null = null

function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipEntry {
  name: string
  data: Uint8Array
}

export function zipBytes(entries: ZipEntry[]): Uint8Array {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const now = new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()

  for (const e of entries) {
    const name = enc.encode(e.name)
    const crc = crc32(e.data)
    const size = e.data.length

    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true) // file names are UTF-8
    lv.setUint16(8, 0, true) // stored, no compression
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, 0, true)
    local.set(name, 30)
    parts.push(local, e.data)

    const cd = new Uint8Array(46 + name.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, name.length, true)
    cd.set(name, 46)
    cv.setUint32(42, offset, true)
    central.push(cd)

    offset += local.length + size
  }

  const cdSize = central.reduce((s, c) => s + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  return concat([...parts, ...central, end])
}

export function zipTextFiles(files: { name: string; content: string }[]): Blob {
  return toBlob(zipBytes(files.map(f => ({ name: f.name, data: enc.encode(f.content) }))), 'application/zip')
}

// ── helpers ─────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // XML 1.0 cannot carry control characters; drop them.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

function xmlFile(name: string, body: string): ZipEntry {
  return { name, data: enc.encode(XML_HEAD + body) }
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'para'; text: string }
  | { kind: 'bullet'; text: string; indent: number }
  | { kind: 'number'; text: string; n: string }
  | { kind: 'code'; text: string }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'rule' }

/** Parse the simple markdown the AI writes: #, bullets, numbers, tables, code. */
export function parseDoc(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) out.push({ kind: 'para', text: para.join(' ') })
    para = []
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const t = line.trim()
    if (!t) {
      flush()
      i++
      continue
    }
    if (/^(`{3,}|~{3,})/.test(t)) {
      flush()
      const code: string[] = []
      i++
      while (i < lines.length && !/^(`{3,}|~{3,})\s*$/.test(lines[i].trim())) code.push(lines[i++])
      i++
      out.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(t)
    if (h) {
      flush()
      out.push({ kind: 'heading', level: h[1].length, text: h[2] })
      i++
      continue
    }
    if (/^([-*_])\1{2,}$/.test(t)) {
      flush()
      out.push({ kind: 'rule' })
      i++
      continue
    }
    if (t.startsWith('|')) {
      flush()
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
        if (!cells.every(c => /^:?-{2,}:?$/.test(c))) rows.push(cells)
        i++
      }
      out.push({ kind: 'table', rows })
      continue
    }
    const b = /^(\s*)[-*•]\s+(.*)$/.exec(line)
    if (b) {
      flush()
      out.push({ kind: 'bullet', text: b[2], indent: Math.min(3, Math.floor(b[1].length / 2)) })
      i++
      continue
    }
    const n = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    if (n) {
      flush()
      out.push({ kind: 'number', text: n[2], n: n[1] })
      i++
      continue
    }
    para.push(t)
    i++
  }
  flush()
  return out
}

/** Split text into runs; **bold** becomes a bold run, other markup is removed. */
function runs(text: string): { text: string; bold: boolean }[] {
  const clean = text.replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)').replace(/(?<![*])\*(?![*\s])([^*]+)\*(?![*])/g, '$1')
  const out: { text: string; bold: boolean }[] = []
  const parts = clean.split(/\*\*/)
  parts.forEach((p, i) => {
    if (p) out.push({ text: p, bold: i % 2 === 1 })
  })
  return out.length ? out : [{ text: '', bold: false }]
}

function plain(text: string): string {
  return runs(text).map(r => r.text).join('')
}

// ── DOCX ────────────────────────────────────────────────────────────────────

const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

function wRuns(text: string, extra = ''): string {
  return runs(text)
    .map(r => `<w:r><w:rPr>${r.bold ? '<w:b/>' : ''}${extra}</w:rPr><w:t xml:space="preserve">${esc(r.text)}</w:t></w:r>`)
    .join('')
}

function docxBody(blocks: Block[]): string {
  const parts: string[] = []
  for (const b of blocks) {
    if (b.kind === 'heading') {
      parts.push(`<w:p><w:pPr><w:pStyle w:val="Heading${Math.min(3, b.level)}"/></w:pPr>${wRuns(plain(b.text))}</w:p>`)
    } else if (b.kind === 'para') {
      parts.push(`<w:p><w:pPr><w:spacing w:after="140"/></w:pPr>${wRuns(b.text)}</w:p>`)
    } else if (b.kind === 'bullet') {
      parts.push(`<w:p><w:pPr><w:spacing w:after="60"/><w:ind w:left="${360 + b.indent * 360}" w:hanging="240"/></w:pPr>${wRuns('• ' + b.text)}</w:p>`)
    } else if (b.kind === 'number') {
      parts.push(`<w:p><w:pPr><w:spacing w:after="60"/><w:ind w:left="480" w:hanging="360"/></w:pPr>${wRuns(`${b.n}. ${b.text}`)}</w:p>`)
    } else if (b.kind === 'code') {
      for (const l of b.text.split('\n')) {
        parts.push(`<w:p><w:pPr><w:spacing w:after="0"/><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`)
      }
      parts.push('<w:p/>')
    } else if (b.kind === 'rule') {
      parts.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr></w:pPr></w:p>')
    } else if (b.kind === 'table') {
      const cols = Math.max(1, ...b.rows.map(r => r.length))
      const width = Math.floor(9000 / cols)
      const rows = b.rows
        .map((r, ri) => {
          const cells = Array.from({ length: cols }, (_, ci) => {
            const txt = plain(r[ci] ?? '')
            return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${ri === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${wRuns(txt, ri === 0 ? '<w:b/>' : '')}</w:p></w:tc>`
          }).join('')
          return `<w:tr>${cells}</w:tr>`
        })
        .join('')
      const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`)
        .join('')
      parts.push(`<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`)
      parts.push('<w:p/>')
    }
  }
  if (!parts.length) parts.push('<w:p/>')
  return parts.join('')
}

export function buildDocx(content: string): Blob {
  const blocks = parseDoc(content)
  const heading = (id: string, name: string, size: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`
  const entries: ZipEntry[] = [
    xmlFile('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'),
    xmlFile('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    xmlFile('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    xmlFile('word/styles.xml', `<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Nirmala UI"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading('Heading1', 'heading 1', 40)}${heading('Heading2', 'heading 2', 32)}${heading('Heading3', 'heading 3', 26)}</w:styles>`),
    xmlFile('word/document.xml', `<w:document ${W_NS}><w:body>${docxBody(blocks)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`),
  ]
  return toBlob(zipBytes(entries), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
}

// ── XLSX ────────────────────────────────────────────────────────────────────

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/\r\n?/g, '\n')
  // Tab-separated when there are tabs and no commas on the first line.
  const first = src.split('\n', 1)[0] ?? ''
  const sep = first.includes('\t') && !first.includes(',') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ','
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter(r => r.some(c => c.trim() !== ''))
}

function colName(i: number): string {
  let s = ''
  let n = i + 1
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

export function buildXlsx(content: string): Blob {
  // Split into sheets by "## Sheet: Name" headings.
  const sheetsRaw: { name: string; text: string }[] = []
  let name = 'Sheet1'
  let buf: string[] = []
  let started = false
  for (const l of content.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^#{1,3}\s*sheet\s*:?\s*(.+)$/i.exec(l.trim())
    if (m) {
      if (started || buf.some(x => x.trim())) sheetsRaw.push({ name, text: buf.join('\n') })
      name = m[1].trim()
      buf = []
      started = true
      continue
    }
    buf.push(l)
  }
  if (buf.some(x => x.trim()) || sheetsRaw.length === 0) sheetsRaw.push({ name, text: buf.join('\n') })

  const used = new Set<string>()
  const sheets = sheetsRaw.map((s, i) => {
    let n = s.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`
    while (used.has(n.toLowerCase())) n = `${n.slice(0, 28)}_${i + 1}`
    used.add(n.toLowerCase())
    const asTable = s.text.split('\n').some(l => l.trim().startsWith('|'))
    const rows = asTable
      ? (parseDoc(s.text).find(b => b.kind === 'table') as { rows: string[][] } | undefined)?.rows ?? []
      : parseCsv(s.text)
    return { name: n, rows }
  })

  const sheetXml = (rows: string[][]) => {
    const maxCols = Math.max(1, ...rows.map(r => r.length))
    const widths = Array.from({ length: maxCols }, (_, c) =>
      Math.min(60, Math.max(8, ...rows.map(r => (r[c] ?? '').length + 2))),
    )
    const cols = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    const body = rows
      .map((r, ri) => {
        const cells = r
          .map((raw, ci) => {
            const ref = `${colName(ci)}${ri + 1}`
            const v = raw.trim()
            const isNum = ri > 0 && v !== '' && /^-?\d+(\.\d+)?$/.test(v) && !/^0\d/.test(v)
            const s = ri === 0 ? ' s="1"' : ''
            if (isNum) return `<c r="${ref}"${s}><v>${v}</v></c>`
            return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(raw)}</t></is></c>`
          })
          .join('')
        return `<row r="${ri + 1}">${cells}</row>`
      })
      .join('')
    return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${rows.length ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${body}</sheetData></worksheet>`
  }

  const entries: ZipEntry[] = [
    xmlFile('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    xmlFile('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    xmlFile('xl/workbook.xml', `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    xmlFile('xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    xmlFile('xl/styles.xml', '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
    ...sheets.map((s, i) => xmlFile(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows))),
  ]
  return toBlob(zipBytes(entries), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
}

// ── PPTX ────────────────────────────────────────────────────────────────────

interface Slide {
  title: string
  lines: { text: string; bullet: boolean }[]
}

/** Slides are separated by a line with "---"; the first "# heading" is the title. */
export function parseSlides(content: string): Slide[] {
  const chunks = content.replace(/\r\n?/g, '\n').split(/\n\s*---+\s*\n/)
  const slides: Slide[] = []
  for (const chunk of chunks) {
    const lines = chunk.split('\n').map(l => l.replace(/\s+$/, '')).filter(l => l.trim())
    if (!lines.length) continue
    let title = ''
    const body: Slide['lines'] = []
    for (const l of lines) {
      const h = /^#{1,3}\s+(.*)$/.exec(l.trim())
      if (h && !title) {
        title = plain(h[1])
        continue
      }
      const b = /^\s*[-*•]\s+(.*)$/.exec(l)
      const n = /^\s*\d+[.)]\s+(.*)$/.exec(l)
      if (b) body.push({ text: plain(b[1]), bullet: true })
      else if (n) body.push({ text: plain(n[1]), bullet: true })
      else body.push({ text: plain(l.trim().replace(/^#{1,6}\s+/, '')), bullet: false })
    }
    slides.push({ title: title || (body.shift()?.text ?? ''), lines: body })
  }
  return slides.length ? slides : [{ title: '', lines: [] }]
}

const P_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const EMU_W = 12192000
const EMU_H = 6858000

function slideXml(s: Slide, index: number): string {
  const titleBox = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="365760"/><a:ext cx="10972800" cy="1005840"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${index === 0 && !s.lines.length ? 4800 : 3600}" b="1"><a:solidFill><a:srgbClr val="111111"/></a:solidFill></a:rPr><a:t>${esc(s.title)}</a:t></a:r></a:p></p:txBody></p:sp>`
  const count = s.lines.length
  const size = count > 9 ? 1600 : count > 6 ? 1800 : 2200
  const paras = s.lines
    .map(l =>
      l.bullet
        ? `<a:p><a:pPr marL="342900" indent="-285750"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/></a:pPr><a:r><a:rPr lang="en-US" sz="${size}"><a:solidFill><a:srgbClr val="333333"/></a:solidFill></a:rPr><a:t>${esc(l.text)}</a:t></a:r></a:p>`
        : `<a:p><a:pPr marL="0" indent="0"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buNone/></a:pPr><a:r><a:rPr lang="en-US" sz="${size}"><a:solidFill><a:srgbClr val="333333"/></a:solidFill></a:rPr><a:t>${esc(l.text)}</a:t></a:r></a:p>`,
    )
    .join('')
  const bodyBox = count
    ? `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="1554480"/><a:ext cx="10972800" cy="4572000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`
    : ''
  return `<p:sld ${P_NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${titleBox}${bodyBox}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
}

const THEME_XML = '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="059669"/></a:accent2><a:accent3><a:srgbClr val="D97706"/></a:accent3><a:accent4><a:srgbClr val="DC2626"/></a:accent4><a:accent5><a:srgbClr val="7C3AED"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'

export function buildPptx(content: string): Blob {
  const slides = parseSlides(content)
  const grp = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
  const rel = (id: string, type: string, target: string) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`
  const rels = (inner: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`

  const entries: ZipEntry[] = [
    xmlFile('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`),
    xmlFile('_rels/.rels', rels(rel('rId1', 'officeDocument', 'ppt/presentation.xml'))),
    xmlFile('ppt/presentation.xml', `<p:presentation ${P_NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${EMU_W}" cy="${EMU_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`),
    xmlFile('ppt/_rels/presentation.xml.rels', rels(rel('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml') + slides.map((_, i) => rel(`rId${i + 2}`, 'slide', `slides/slide${i + 1}.xml`)).join('') + rel(`rId${slides.length + 2}`, 'theme', 'theme/theme1.xml'))),
    xmlFile('ppt/slideMasters/slideMaster1.xml', `<p:sldMaster ${P_NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${grp}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`),
    xmlFile('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels(rel('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml') + rel('rId2', 'theme', '../theme/theme1.xml'))),
    xmlFile('ppt/slideLayouts/slideLayout1.xml', `<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${grp}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`),
    xmlFile('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels(rel('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml'))),
    xmlFile('ppt/theme/theme1.xml', THEME_XML),
    ...slides.flatMap((s, i) => [
      xmlFile(`ppt/slides/slide${i + 1}.xml`, slideXml(s, i)),
      xmlFile(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(rel('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'))),
    ]),
  ]
  return toBlob(zipBytes(entries), 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
}

// ── PDF ─────────────────────────────────────────────────────────────────────

const PAGE_W = 595 // A4 in points
const PAGE_H = 842
const SCALE = 2 // canvas pixels per point

interface PdfLine {
  text: string
  font: string
  size: number
  color: string
  x: number
  gapBefore: number
  shade?: boolean
  rule?: boolean
}

export async function buildPdf(content: string): Promise<Blob> {
  const blocks = parseDoc(content)
  const margin = 54
  const maxW = PAGE_W - margin * 2
  const SANS = '"Segoe UI", "Noto Sans", "Noto Sans Devanagari", "Nirmala UI", Arial, Helvetica, sans-serif'
  const MONO = 'Consolas, "Courier New", monospace'

  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) throw new Error('Canvas is not available in this browser.')

  const wrap = (text: string, font: string, width: number): string[] => {
    measure.font = font
    const words = text.split(/(\s+)/)
    const out: string[] = []
    let line = ''
    for (const w of words) {
      const next = line + w
      if (measure.measureText(next).width > width && line.trim()) {
        out.push(line.trimEnd())
        line = w.trimStart()
      } else line = next
      // A single very long word: break it by characters.
      while (measure.measureText(line).width > width && line.length > 1) {
        let cut = line.length - 1
        while (cut > 1 && measure.measureText(line.slice(0, cut)).width > width) cut--
        out.push(line.slice(0, cut))
        line = line.slice(cut)
      }
    }
    if (line.trim() || !out.length) out.push(line.trimEnd())
    return out
  }

  const lines: PdfLine[] = []
  const push = (text: string, o: Partial<PdfLine> & { size: number; font: string }) =>
    lines.push({ text, color: '#1a1a1a', x: 0, gapBefore: 0, ...o })

  for (const b of blocks) {
    if (b.kind === 'heading') {
      const size = b.level === 1 ? 24 : b.level === 2 ? 18 : 14.5
      const font = `700 ${size}px ${SANS}`
      wrap(plain(b.text), font, maxW).forEach((t, i) => push(t, { size, font, gapBefore: i === 0 ? size * 0.9 : 3 }))
    } else if (b.kind === 'para') {
      const font = `400 11.5px ${SANS}`
      wrap(plain(b.text), font, maxW).forEach((t, i) => push(t, { size: 11.5, font, gapBefore: i === 0 ? 7 : 2.5 }))
    } else if (b.kind === 'bullet' || b.kind === 'number') {
      const font = `400 11.5px ${SANS}`
      const indent = 16 + (b.kind === 'bullet' ? b.indent * 14 : 0)
      const mark = b.kind === 'bullet' ? '•' : `${b.n}.`
      wrap(plain(b.text), font, maxW - indent).forEach((t, i) =>
        push(i === 0 ? `${mark} ${t}` : t, { size: 11.5, font, x: i === 0 ? indent - 14 : indent, gapBefore: i === 0 ? 3.5 : 2.5 }),
      )
    } else if (b.kind === 'code') {
      const font = `400 10px ${MONO}`
      b.text.split('\n').forEach((l, i) => {
        wrap(l || ' ', font, maxW - 12).forEach((t, k) => push(t, { size: 10, font, x: 6, gapBefore: i === 0 && k === 0 ? 7 : 1, shade: true }))
      })
    } else if (b.kind === 'rule') {
      push('', { size: 6, font: `400 6px ${SANS}`, gapBefore: 6, rule: true })
    } else if (b.kind === 'table') {
      const cols = Math.max(1, ...b.rows.map(r => r.length))
      const colW = maxW / cols
      b.rows.forEach((r, ri) => {
        const font = `${ri === 0 ? 700 : 400} 10.5px ${SANS}`
        const cells = Array.from({ length: cols }, (_, ci) => wrap(plain(r[ci] ?? ''), font, colW - 8))
        const height = Math.max(...cells.map(c => c.length))
        for (let li = 0; li < height; li++) {
          // One PdfLine per cell row; the x offset places each column.
          cells.forEach((c, ci) => {
            if (c[li] !== undefined) push(c[li], { size: 10.5, font, x: ci * colW + 2, gapBefore: ci === 0 ? (li === 0 ? 4 : 1.5) : -1, shade: ri === 0 })
          })
        }
      })
    }
  }

  // Lay out onto pages, then draw each page onto a canvas and store it as JPEG.
  const pages: PdfLine[][] = [[]]
  let y = margin
  const lineGap = (l: PdfLine) => l.size * 1.3
  let rowStartY = y
  for (const l of lines) {
    const sameRow = l.gapBefore === -1
    const h = lineGap(l)
    if (!sameRow) {
      const top = y + l.gapBefore
      if (top + h > PAGE_H - margin && pages[pages.length - 1].length) {
        pages.push([])
        y = margin
      }
      rowStartY = y + (pages[pages.length - 1].length ? l.gapBefore : 0)
      y = rowStartY + h
      pages[pages.length - 1].push({ ...l, gapBefore: rowStartY })
    } else {
      pages[pages.length - 1].push({ ...l, gapBefore: rowStartY })
    }
  }

  const jpegs: Uint8Array[] = []
  for (const pageLines of pages) {
    const canvas = document.createElement('canvas')
    canvas.width = PAGE_W * SCALE
    canvas.height = PAGE_H * SCALE
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas is not available in this browser.')
    ctx.scale(SCALE, SCALE)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, PAGE_W, PAGE_H)
    ctx.textBaseline = 'top'
    for (const l of pageLines) {
      const top = l.gapBefore
      if (l.shade) {
        ctx.fillStyle = '#f1f1f1'
        ctx.fillRect(margin + (l.x > 0 ? l.x - 2 : 0), top - 1, l.x === 6 ? maxW : maxW / 3, l.size * 1.3)
      }
      if (l.rule) {
        ctx.fillStyle = '#bdbdbd'
        ctx.fillRect(margin, top + 2, maxW, 1)
        continue
      }
      ctx.fillStyle = l.color
      ctx.font = l.font
      ctx.fillText(l.text, margin + l.x, top)
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86)
    const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    jpegs.push(bytes)
  }

  // Assemble the PDF file: catalog, page tree, then page + content + image per page.
  const objects: Uint8Array[] = []
  const text = (s: string) => enc.encode(s)
  const n = jpegs.length
  const kids = jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')
  objects.push(text('<< /Type /Catalog /Pages 2 0 R >>'))
  objects.push(text(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`))
  jpegs.forEach((jpg, i) => {
    const pageId = 3 + i * 3
    const contentId = pageId + 1
    const imageId = pageId + 2
    objects.push(text(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`))
    const stream = `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q`
    objects.push(text(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`))
    objects.push(
      concat([
        text(`<< /Type /XObject /Subtype /Image /Width ${PAGE_W * SCALE} /Height ${PAGE_H * SCALE} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`),
        jpg,
        text('\nendstream'),
      ]),
    )
  })

  const chunks: Uint8Array[] = [text('%PDF-1.4\n%âãÏÓ\n')]
  const offsets: number[] = []
  let pos = chunks[0].length
  objects.forEach((o, i) => {
    offsets.push(pos)
    const head = text(`${i + 1} 0 obj\n`)
    const tail = text('\nendobj\n')
    chunks.push(head, o, tail)
    pos += head.length + o.length + tail.length
  })
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`)].join('')
  chunks.push(text(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`))
  return toBlob(concat(chunks), 'application/pdf')
}

// ── entry points ────────────────────────────────────────────────────────────

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
  html: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  json: 'application/json',
  csv: 'text/csv',
  svg: 'image/svg+xml',
  xml: 'application/xml',
  md: 'text/markdown',
}

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase()
}

export type FileKind = 'pdf' | 'word' | 'excel' | 'powerpoint' | 'zip' | 'code' | 'text'

export function fileKind(name: string): FileKind {
  const e = extOf(name)
  if (e === 'pdf') return 'pdf'
  if (e === 'docx' || e === 'doc') return 'word'
  if (e === 'xlsx' || e === 'xls' || e === 'csv') return 'excel'
  if (e === 'pptx') return 'powerpoint'
  if (e === 'zip') return 'zip'
  if (['js', 'ts', 'tsx', 'jsx', 'py', 'html', 'css', 'json', 'java', 'c', 'cpp', 'go', 'rs', 'php', 'sh', 'sql', 'xml', 'svg', 'yml', 'yaml'].includes(e)) return 'code'
  return 'text'
}

/** Sections for a zip: lines like "=== folder/file.txt ===" start a new file. */
export function parseZipSpec(content: string): { name: string; content: string }[] {
  const files: { name: string; content: string }[] = []
  let cur: { name: string; lines: string[] } | null = null
  for (const l of content.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^\s*={3,}\s*(.+?)\s*={3,}\s*$/.exec(l)
    if (m) {
      if (cur) files.push({ name: cur.name, content: cur.lines.join('\n').replace(/\n+$/, '\n') })
      cur = { name: m[1].replace(/^[/\\]+/, '').replace(/\.\.+[/\\]/g, ''), lines: [] }
    } else if (cur) cur.lines.push(l)
  }
  if (cur) files.push({ name: cur.name, content: cur.lines.join('\n').replace(/\n+$/, '\n') })
  return files.length ? files : [{ name: 'file.txt', content }]
}

export async function buildFile(name: string, content: string): Promise<Blob> {
  const e = extOf(name)
  switch (e) {
    case 'pdf':
      return buildPdf(content)
    case 'docx':
      return buildDocx(content)
    case 'xlsx':
      return buildXlsx(content)
    case 'pptx':
      return buildPptx(content)
    case 'zip':
      return zipTextFiles(parseZipSpec(content))
    case 'csv':
      return new Blob(['﻿', content], { type: 'text/csv;charset=utf-8' })
    default:
      return new Blob([content], { type: `${MIME[e] ?? 'text/plain'};charset=utf-8` })
  }
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export function downloadText(name: string, content: string): void {
  const e = extOf(name)
  downloadBlob(name, new Blob([content], { type: `${MIME[e] ?? 'text/plain'};charset=utf-8` }))
}

export function approxSize(content: string): string {
  const bytes = enc.encode(content).length
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`
}
