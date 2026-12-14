/* ЗРАЗОК — імпорт і експорт форматів (DOCX, XLSX, ODT, RTF, TXT, CSV, HTML, MD). Без інтернету. */
(function (g) {
  'use strict';
  const { zipWrite, zipRead } = g.ZipLite;
  const dec = new TextDecoder();

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ---------- Санітизація HTML ---------- */
  const ALLOWED = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'H1', 'H2', 'H3', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'SPAN']);
  function sanitizeHtml(html) {
    const doc = new DOMParser().parseFromString('<div id="r">' + html + '</div>', 'text/html');
    const root = doc.getElementById('r');
    root.querySelectorAll('script,style,iframe,object,embed,link,meta,img,svg,video,audio,form,input,button,textarea,select').forEach((n) => n.remove());
    const walk = (el) => {
      [...el.children].forEach((c) => {
        walk(c);
        const tag = c.tagName.toUpperCase();
        if (!ALLOWED.has(tag)) {
          if (['H4', 'H5', 'H6'].includes(tag)) { const h = doc.createElement('h3'); h.innerHTML = c.innerHTML; c.replaceWith(h); return; }
          if (['SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'BLOCKQUOTE', 'PRE', 'ADDRESS', 'CENTER'].includes(tag)) {
            const d = doc.createElement('div'); d.innerHTML = c.innerHTML; if (tag === 'CENTER') d.style.textAlign = 'center'; c.replaceWith(d); return;
          }
          c.replaceWith(...c.childNodes); return;
        }
        const align = c.style && c.style.textAlign ? c.style.textAlign : (c.getAttribute('align') || '');
        const keep = {};
        if (tag === 'SPAN' && c.classList.contains('fld')) { keep.class = 'fld'; keep['data-f'] = c.getAttribute('data-f') || ''; keep.contenteditable = 'false'; }
        if ((tag === 'TD' || tag === 'TH')) { if (c.getAttribute('colspan')) keep.colspan = c.getAttribute('colspan'); if (c.getAttribute('rowspan')) keep.rowspan = c.getAttribute('rowspan'); }
        const bold = c.style && (c.style.fontWeight === 'bold' || +c.style.fontWeight >= 600);
        const ital = c.style && c.style.fontStyle === 'italic';
        const und = c.style && /underline/.test(c.style.textDecoration || '');
        [...c.attributes].forEach((a) => c.removeAttribute(a.name));
        Object.entries(keep).forEach(([k, v]) => c.setAttribute(k, v));
        if (align && /^(left|right|center|justify)$/.test(align)) c.style.textAlign = align;
        if (tag === 'SPAN' && !keep.class && (bold || ital || und)) {
          let inner = c.innerHTML;
          if (bold) inner = '<b>' + inner + '</b>';
          if (ital) inner = '<i>' + inner + '</i>';
          if (und) inner = '<u>' + inner + '</u>';
          c.innerHTML = inner;
        }
      });
    };
    walk(root);
    // розгортаємо зайві span без класу
    root.querySelectorAll('span:not(.fld)').forEach((s) => s.replaceWith(...s.childNodes));
    return root.innerHTML;
  }

  const textToHtml = (t) => String(t).replace(/\r\n?/g, '\n').split('\n').map((l) => '<div>' + (esc(l) || '<br>') + '</div>').join('');
  const rowsToHtml = (rows) => {
    if (!rows.length) return '';
    return '<table><tbody>' + rows.map((r, i) => '<tr>' + r.map((c) => (i === 0 ? '<th>' : '<td>') + esc(c ?? '') + (i === 0 ? '</th>' : '</td>')).join('') + '</tr>').join('') + '</tbody></table>';
  };

  /* ---------- Імпорт ---------- */
  function xml(str) { return new DOMParser().parseFromString(str, 'application/xml'); }
  const kids = (el, name) => [...el.childNodes].filter((n) => n.nodeType === 1 && n.nodeName === name);

  async function importDocx(buf) {
    const z = zipRead(buf);
    const x = xml(await z.text('word/document.xml'));
    const body = x.getElementsByTagName('w:body')[0];
    const para = (p) => {
      const pPr = kids(p, 'w:pPr')[0];
      let align = '';
      if (pPr) { const jc = kids(pPr, 'w:jc')[0]; if (jc) { const v = jc.getAttribute('w:val'); align = v === 'both' || v === 'distribute' ? 'justify' : v === 'center' ? 'center' : v === 'right' || v === 'end' ? 'right' : ''; } }
      let out = '';
      const runs = p.getElementsByTagName('w:r');
      for (const r of runs) {
        const rPr = kids(r, 'w:rPr')[0];
        const on = (n) => { if (!rPr) return false; const e = kids(rPr, n)[0]; return e && e.getAttribute('w:val') !== '0' && e.getAttribute('w:val') !== 'false' && e.getAttribute('w:val') !== 'none'; };
        let t = '';
        for (const c of r.childNodes) {
          if (c.nodeName === 'w:t') t += esc(c.textContent);
          else if (c.nodeName === 'w:tab') t += '&emsp;';
          else if (c.nodeName === 'w:br' || c.nodeName === 'w:cr') t += '<br>';
        }
        if (!t) continue;
        if (on('w:u')) t = '<u>' + t + '</u>';
        if (on('w:i')) t = '<i>' + t + '</i>';
        if (on('w:b')) t = '<b>' + t + '</b>';
        out += t;
      }
      return '<div' + (align ? ' style="text-align:' + align + '"' : '') + '>' + (out || '<br>') + '</div>';
    };
    const tbl = (t) => '<table><tbody>' + kids(t, 'w:tr').map((tr) => '<tr>' + kids(tr, 'w:tc').map((tc) => '<td>' + kids(tc, 'w:p').map(para).join('') + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    let html = '';
    for (const n of body.childNodes) {
      if (n.nodeName === 'w:p') html += para(n);
      else if (n.nodeName === 'w:tbl') html += tbl(n);
      else if (n.nodeName === 'w:sdt') { const c = n.getElementsByTagName('w:sdtContent')[0]; if (c) for (const m of c.childNodes) { if (m.nodeName === 'w:p') html += para(m); else if (m.nodeName === 'w:tbl') html += tbl(m); } }
    }
    return { html: sanitizeHtml(html) };
  }

  function colIndex(ref) { const m = /^([A-Z]+)/.exec(ref || 'A'); let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
  async function importXlsx(buf) {
    const z = zipRead(buf);
    let shared = [];
    const ss = await z.text('xl/sharedStrings.xml');
    if (ss) { const sx = xml(ss); shared = [...sx.getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join('')); }
    let sheetName = 'xl/worksheets/sheet1.xml';
    if (!z.names.includes(sheetName)) sheetName = z.names.find((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    const sx = xml(await z.text(sheetName));
    const rows = [];
    for (const row of sx.getElementsByTagName('row')) {
      const r = [];
      for (const c of row.getElementsByTagName('c')) {
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0];
        let val = '';
        if (t === 's') val = shared[+(v ? v.textContent : 0)] || '';
        else if (t === 'inlineStr') val = [...c.getElementsByTagName('t')].map((x) => x.textContent).join('');
        else val = v ? v.textContent : '';
        r[colIndex(c.getAttribute('r'))] = val;
      }
      for (let i = 0; i < r.length; i++) if (r[i] === undefined) r[i] = '';
      if (r.some((x) => String(x).trim())) rows.push(r);
    }
    return { html: rowsToHtml(rows), rows };
  }

  async function importOdt(buf) {
    const z = zipRead(buf);
    const x = xml(await z.text('content.xml'));
    const body = x.getElementsByTagName('office:text')[0];
    let html = '';
    const txt = (el) => { let s = ''; el.childNodes.forEach((n) => { if (n.nodeType === 3) s += esc(n.textContent); else if (n.nodeName === 'text:line-break') s += '<br>'; else if (n.nodeName === 'text:tab') s += '&emsp;'; else if (n.nodeName === 'text:s') s += ' '; else s += txt(n); }); return s; };
    const walk = (el) => {
      for (const n of el.childNodes) {
        if (n.nodeName === 'text:p') html += '<div>' + (txt(n) || '<br>') + '</div>';
        else if (n.nodeName === 'text:h') html += '<h2>' + txt(n) + '</h2>';
        else if (n.nodeName === 'table:table') html += '<table><tbody>' + [...n.getElementsByTagName('table:table-row')].map((r) => '<tr>' + [...r.getElementsByTagName('table:table-cell')].map((c) => '<td>' + txt(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
        else if (n.nodeName === 'text:list' || n.nodeName === 'text:list-item' || n.nodeName === 'text:section') walk(n);
      }
    };
    walk(body);
    return { html: sanitizeHtml(html) };
  }

  function parseCsv(text) {
    const first = text.split(/\r?\n/)[0] || '';
    const delim = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = []; let row = []; let cell = ''; let q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim()));
  }

  function rtfToText(rtf) {
    let out = ''; let i = 0; let skip = 0; const stack = [];
    const bytes = [];
    const flush = () => { if (bytes.length) { try { out += new TextDecoder('windows-1251').decode(new Uint8Array(bytes)); } catch (e) { out += String.fromCharCode(...bytes); } bytes.length = 0; } };
    while (i < rtf.length) {
      const ch = rtf[i];
      if (ch === '{') { stack.push(skip); i++; if (rtf.substr(i, 2) === '\\*') skip = 1; continue; }
      if (ch === '}') { flush(); skip = stack.pop() || 0; i++; continue; }
      if (ch === '\\') {
        const m = /^\\([a-z]+)(-?\d+)? ?|^\\'([0-9a-f]{2})|^\\(.)/i.exec(rtf.substr(i, 40));
        if (!m) { i++; continue; }
        i += m[0].length;
        if (skip) continue;
        if (m[3]) { bytes.push(parseInt(m[3], 16)); continue; }
        flush();
        if (m[4]) { if ('\\{}'.includes(m[4])) out += m[4]; continue; }
        const w = m[1];
        if (['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer'].includes(w)) skip = 1;
        else if (w === 'par' || w === 'line') out += '\n';
        else if (w === 'tab' || w === 'cell') out += '\t';
        else if (w === 'row') out += '\n';
        else if (w === 'u') { let c = +m[2]; if (c < 0) c += 65536; out += String.fromCharCode(c); if (rtf[i] === '?') i++; }
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      if (!skip) { flush(); out += ch; }
      i++;
    }
    flush();
    return out;
  }

  /** Повертає {kind, html, text, rows?} */
  async function importFile(file) {
    const name = file.name.toLowerCase();
    const ext = name.split('.').pop();
    const buf = await file.arrayBuffer();
    let r = { html: '', rows: null };
    let kind = ext;
    if (ext === 'docx' || ext === 'dotx') r = await importDocx(buf);
    else if (ext === 'xlsx' || ext === 'xlsm') r = await importXlsx(buf);
    else if (ext === 'odt') r = await importOdt(buf);
    else if (ext === 'csv' || ext === 'tsv') { const rows = parseCsv(dec.decode(buf)); r = { html: rowsToHtml(rows), rows }; }
    else if (ext === 'rtf') r = { html: textToHtml(rtfToText(dec.decode(buf))) };
    else if (ext === 'html' || ext === 'htm') { const d = new DOMParser().parseFromString(dec.decode(buf), 'text/html'); r = { html: sanitizeHtml(d.body ? d.body.innerHTML : '') }; }
    else if (['txt', 'md', 'text', 'log'].includes(ext)) r = { html: textToHtml(dec.decode(buf)) };
    else if (ext === 'pdf') { kind = 'pdf'; r = { html: '' }; }
    else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) { kind = 'image'; r = { html: '' }; }
    else if (ext === 'doc' || ext === 'xls') { kind = 'old'; r = { html: '' }; }
    else { kind = 'other'; r = { html: '' }; }
    const tmp = document.createElement('div');
    tmp.innerHTML = r.html;
    const text = htmlToText(tmp);
    if (!r.rows && tmp.querySelector('table')) r.rows = [...tmp.querySelector('table').rows].map((tr) => [...tr.cells].map((c) => c.innerText.trim()));
    return { kind, html: r.html, text, rows: r.rows || null, buf };
  }

  /* ---------- Модель документа з HTML ---------- */
  const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'LI', 'UL', 'OL', 'TABLE', 'BLOCKQUOTE', 'PRE', 'SECTION']);
  function htmlToBlocks(root) {
    const blocks = [];
    let cur = null;
    const alignOf = (el) => { const a = (el.style && el.style.textAlign) || el.getAttribute?.('align') || ''; return /^(left|right|center|justify)$/.test(a) ? a : ''; };
    const runsOf = (node, fmt, runs) => {
      node.childNodes.forEach((n) => {
        if (n.nodeType === 3) { if (n.textContent) runs.push({ text: n.textContent.replace(/\u2003/g, '\t'), ...fmt }); return; }
        if (n.nodeType !== 1) return;
        const t = n.tagName;
        if (t === 'BR') { runs.push({ br: true }); return; }
        const f = { ...fmt };
        if (t === 'B' || t === 'STRONG' || n.style.fontWeight === 'bold' || +n.style.fontWeight >= 600) f.b = true;
        if (t === 'I' || t === 'EM' || n.style.fontStyle === 'italic') f.i = true;
        if (t === 'U' || /underline/.test(n.style.textDecoration || '')) f.u = true;
        if (BLOCK.has(t)) { runs.push({ br: true }); runsOf(n, f, runs); return; }
        runsOf(n, f, runs);
      });
      return runs;
    };
    const endCur = () => { if (cur) { blocks.push(cur); cur = null; } };
    const visit = (el, inherited) => {
      el.childNodes.forEach((n) => {
        if (n.nodeType === 3) { if (!n.textContent.trim() && !cur) return; if (!cur) cur = { type: 'p', align: inherited.align || '', runs: [] }; cur.runs.push({ text: n.textContent }); return; }
        if (n.nodeType !== 1) return;
        const t = n.tagName;
        if (!BLOCK.has(t)) {
          if (!cur) cur = { type: 'p', align: inherited.align || '', runs: [] };
          if (t === 'BR') { if (!cur) blocks.push({ type: 'p', align: inherited.align || '', runs: [] }); endCur(); return; }
          runsOf({ childNodes: [n] }, {}, cur.runs);
          return;
        }
        endCur();
        if (t === 'TABLE') {
          const rows = [...n.rows].map((tr) => [...tr.cells].map((td) => ({ runs: trimRuns(runsOf(td, td.tagName === 'TH' ? { b: true } : {}, [])), align: alignOf(td), head: td.tagName === 'TH' })));
          blocks.push({ type: 'table', rows });
          return;
        }
        if (t === 'UL' || t === 'OL') {
          let k = 0;
          [...n.children].forEach((li) => { k++; blocks.push({ type: 'p', align: alignOf(li), list: t === 'UL' ? '• ' : k + '. ', runs: trimRuns(runsOf(li, {}, [])) }); });
          return;
        }
        const hasBlockKids = [...n.children].some((c) => BLOCK.has(c.tagName));
        const a = alignOf(n) || inherited.align || '';
        if (hasBlockKids) { visit(n, { align: a }); endCur(); return; }
        const b = { type: 'p', align: a, runs: trimRuns(runsOf(n, {}, [])) };
        if (/^H[1-4]$/.test(t)) b.heading = +t[1];
        blocks.push(b);
      });
    };
    visit(root, {});
    endCur();
    return blocks;
  }
  function trimRuns(runs) {
    while (runs.length && runs[0].br) runs.shift();
    while (runs.length && runs[runs.length - 1].br) runs.pop();
    return runs;
  }
  const runsText = (runs) => runs.map((r) => (r.br ? '\n' : r.text)).join('');
  function htmlToText(root) {
    return htmlToBlocks(root).map((b) => (b.type === 'table' ? b.rows.map((r) => r.map((c) => runsText(c.runs)).join('\t')).join('\n') : (b.list || '') + runsText(b.runs))).join('\n');
  }

  /* ---------- Експорт DOCX ---------- */
  const xe = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const JC = { left: 'left', right: 'right', center: 'center', justify: 'both' };
  function docxRun(r, st, extra) {
    if (r.br) return '<w:r><w:br/></w:r>';
    let rpr = '';
    if (r.b || extra?.b) rpr += '<w:b/><w:bCs/>';
    if (r.i) rpr += '<w:i/><w:iCs/>';
    if (r.u) rpr += '<w:u w:val="single"/>';
    if (extra?.sz) rpr += '<w:sz w:val="' + extra.sz + '"/><w:szCs w:val="' + extra.sz + '"/>';
    const parts = r.text.split('\t');
    return parts.map((p, i) => (i ? '<w:r>' + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '<w:tab/></w:r>' : '') + (p ? '<w:r>' + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xe(p) + '</w:t></w:r>' : '')).join('');
  }
  function docxPara(b, st, inTable) {
    const align = b.heading ? 'center' : b.align || (inTable ? 'left' : st.align);
    const indentOk = !inTable && !b.heading && !b.list && (!b.align || b.align === 'justify') && (align === 'justify' || align === 'left');
    let ppr = '<w:jc w:val="' + JC[align || 'left'] + '"/>';
    if (indentOk && st.indent > 0) ppr = '<w:ind w:firstLine="' + Math.round(st.indent * 567) + '"/>' + ppr;
    ppr = '<w:spacing w:before="0" w:after="' + (inTable ? 0 : Math.round(st.after * 20)) + '" w:line="' + Math.round(240 * st.line) + '" w:lineRule="auto"/>' + ppr;
    const extra = b.heading ? { b: true, sz: Math.round(st.size * 2) + 2 } : null;
    const runs = (b.list ? [{ text: b.list }] : []).concat(b.runs || []);
    return '<w:p><w:pPr>' + ppr + '</w:pPr>' + runs.map((r) => docxRun(r, st, extra)).join('') + '</w:p>';
  }
  function exportDocx(blocks, st) {
    const pageW = 11906; const usable = pageW - Math.round((st.ml + st.mr) * 56.7);
    let body = '';
    for (const b of blocks) {
      if (b.type === 'pagebreak') { body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'; continue; }
      if (b.type === 'table') {
        const cols = Math.max(1, ...b.rows.map((r) => r.length));
        const cw = Math.floor(usable / cols);
        const bd = '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>';
        body += '<w:tbl><w:tblPr><w:tblW w:w="' + usable + '" w:type="dxa"/><w:tblBorders>' + bd + '</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' + '<w:gridCol w:w="' + cw + '"/>'.repeat(cols) + '</w:tblGrid>';
        for (const r of b.rows) {
          body += '<w:tr>';
          for (let i = 0; i < cols; i++) { const c = r[i] || { runs: [] }; body += '<w:tc><w:tcPr><w:tcW w:w="' + cw + '" w:type="dxa"/></w:tcPr>' + docxPara({ align: c.align || (c.head ? 'center' : ''), runs: c.head ? c.runs.map((x) => ({ ...x, b: true })) : c.runs }, st, true) + '</w:tc>'; }
          body += '</w:tr>';
        }
        body += '</w:tbl><w:p/>';
      } else body += docxPara(b, st, false);
    }
    const sect = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="' + Math.round(st.mt * 56.7) + '" w:right="' + Math.round(st.mr * 56.7) + '" w:bottom="' + Math.round(st.mb * 56.7) + '" w:left="' + Math.round(st.ml * 56.7) + '" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr>';
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W + '><w:body>' + body + sect + '</w:body></w:document>';
    const f = xe(st.font);
    const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="' + f + '" w:hAnsi="' + f + '" w:cs="' + f + '" w:eastAsia="' + f + '"/><w:sz w:val="' + Math.round(st.size * 2) + '"/><w:szCs w:val="' + Math.round(st.size * 2) + '"/><w:lang w:val="uk-UA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'word/document.xml', data: docXml },
      { name: 'word/styles.xml', data: styles },
    ];
    return new Blob([zipWrite(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  /* ---------- Експорт XLSX ---------- */
  function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function exportXlsx(blocks, title) {
    const rows = [];
    for (const b of blocks) {
      if (b.type === 'pagebreak') rows.push([{ v: '', s: 1 }]);
      else if (b.type === 'table') b.rows.forEach((r, ri) => rows.push(r.map((c) => ({ v: runsText(c.runs), s: c.head || (ri === 0 && b.rows.length > 1 && r.every((x) => x.runs.every((y) => y.b))) ? 2 : 3 }))));
      else { const t = (b.list || '') + runsText(b.runs); rows.push([{ v: t, s: b.heading || (b.runs.length && b.runs.every((r) => r.b || r.br)) ? 4 : 1 }]); }
    }
    const maxCols = Math.max(1, ...rows.map((r) => r.length));
    let sd = '';
    rows.forEach((r, i) => {
      sd += '<row r="' + (i + 1) + '">';
      r.forEach((c, j) => { if (c.v === '') { sd += '<c r="' + colName(j) + (i + 1) + '" s="' + c.s + '"/>'; return; } const num = /^-?\d+([.,]\d+)?$/.test(c.v.trim()) && c.v.trim().length < 12 && !/^0\d/.test(c.v.trim()); sd += num ? '<c r="' + colName(j) + (i + 1) + '" s="' + c.s + '"><v>' + c.v.trim().replace(',', '.') + '</v></c>' : '<c r="' + colName(j) + (i + 1) + '" s="' + c.s + '" t="inlineStr"><is><t xml:space="preserve">' + xe(c.v) + '</t></is></c>'; });
      sd += '</row>';
    });
    const colW = maxCols === 1 ? 110 : Math.max(14, Math.min(50, Math.round(110 / maxCols)));
    const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="' + maxCols + '" width="' + colW + '" customWidth="1"/></cols><sheetData>' + sd + '</sheetData><pageMargins left="0.7" right="0.4" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>';
    const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="12"/><name val="Times New Roman"/></font><font><b/><sz val="12"/><name val="Times New Roman"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EBE4"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center" horizontal="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    const safeTitle = xe(String(title || 'Документ').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31)) || 'Документ';
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + safeTitle + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/worksheets/sheet1.xml', data: sheet },
      { name: 'xl/styles.xml', data: styles },
    ];
    return new Blob([zipWrite(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ---------- Експорт ODT ---------- */
  function exportOdt(blocks, st) {
    const tstyles = new Map();
    const tName = (r) => { const k = (r.b ? 'b' : '') + (r.i ? 'i' : '') + (r.u ? 'u' : ''); if (!k) return null; if (!tstyles.has(k)) tstyles.set(k, 'T' + (tstyles.size + 1)); return tstyles.get(k); };
    const span = (runs) => runs.map((r) => { if (r.br) return '<text:line-break/>'; const t = xe(r.text).replace(/\t/g, '<text:tab/>').replace(/ {2,}/g, (m) => ' <text:s text:c="' + (m.length - 1) + '"/>'); const n = tName(r); return n ? '<text:span text:style-name="' + n + '">' + t + '</text:span>' : t; }).join('');
    const PS = { justify: 'Pj', left: 'Pl', center: 'Pc', right: 'Pr' };
    let body = '';
    let tcount = 0;
    for (const b of blocks) {
      if (b.type === 'pagebreak') { body += '<text:p text:style-name="PB"/>'; continue; }
      if (b.type === 'table') {
        const cols = Math.max(1, ...b.rows.map((r) => r.length)); tcount++;
        body += '<table:table table:name="Таблиця' + tcount + '" table:style-name="Tbl"><table:table-column table:number-columns-repeated="' + cols + '"/>';
        for (const r of b.rows) { body += '<table:table-row>'; for (let i = 0; i < cols; i++) { const c = r[i] || { runs: [] }; body += '<table:table-cell table:style-name="Cell" office:value-type="string"><text:p text:style-name="' + (c.head ? 'Pth' : 'Ptd') + '">' + span(c.head ? c.runs.map((x) => ({ ...x, b: true })) : c.runs) + '</text:p></table:table-cell>'; } body += '</table:table-row>'; }
        body += '</table:table>';
        continue;
      }
      const align = b.heading ? 'center' : b.align || st.align || 'left';
      const noInd = b.heading || b.list || b.align === 'left' || b.align === 'center' || b.align === 'right';
      body += '<text:p text:style-name="' + (b.heading ? 'Ph' : PS[align] + (noInd ? 'n' : '')) + '">' + (b.list ? xe(b.list) : '') + span(b.runs) + '</text:p>';
    }
    const pstyle = (name, align, indent, extra) => '<style:style style:name="' + name + '" style:family="paragraph"' + (extra || '') + '><style:paragraph-properties fo:text-align="' + (align === 'justify' ? 'justify' : align === 'center' ? 'center' : align === 'right' ? 'end' : 'start') + '" fo:text-indent="' + (indent ? st.indent : 0) + 'cm" fo:margin-bottom="' + st.after + 'pt" fo:line-height="' + Math.round(st.line * 100) + '%"/></style:style>';
    let auto = '';
    for (const [k, a] of Object.entries(PS)) { const ind = k === 'justify' || k === 'left'; auto += pstyle(a, k, ind) + pstyle(a + 'n', k, false); }
    auto += pstyle('Ph', 'center', false).replace('</style:style>', '<style:text-properties fo:font-weight="bold"/></style:style>');
    auto += pstyle('Ptd', 'left', false) + pstyle('Pth', 'center', false);
    auto += '<style:style style:name="PB" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>';
    auto += '<style:style style:name="Tbl" style:family="table"><style:table-properties style:width="17cm" table:align="margins"/></style:style><style:style style:name="Cell" style:family="table-cell"><style:table-cell-properties fo:padding="0.08cm" fo:border="0.5pt solid #000000"/></style:style>';
    for (const [k, n] of tstyles) auto += '<style:style style:name="' + n + '" style:family="text"><style:text-properties' + (k.includes('b') ? ' fo:font-weight="bold"' : '') + (k.includes('i') ? ' fo:font-style="italic"' : '') + (k.includes('u') ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : '') + '/></style:style>';
    const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2"';
    const f = xe(st.font);
    const content = '<?xml version="1.0" encoding="UTF-8"?><office:document-content ' + NS + '><office:font-face-decls><style:font-face style:name="' + f + '" svg:font-family="\'' + f + '\'"/></office:font-face-decls><office:automatic-styles>' + auto + '</office:automatic-styles><office:body><office:text>' + body + '</office:text></office:body></office:document-content>';
    const styles = '<?xml version="1.0" encoding="UTF-8"?><office:document-styles ' + NS + '><office:font-face-decls><style:font-face style:name="' + f + '" svg:font-family="\'' + f + '\'"/></office:font-face-decls><office:styles><style:default-style style:family="paragraph"><style:text-properties style:font-name="' + f + '" fo:font-size="' + st.size + 'pt" fo:language="uk" fo:country="UA"/></style:default-style></office:styles><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="' + st.mt / 10 + 'cm" fo:margin-bottom="' + st.mb / 10 + 'cm" fo:margin-left="' + st.ml / 10 + 'cm" fo:margin-right="' + st.mr / 10 + 'cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>';
    const manifest = '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>';
    return new Blob([zipWrite([{ name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' }, { name: 'META-INF/manifest.xml', data: manifest }, { name: 'content.xml', data: content }, { name: 'styles.xml', data: styles }])], { type: 'application/vnd.oasis.opendocument.text' });
  }

  /* ---------- Експорт RTF ---------- */
  function rtfEsc(s) { let o = ''; for (const ch of s) { const c = ch.codePointAt(0); if (ch === '\\' || ch === '{' || ch === '}') o += '\\' + ch; else if (ch === '\t') o += '\\tab '; else if (c > 127) { const v = c > 32767 ? c - 65536 : c; o += '\\u' + v + '?'; } else o += ch; } return o; }
  function rtfRuns(runs) { return runs.map((r) => (r.br ? '\\line ' : (r.b ? '{\\b ' : '') + (r.i ? '{\\i ' : '') + (r.u ? '{\\ul ' : '') + rtfEsc(r.text) + (r.u ? '}' : '') + (r.i ? '}' : '') + (r.b ? '}' : ''))).join(''); }
  function exportRtf(blocks, st) {
    const tw = (mm) => Math.round(mm * 56.7);
    const Q = { left: '\\ql', right: '\\qr', center: '\\qc', justify: '\\qj' };
    let o = '{\\rtf1\\ansi\\ansicpg1251\\deff0{\\fonttbl{\\f0 ' + rtfEsc(st.font) + ';}}\\paperw11906\\paperh16838\\margl' + tw(st.ml) + '\\margr' + tw(st.mr) + '\\margt' + tw(st.mt) + '\\margb' + tw(st.mb) + '\\f0\\fs' + Math.round(st.size * 2) + '\n';
    const usable = 11906 - tw(st.ml) - tw(st.mr);
    for (const b of blocks) {
      if (b.type === 'pagebreak') { o += '\\page\n'; continue; }
      if (b.type === 'table') {
        const cols = Math.max(1, ...b.rows.map((r) => r.length));
        for (const r of b.rows) {
          o += '\\trowd\\trgaph70';
          for (let i = 0; i < cols; i++) o += '\\clbrdrt\\brdrs\\clbrdrl\\brdrs\\clbrdrb\\brdrs\\clbrdrr\\brdrs\\cellx' + Math.round((usable / cols) * (i + 1));
          for (let i = 0; i < cols; i++) { const c = r[i] || { runs: [] }; o += '\\pard\\intbl' + (c.head ? '\\qc{\\b ' : '\\ql ') + rtfRuns(c.runs) + (c.head ? '}' : '') + '\\cell'; }
          o += '\\row\n';
        }
        o += '\\pard\\par\n';
        continue;
      }
      const align = b.heading ? 'center' : b.align || st.align;
      const indent = !b.heading && !b.list && (!b.align || b.align === 'justify') && (align === 'justify' || align === 'left') ? Math.round(st.indent * 567) : 0;
      o += '\\pard' + Q[align || 'left'] + '\\fi' + indent + '\\sl' + Math.round(240 * st.line) + '\\slmult1\\sa' + Math.round(st.after * 20) + ' ' + (b.heading ? '{\\b ' : '') + (b.list ? rtfEsc(b.list) : '') + rtfRuns(b.runs) + (b.heading ? '}' : '') + '\\par\n';
    }
    return new Blob([o + '}'], { type: 'application/rtf' });
  }

  /* ---------- Експорт TXT / MD / HTML ---------- */
  function exportTxt(blocks) { return new Blob(['\ufeff' + blocks.map((b) => (b.type === 'pagebreak' ? '\f' : b.type === 'table' ? b.rows.map((r) => r.map((c) => runsText(c.runs)).join('\t')).join('\r\n') : (b.list || '') + runsText(b.runs))).join('\r\n')], { type: 'text/plain;charset=utf-8' }); }
  function mdRuns(runs) { return runs.map((r) => { if (r.br) return '  \n'; let t = r.text.replace(/([*_`|])/g, '\\$1'); if (!t.trim()) return t; if (r.b) t = '**' + t + '**'; if (r.i) t = '*' + t + '*'; return t; }).join(''); }
  function exportMd(blocks) {
    const out = [];
    for (const b of blocks) {
      if (b.type === 'pagebreak') { out.push('---', ''); continue; }
      if (b.type === 'table') { b.rows.forEach((r, i) => { out.push('| ' + r.map((c) => runsText(c.runs).replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ') + ' |'); if (i === 0) out.push('|' + r.map(() => ' --- ').join('|') + '|'); }); out.push(''); }
      else out.push((b.heading ? '#'.repeat(b.heading) + ' ' : '') + (b.list ? (b.list.trim() === '•' ? '- ' : b.list) : '') + mdRuns(b.runs), '');
    }
    return new Blob([out.join('\n')], { type: 'text/markdown;charset=utf-8' });
  }
  function pageCss(st) {
    return '@page{size:A4;margin:' + st.mt + 'mm ' + st.mr + 'mm ' + st.mb + 'mm ' + st.ml + 'mm}body{font-family:"' + st.font + '",serif;font-size:' + st.size + 'pt;line-height:' + st.line + ';text-align:' + st.align + ';color:#000;margin:0}div,p{margin:0 0 ' + st.after + 'pt;text-indent:' + st.indent + 'cm}[style*="center"],[style*="right"],[style*="left"],td div,th div,td p,th p,li{text-indent:0}h1,h2,h3{text-align:center;font-size:' + (st.size + 1) + 'pt;margin:0 0 ' + st.after + 'pt}table{border-collapse:collapse;width:100%;margin:4pt 0}td,th{border:1px solid #000;padding:2pt 4pt;vertical-align:top;text-align:left}th{text-align:center}span.fld{background:none;border:0;padding:0}';
  }
  function exportHtml(html, st, title) {
    return new Blob(['<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + pageCss(st) + 'body{max-width:210mm;margin:20mm auto;padding:0 10mm}</style></head><body>' + html + '</body></html>'], { type: 'text/html;charset=utf-8' });
  }

  g.Formats = { importFile, sanitizeHtml, textToHtml, rowsToHtml, htmlToBlocks, htmlToText, runsText, exportDocx, exportXlsx, exportOdt, exportRtf, exportTxt, exportMd, exportHtml, pageCss, parseCsv, esc };
})(window);
