'use strict';
const zlib = require('zlib');
const crypto = require('crypto');
const XLSX = require('@e965/xlsx');
const pdfParse = require('pdf-parse');
const prisma = require('../config/prisma.cjs');
const codalSnapshot = require('./codalSnapshot.service.cjs');
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const EXTRACTOR_VERSION = '2026-12-24-scope2';
function envNumber(name,fallback,min,max){const v=Number(process.env[name]);return Number.isFinite(v)?Math.min(max,Math.max(min,v)):fallback;}
function normalizeDigits(v){return String(v??'').replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));}
function normalizeText(v){return normalizeDigits(v).replace(/[\u200c\u200f\u200e]/g,' ').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/ة/g,'ه').replace(/\s+/g,' ').trim();}
function normalizeMetricLabel(v){return normalizeText(v).toLowerCase().replace(/[()\[\]{}،,؛:٫٬–—-]/g,' ').replace(/\s+/g,' ').trim();}
function parseNumber(v){
  if(typeof v==='number'&&Number.isFinite(v))return v;
  const t=normalizeDigits(v).replace(/\s+/g,'').replace(/[٪%]/g,'').replace(/[−–—]/g,'-').trim();
  if(!t||t==='-'||t==='—')return null;
  if(/^[-+]?\(?\d{1,4}[\\/.-]\d{1,2}[\\/.-]\d{1,4}\)?$/.test(t))return null;
  if(/^[-+]?\(?\d{1,4}:\d{1,2}(?::\d{1,2})?\)?$/.test(t))return null;
  // CODAL may use the Arabic decimal separator (٫). Preserve it instead
  // of stripping it as punctuation; thousands separators are still removed.
  const decimalNormalized=t.replace(/٫/g,'.');
  const compact=decimalNormalized.replace(/[٬،,]/g,'');
  const neg=/^\(.*\)$/.test(compact)||compact.startsWith('-');
  const c=compact.replace(/[()]/g,'').replace(/[^0-9.+-]/g,'');
  if(!c||c==='-'||c==='.')return null;
  const n=Number(c);
  return Number.isFinite(n)?(neg?-Math.abs(n):n):null;
}
function validateDocumentUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) throw new Error('CODAL document URL is empty');

  const base = String(process.env.CODAL_DOCUMENT_BASE_URL || 'https://codal.ir').trim();
  let target;
  try {
    target = new URL(value, base.endsWith('/') ? base : base + '/');
  } catch (_) {
    throw new Error('CODAL document URL is invalid');
  }

  if (!/^https?:$/i.test(target.protocol)) {
    throw new Error('CODAL document URL protocol is not allowed');
  }

  if (target.protocol !== 'https:' || target.username || target.password || (target.port && target.port !== '443')) {
    throw new Error('CODAL document URL must use HTTPS on the standard port');
  }
  const isCodalHost = /^(?:www\.|excel\.)?codal\.ir$/i.test(target.hostname);
  if (!isCodalHost) {
    let configuredRelay;
    try {
      configuredRelay = new URL(process.env.CODAL_DOCUMENT_RELAY_URL || 'https://codal-relay.codal.mytestdomain123.ir');
    } catch (_) {
      throw new Error('CODAL document relay URL is invalid');
    }
    if (target.origin !== configuredRelay.origin || target.pathname !== (configuredRelay.pathname || '/') || !target.searchParams.has('url')) {
      throw new Error('CODAL document host is not on the allowed domain list');
    }
    let upstream;
    try { upstream = new URL(target.searchParams.get('url')); } catch (_) {
      throw new Error('CODAL relay target URL is invalid');
    }
    if (upstream.protocol !== 'https:' || !/^(?:www\.|excel\.)?codal\.ir$/i.test(upstream.hostname) ||
        upstream.username || upstream.password || (upstream.port && upstream.port !== '443')) {
      throw new Error('CODAL relay target host is not allowed');
    }
    return target.toString();
  }

  const relayValue = String(
    process.env.CODAL_DOCUMENT_RELAY_URL ||
    'https://codal-relay.codal.mytestdomain123.ir'
  ).trim();
  let relay;
  try {
    relay = new URL(relayValue.endsWith('/') ? relayValue : relayValue + '/');
  } catch (_) {
    throw new Error('CODAL document relay URL is invalid');
  }
  if (relay.protocol !== 'https:') {
    throw new Error('CODAL document relay must use HTTPS');
  }

  // The PHP relay contract expects ?url=<encoded upstream URL>; do not
  // append the CODAL path directly to the relay origin.
  relay.searchParams.set('url', target.toString());
  return relay.toString();
}
async function downloadDocument(rawUrl) {
  const url = validateDocumentUrl(rawUrl);
  const maxBytes = envNumber('CODAL_DOCUMENT_MAX_BYTES', DEFAULT_MAX_BYTES, 1048576, 33554432);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), envNumber('CODAL_DOCUMENT_TIMEOUT_MS', DEFAULT_TIMEOUT_MS, 3000, 60000));
  try {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/pdf,text/html,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,*/*',
        'User-Agent': 'RoniyaAnalyzer/5.2.1'
      },
      redirect: 'error',
      signal: controller.signal
    });
    if (!response.ok) throw new Error('CODAL document HTTP ' + response.status);
    const declaredLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel();
      throw new Error('CODAL document exceeds maximum allowed size');
    }
    const reader = response.body && response.body.getReader ? response.body.getReader() : null;
    const chunks = [];
    let total = 0;
    if (reader) {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        const chunk = Buffer.from(part.value);
        total += chunk.length;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('CODAL document exceeds maximum allowed size');
        }
        chunks.push(chunk);
      }
    } else {
      const chunk = Buffer.from(await response.arrayBuffer());
      total = chunk.length;
      if (total > maxBytes) throw new Error('CODAL document exceeds maximum allowed size');
      chunks.push(chunk);
    }
    return {
      buffer: Buffer.concat(chunks, total),
      bytes: total,
      contentType: String(response.headers.get('content-type') || ''),
      finalUrl: response.url || url
    };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('CODAL document download timed out');
    if (error?.name === 'TypeError' && /redirect/i.test(error.message || '')) {
      throw new Error('CODAL document redirect was blocked by security policy');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
function extractZipEntries(b){const m=new Map();let p=-1;for(let i=Math.max(0,b.length-65557);i<=b.length-22;i++)if(b.readUInt32LE(i)===0x06054b50)p=i;if(p<0)throw new Error('Invalid ZIP document');const count=b.readUInt16LE(p+10),off=b.readUInt32LE(p+16);let c=off;for(let n=0;n<count&&c+46<=b.length;n++){if(b.readUInt32LE(c)!==0x02014b50)break;const method=b.readUInt16LE(c+10),size=b.readUInt32LE(c+20),nl=b.readUInt16LE(c+28),el=b.readUInt16LE(c+30),cl=b.readUInt16LE(c+32),lo=b.readUInt32LE(c+42),name=b.slice(c+46,c+46+nl).toString(),lnl=b.readUInt16LE(lo+26),lel=b.readUInt16LE(lo+28),raw=b.slice(lo+30+lnl+lel,lo+30+lnl+lel+size);m.set(name,method===0?raw:zlib.inflateRawSync(raw));c+=46+nl+el+cl}return m}
function xmlDecode(v){return String(v||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'")}
function parseSharedStrings(x){return Array.from(String(x||'').matchAll(/<si[\s\S]*?<\/si>/gi)).map(m=>Array.from(m[0].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi)).map(x=>xmlDecode(x[1])).join(''))}
function parseWorksheet(x,shared){const rows=[];for(const rm of String(x||'').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)){const cells=[];for(const cm of rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)){const a=cm[1],body=cm[2],ref=(a.match(/\br="([A-Z]+)\d+"/i)||[])[1],type=(a.match(/\bt="([^"]+)"/i)||[])[1]||'',v=(body.match(/<v>([\s\S]*?)<\/v>/i)||[])[1],t=(body.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/i)||[])[1];let val=type==='s'?(shared[Number(v)]??''):type==='inlineStr'?xmlDecode(t):v!==undefined?xmlDecode(v):xmlDecode(t);let i=0;if(ref)for(const ch of ref)i=i*26+ch.charCodeAt(0)-64;cells[i-1]=val}rows.push(cells.map(v=>v??''))}return rows}
function htmlCellText(raw){return xmlDecode(String(raw||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ')).replace(/\s+/g,' ').trim();}
function parseHtmlWorkbook(b){
  const h=b.toString('utf8').replace(/<!--[\s\S]*?-->/g,'');
  const rows=[];
  // CODAL may return an HTML table or Excel's XML Spreadsheet markup.
  for(const rm of h.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
    const cells=[];
    for(const cm of rm[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi))cells.push(htmlCellText(cm[1]));
    if(cells.length)rows.push(cells);
  }
  if(!rows.length){
    for(const rm of h.matchAll(/<(?:ss:)?Row\b[^>]*>([\s\S]*?)<\/(?:ss:)?Row>/gi)){
      const cells=[];
      for(const cm of rm[1].matchAll(/<(?:ss:)?Cell\b[^>]*>([\s\S]*?)<\/(?:ss:)?Cell>/gi)){
        const dm=cm[1].match(/<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/i);
        cells.push(htmlCellText(dm?dm[1]:cm[1]));
      }
      if(cells.length)rows.push(cells);
    }
  }
  return rows.length?[{name:'html',rows:rows.slice(0,2000)}]:[];
}
function looksLikeExcel(ct,url,b){return /spreadsheet|excel|octet-stream/i.test(String(ct||''))||/\.(xlsx?|xlsm)(?:[?#]|$)/i.test(String(url||''))||b.slice(0,4).toString('hex')==='504b0304'}
function extractExcelRows(buffer){
  const signature=buffer.slice(0,8).toString('hex');
  // Legacy .xls files are OLE Compound Files (BIFF). Delegate these to the
  // dedicated workbook parser; the custom reader below only handles .xlsx.
  if(signature==='d0cf11e0a1b11ae1'){
    try{
      const workbook=XLSX.read(buffer,{type:'buffer',raw:true,cellDates:false});
      return workbook.SheetNames.map(name=>({
        name,
        rows:XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,raw:false,defval:''}).slice(0,2000)
      })).filter(sheet=>sheet.rows.some(row=>row.some(cell=>String(cell??'').trim()!=='')));
    }catch(error){
      throw new Error('Legacy binary XLS parsing failed: '+String(error.message||error).slice(0,300));
    }
  }
  if(buffer.slice(0,4).toString('hex')!=='504b0304')return parseHtmlWorkbook(buffer);
  const entries=extractZipEntries(buffer),shared=parseSharedStrings(entries.has('xl/sharedStrings.xml')?entries.get('xl/sharedStrings.xml').toString('utf8'):'');
  const sheets=[];
  for(const [name,content] of entries){
    if(!/^xl\/worksheets\/sheet\d+\.xml$/i.test(name))continue;
    sheets.push({name,rows:parseWorksheet(content.toString('utf8'),shared).slice(0,2000)});
  }
  return sheets.sort((a,b)=>a.name.localeCompare(b.name));
}
function isPdfDocument(contentType, url, buffer) {
  return buffer.slice(0, 5).toString('ascii') === '%PDF-' ||
    String(contentType || '').toLowerCase().includes('application/pdf') ||
    /[.]pdf(?:[?#]|$)/i.test(String(url || ''));
}
async function extractPdfRows(buffer) {
  if (buffer.slice(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('PDF response does not have a valid PDF signature');
  }
  const parsed = await pdfParse(buffer, { max: 0 });
  const text = String(parsed && parsed.text || '')
    .replace(/[\x00]/g, '')
    .replace(/\r/g, '\n');
  const lines = text.split(/\n+/)
    .map(line => line.trim())
    .filter(Boolean)
    .slice(0, 12000);
  const rows = lines.map(line => {
    const columns = line.split(/\t+|\s{2,}/).map(cell => cell.trim()).filter(Boolean);
    if (columns.length > 1) return columns;
    const trailingValue = line.match(/^(.*?\S)\s+([-+]?[\(]?[0-9۰-۹٠-٩][0-9۰-۹٠-٩٬،,.٫]*\)?)\s*$/);
    return trailingValue ? [trailingValue[1], trailingValue[2]] : [line];
  });
  if (!rows.length) {
    throw new Error('PDF contains no extractable text; scanned PDFs require OCR');
  }
  return [{ name: 'pdf-text', rows }];
}
const METRIC_PATTERNS={
  revenue:['جمع درآمدهای عملیاتی','جمع درآمد عملیاتی','درآمدهای عملیاتی','درآمد عملیاتی','درآمد حاصل از فروش','درآمد فروش','فروش خالص','فروش','درآمد','operating revenue','revenue','sales'],
  operatingProfit:['سود (زیان) عملیاتی','سود زیان عملیاتی','سود و زیان عملیاتی','سود عملیاتی','سود عملیات','operating profit','operating income'],
  netProfit:['سود (زیان) خالص','سود زیان خالص','سود و زیان خالص','سود (زیان) خالص عملیات در حال تداوم','سود زیان خالص عملیات در حال تداوم','سود خالص سال','سود خالص','سود (زیان) دوره','net profit','net income'],
  assets:['جمع دارایی ها','جمع داراییها','جمع دارایی','دارایی های کل','داراییهای کل','جمع دارایی‌های غیرجاری و جاری','دارایی','total assets','assets'],
  liabilities:['جمع بدهی ها','جمع بدهیها','جمع بدهی','بدهی های کل','بدهیهای کل','جمع بدهی‌ها','بدهی','total liabilities','liabilities'],
  equity:['جمع حقوق مالکانه','حقوق صاحبان سهام','حقوق مالکانه','جمع حقوق صاحبان سهام','حقوق صاحبان سرمایه','حقوق مالکانه و بدهی','total equity','equity','shareholders equity'],
  cash:['موجودی نقد','وجه نقد','نقد و معادل نقد','موجودی نقد و بانک','cash and cash equivalents'],
  eps:['سود (زیان) خالص هر سهم','سود زیان خالص هر سهم','سود و زیان خالص هر سهم','سود پایه هر سهم','سود هر سهم','سود (زیان) هر سهم','eps','earnings per share']
};
const METRIC_PRIORITY={
  assets:['جمع دارایی ها','جمع داراییها','جمع دارایی','دارایی های کل','داراییهای کل','total assets','assets'],
  liabilities:['جمع بدهی ها','جمع بدهیها','جمع بدهی','بدهی های کل','بدهیهای کل','جمع بدهی‌ها','total liabilities','liabilities'],
  equity:['جمع حقوق مالکانه','حقوق صاحبان سهام','حقوق مالکانه','جمع حقوق صاحبان سهام','حقوق صاحبان سرمایه','total equity','equity'],
  revenue:['درآمدهای عملیاتی','درآمد عملیاتی','درآمد حاصل از فروش','درآمد فروش','فروش','درآمد','operating revenue','revenue','sales'],
  operatingProfit:['سود زیان عملیاتی','سود و زیان عملیاتی','سود عملیاتی','سود عملیات','operating profit','operating income'],
  netProfit:['سود زیان خالص','سود و زیان خالص','سود خالص','سود (زیان) دوره','net profit','net income'],
  eps:['سود پایه هر سهم','سود زیان خالص هر سهم','سود و زیان خالص هر سهم','سود هر سهم','eps','earnings per share'],
  cash:['موجودی نقد','وجه نقد','نقد و معادل نقد','موجودی نقد و بانک','cash and cash equivalents']
};
function metricPriority(metric,label){
  const normalized=normalizeMetricLabel(label);
  const patterns=METRIC_PRIORITY[metric]||[];
  const index=patterns.findIndex(p=>normalized===normalizeMetricLabel(p));
  if(index>=0)return 100-index;
  return patterns.some(p=>normalized.includes(normalizeMetricLabel(p)))?50:10;
}
function numericCandidates(cells,start,direction){
  const out=[];
  const step=direction>0?1:-1;
  for(let i=start+step,distance=1;i>=0&&i<cells.length&&distance<=10;i+=step,distance++){
    const raw=normalizeText(cells[i]);
    const value=parseNumber(raw);
    if(value===null)continue;
    const compact=normalizeDigits(raw).replace(/[٬،,\s]/g,'');
    const isYear=/(?:سال|year)/i.test(raw)||/^\d{4}[/-]\d{1,2}(?:[/-]\d{1,2})?$/.test(compact);
    const isSmallPeriod=/^[-+]?\d{1,2}$/.test(compact)&&Math.abs(value)<=12;
    let score=100-distance*8;
    if(isYear)score-=80;
    if(isSmallPeriod)score-=30;
    if(/[.]/.test(compact))score+=4;
    if(/ریال|میلیون|هزار|درصد|%/i.test(raw))score+=12;
    out.push({value,distance,score,isYear,isSmallPeriod,raw,index:i});
  }
  return out.sort((a,b)=>b.score-a.score);
}
function embeddedNumber(label){
  const text=normalizeText(label);
  const match=text.match(/(?:^|\s)([-+]?\(?\s*[۰-۹٠-٩0-9][۰-۹٠-٩0-9٬،,.]*\s*\)?)(?:\s*(?:ریال|میلیون|هزار|درصد|%))?\s*$/);
  return match?parseNumber(match[1]):null;
}
function isPlausibleMetricValue(metric, value) {
  if (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > 1e18) return false;
  if (['revenue', 'assets', 'liabilities'].includes(metric) && Number(value) <= 0) return false;
  return true;
}
function hasUsableFinancialMetrics(metrics) {
  if (!metrics || typeof metrics !== 'object') return false;
  const core = ['revenue', 'operatingProfit', 'netProfit', 'assets', 'liabilities', 'equity', 'eps'];
  return core.filter(key => metrics[key] && isPlausibleMetricValue(key, metrics[key].value)).length >= 2;
}
function findMetricValues(sheets){
  const currentPeriodHints=['دوره جاری','سال مالی جاری','جاری','current period','current year'];
  const comparisonPeriodHints=['دوره مشابه','سال مالی مشابه','دوره قبل','سال قبل','سال مالی قبل','comparative','prior period','previous year'];
  const scopeHints=[
    {key:'consolidated',patterns:['تلفیقی','صورتهای مالی تلفیقی','صورت مالی تلفیقی','consolidated']},
    {key:'standalone',patterns:['صورتهای مالی جداگانه','صورت مالی جداگانه','جداگانه','parent only','standalone']}
  ];
  const columnHintScore=(rows,rowIndex,columnIndex)=>{
    let score=0;
    for(let r=Math.max(0,rowIndex-6);r<rowIndex;r++){
      const text=normalizeText((rows[r]||[])[columnIndex]||'');
      if(!text)continue;
      const normalized=normalizeMetricLabel(text);
      if(currentPeriodHints.some(h=>normalized.includes(normalizeMetricLabel(h))))score+=32;
      if(comparisonPeriodHints.some(h=>normalized.includes(normalizeMetricLabel(h))))score-=30;
    }
    return score;
  };
  const identifyScope=(rows,from,to)=>{
    // Scope belongs to the statement header, not arbitrary text in the body.
    // In particular, "شرکت اصلی" may appear in cash-flow notes and must not
    // relabel an otherwise consolidated statement as standalone.
    const headerStart=Math.max(0,from-8);
    const headerEnd=Math.min(to,from+12,rows.length);
    const context=rows.slice(headerStart,headerEnd).flat().map(normalizeText).join(' ');
    const normalized=normalizeMetricLabel(context);
    const hits=scopeHints.filter(group=>group.patterns.some(p=>normalized.includes(normalizeMetricLabel(p)))).map(x=>x.key);
    return hits.length===1?hits[0]:(hits.length>1?'ambiguous':'unspecified');
  };
  const parseBlock=(sheet,rows,blockId,scope)=>{
    const best={};
    for(let rowIndex=0;rowIndex<rows.length;rowIndex++){
      const cells=(rows[rowIndex]||[]).map(normalizeText),normalizedCells=cells.map(normalizeMetricLabel);
      for(let i=0;i<cells.length;i++){
        const label=cells[i],normalizedLabel=normalizedCells[i];
        if(!normalizedLabel)continue;
        for(const [metric,patterns] of Object.entries(METRIC_PATTERNS)){
          if(!patterns.some(p=>{const pNorm=normalizeMetricLabel(p);return normalizedLabel===pNorm||normalizedLabel.includes(pNorm);}))continue;
          let candidates=numericCandidates(cells,i,1);
          if(!candidates.length)candidates=numericCandidates(cells,i,-1);
          // EPS is a monetary per-share value: ۱۴۷۰ ریال is not a year.
          candidates=candidates.filter(candidate=>(metric==='eps'||!candidate.isYear)&&isPlausibleMetricValue(metric,candidate.value));
          candidates=candidates.map(candidate=>({...candidate,score:candidate.score+columnHintScore(rows,rowIndex,candidate.index)})).sort((a,b)=>b.score-a.score);
          if(!candidates.length){
            const embedded=embeddedNumber(label);
            if(embedded!==null&&isPlausibleMetricValue(metric,embedded))candidates=[{value:embedded,distance:0,score:72,isYear:false,isSmallPeriod:false,index:i,raw:label}];
          }
          if(!candidates.length)continue;
          const chosen=candidates[0],priority=metricPriority(metric,label);
          const confidence=Math.max(0,Math.min(100,chosen.score+(priority-50)*0.35));
          const candidate={value:chosen.value,sheet:sheet.name,label,priority,distance:chosen.distance,confidence,blockId,scope,rawValue:chosen.raw||String(chosen.value),rowIndex,cellIndex:chosen.index};
          if(!best[metric]||candidate.confidence>best[metric].confidence)best[metric]=candidate;
        }
      }
    }
    const core=['revenue','operatingProfit','netProfit','assets','liabilities','equity','eps'];
    return {metrics:best,coverage:core.filter(k=>best[k]).length,confidence:Object.values(best).reduce((sum,item)=>sum+item.confidence,0),scope,blockId};
  };
  const sheetSelections=[];
  for(const sheet of sheets){
    const rows=sheet.rows||[];
    if(!rows.length)continue;
    const anchors=[];
    for(let i=0;i<rows.length;i++){
      const hasRevenue=(rows[i]||[]).map(normalizeText).some(cell=>{
        const normalized=normalizeMetricLabel(cell);
        return (METRIC_PATTERNS.revenue||[]).some(p=>normalized===normalizeMetricLabel(p));
      });
      if(hasRevenue)anchors.push(i);
    }
    const boundaries=anchors.length>1?anchors:[0],blocks=[];
    for(let b=0;b<boundaries.length;b++){
      const from=boundaries[b],to=anchors.length>1?(boundaries[b+1]??rows.length):rows.length;
      blocks.push(parseBlock(sheet,rows.slice(from,to),(sheet.name||'sheet')+':'+(from+1)+'-'+to,identifyScope(rows,from,to)));
    }
    blocks.sort((a,b)=>b.coverage-a.coverage||b.confidence-a.confidence);
    const topTwoHaveConflictingExplicitScopes=blocks.length>1&&['standalone','consolidated'].includes(blocks[0].scope)&&['standalone','consolidated'].includes(blocks[1].scope)&&blocks[0].scope!==blocks[1].scope;
    if(topTwoHaveConflictingExplicitScopes&&blocks[0].coverage===blocks[1].coverage&&Math.abs(blocks[0].confidence-blocks[1].confidence)<8)sheetSelections.push({ambiguous:true,blocks:blocks.slice(0,2)});
    else sheetSelections.push({ambiguous:false,selected:blocks[0]});
  }
  const selectedSheets=sheetSelections.filter(x=>x.selected),scopeCounts={};
  for(const item of selectedSheets){const s=item.selected.scope;if(s==='standalone'||s==='consolidated')scopeCounts[s]=(scopeCounts[s]||0)+1;}
  if(scopeCounts.standalone&&scopeCounts.consolidated&&scopeCounts.standalone===scopeCounts.consolidated)return {};
  const dominantScope=Object.entries(scopeCounts).sort((a,b)=>b[1]-a[1])[0]?.[0]||null,best={};
  for(const selection of selectedSheets){
    const block=selection.selected;
    if(dominantScope&&['standalone','consolidated'].includes(block.scope)&&block.scope!==dominantScope)continue;
    for(const [metric,candidate] of Object.entries(block.metrics)){
      const current=best[metric],scopePenalty=dominantScope&&candidate.scope!==dominantScope?20:0;
      const rank=candidate.confidence-scopePenalty+(candidate.scope===dominantScope?12:0);
      if(!current||rank>current._rank)best[metric]={...candidate,_rank:rank};
    }
  }
  const ambiguous=sheetSelections.some(x=>x.ambiguous)||selectedSheets.some(x=>x.selected.scope==='ambiguous');
  const result=Object.fromEntries(Object.entries(best).map(([k,v])=>[k,{value:v.value,sheet:v.sheet,label:v.label,confidence:v.confidence,priority:v.priority,distance:v.distance,blockId:v.blockId,scope:v.scope,rawValue:v.rawValue,rowIndex:v.rowIndex,cellIndex:v.cellIndex}]));
  // Ambiguous parallel blocks must not produce a seemingly complete financial dataset.
  if(ambiguous)return {};
  return result;
}
async function extractFinancialDataFromExcel(rawUrl){const downloaded=await downloadDocument(rawUrl);if(!looksLikeExcel(downloaded.contentType,downloaded.finalUrl,downloaded.buffer))throw new Error('CODAL attachment is not recognized as an Excel document');const sheets=extractExcelRows(downloaded.buffer);return{sourceType:'excel',url:downloaded.finalUrl,bytes:downloaded.bytes,sheetCount:sheets.length,metrics:findMetricValues(sheets)};}
async function extractFinancialDataFromAnnouncementLive(announcement){
  const candidates=[];
  const addCandidate=(url,type)=>{const value=String(url||'').trim();if(!value)return;let resolved;try{resolved=validateDocumentUrl(value)}catch(_error){return}if(!candidates.some(x=>x.url===resolved))candidates.push({url:resolved,type});};
  addCandidate(announcement&&(announcement.link_excel||announcement.linkExcel),'excel');
  addCandidate(announcement&&(announcement.linkAttachment||announcement.link_attachment),'attachment');
  addCandidate(announcement&&(announcement.link||announcement.url||announcement.link_report||announcement.linkReport),'report');
  addCandidate(announcement&&(announcement.linkPdf||announcement.link_pdf),'report');
  // CODAL relay can become unreliable when multiple document URLs are fetched concurrently.
  // Try the primary Excel document first and only fall back when it fails or has no metrics.
  const results=[];
  for(const candidate of candidates){
    try{
      const downloaded=await downloadDocument(candidate.url);
      const head=downloaded.buffer.slice(0,4096).toString('utf8');
      const isHtml=/text\/html|application\/html/i.test(downloaded.contentType)||/<(?:html|table|tr|td|th)\b/i.test(head);
      const isPdf=isPdfDocument(downloaded.contentType,downloaded.finalUrl,downloaded.buffer);
      if(candidate.type==='report'&&!isHtml&&!isPdf&&!looksLikeExcel(downloaded.contentType,downloaded.finalUrl,downloaded.buffer)){
        throw new Error('CODAL report response is not a readable HTML, PDF or Excel document');
      }
      const sheets=isPdf?await extractPdfRows(downloaded.buffer):extractExcelRows(downloaded.buffer);
      if(!sheets.length){
        const signature=downloaded.buffer.slice(0,8).toString('hex');
        if(signature==='d0cf11e0a1b11ae1')throw new Error('فایل XLS باینری قدیمی دریافت شد اما این نسخه از استخراج‌گر آن را پشتیبانی نمی‌کند.');
        if(isHtml)throw new Error('CODAL returned an HTML response without table rows or SpreadsheetML cells; no financial metrics can be extracted from this response.');
        throw new Error('Document response contains no extractable worksheet rows; it must not be cached as successful.');
      }
      const metrics=findMetricValues(sheets);
      if(hasUsableFinancialMetrics(metrics)){
        results.push({ok:true,item:{
          sourceType:isPdf?'pdf-text':(isHtml?'codal-html-report':'excel'),
          url:downloaded.finalUrl,
          bytes:downloaded.bytes,
          sheetCount:sheets.length,
          metrics,
          reason:candidate.type==='excel'?'استخراج مستقیم از فایل مالی CODAL انجام شد.':'استخراج از سند مالی CODAL انجام شد.'
        }});
        if(candidate.type==='excel') break;
      }else{
        results.push({ok:false,error:'استخراج '+candidate.type+' انجام شد اما شاخص عددی پیدا نشد.'});
      }
    }catch(error){
      results.push({ok:false,error:'استخراج '+candidate.type+': '+error.message});
    }
  }
  const extracted=results.filter(item=>item.ok).map(item=>item.item);
  const failures=results.filter(item=>!item.ok).map(item=>item.error);

  if(extracted.length){
    // Keep all successful sources so the caller can merge complementary
    // metrics from Excel and HTML instead of stopping at the first hit.
    const merged={};
    extracted.forEach((item, sourceIndex)=>{
      for(const [metric,value] of Object.entries(item.metrics||{})){
        if(!value||!isPlausibleMetricValue(metric,value.value))continue;
        const confidence=Number(value.confidence);
        const rank=(Number.isFinite(confidence)?confidence:0)+Math.max(0,10-sourceIndex);
        const current=merged[metric];
        if(current&&Number(current.selectionRank)>=rank)continue;
        merged[metric]={
          ...value,
          sourceUrl:item.url,
          sourceType:item.sourceType,
          sourceIndex,
          selectionRank:rank
        };
      }
    });
    return {
      available:true,
      sourceType:extracted.length===1?extracted[0].sourceType:'codal-financial-merged',
      url:extracted[0].url,
      bytes:extracted.reduce((sum,item)=>sum+(Number(item.bytes)||0),0),
      sheetCount:extracted.reduce((sum,item)=>sum+(Number(item.sheetCount)||0),0),
      metrics:merged,
      reason:'استخراج و تجمیع داده‌های معتبر از اسناد مالی CODAL انجام شد.'
    };
  }

  return {
    available:false,
    sourceType:candidates[0]?.type||null,
    reason:failures.join(' ')||'هیچ سند مالی قابل دریافت از CODAL در دسترس نیست.',
    metrics:{}
  };
}

function announcementKey(announcement) {
  const item = announcement && typeof announcement === 'object' ? announcement : {};
  const identity = [
    item.code, item.link, item.linkPdf || item.link_pdf, item.linkExcel || item.link_excel,
    item.dateSend || item.date_send, item.title, item.l18 || item.symbol
  ].map(value => String(value || '').trim()).join('|');
  return crypto.createHash('sha256').update(identity).digest('hex');
}

const financialDocumentFallbacks = new Map();

async function persistFinancialDocumentResult(key, result) {
  const status = result.available && Object.keys(result.metrics || {}).length ? 'AVAILABLE' : 'UNAVAILABLE';
  const metricsJson = JSON.stringify({ ...(result.metrics || {}), _extractorVersion: EXTRACTOR_VERSION });
  const sourceType = result.sourceType || null;
  const sourceUrl = result.url || null;
  const byteCount = Number(result.bytes || 0);
  const lastError = status === 'AVAILABLE' ? null : String(result.reason || 'No usable financial metrics').slice(0, 2000);
  await prisma.$executeRaw`IF EXISTS (SELECT 1 FROM dbo.CodalFinancialDocumentCache WHERE AnnouncementKey = ${key}) UPDATE dbo.CodalFinancialDocumentCache SET Status = ${status}, SourceType = ${sourceType}, SourceUrl = ${sourceUrl}, MetricsJson = ${metricsJson}, ByteCount = ${byteCount}, ExtractedAt = SYSUTCDATETIME(), LastError = ${lastError} WHERE AnnouncementKey = ${key} ELSE INSERT INTO dbo.CodalFinancialDocumentCache (AnnouncementKey, Status, SourceType, SourceUrl, MetricsJson, ByteCount, ExtractedAt, LastError) VALUES (${key}, ${status}, ${sourceType}, ${sourceUrl}, ${metricsJson}, ${byteCount}, SYSUTCDATETIME(), ${lastError})`;
}

async function extractFinancialDataFromAnnouncement(announcement, { allowLiveFallback = true } = {}) {
  const key = announcementKey(announcement);
  const rows = await prisma.$queryRaw`SELECT Status, SourceType, SourceUrl, MetricsJson, ByteCount, ExtractedAt, LastError FROM dbo.CodalFinancialDocumentCache WHERE AnnouncementKey = ${key}`;
  const row = rows[0] || null;
  let metrics = {};
  let cachedExtractorVersion = null;
  try {
    metrics = row && row.MetricsJson ? JSON.parse(row.MetricsJson) : {};
    cachedExtractorVersion = metrics && metrics._extractorVersion || null;
    if (metrics && Object.prototype.hasOwnProperty.call(metrics, '_extractorVersion')) delete metrics._extractorVersion;
  } catch (_) { metrics = {}; }
  // PDF text extraction can scramble CODAL table columns and produce plausible-looking but incorrect values.
  // When the announcement exposes its original Excel workbook, a PDF-derived cache entry is stale
  // and must be replaced from that structured source instead of being treated as complete.
  const hasExcelDocument = Boolean(announcement && String(announcement.link_excel || announcement.linkExcel || '').trim());
  const cachedPdfNeedsExcelRefresh = Boolean(row && String(row.SourceType || '').toLowerCase() === 'pdf-text' && hasExcelDocument);
  const cachedAvailable = row && String(row.Status) === 'AVAILABLE' && cachedExtractorVersion === EXTRACTOR_VERSION && hasUsableFinancialMetrics(metrics) && !cachedPdfNeedsExcelRefresh;
  if (cachedAvailable) {
    return {
      available: true, cached: true, pending: false,
      sourceType: row.SourceType || null,
      url: row.SourceUrl || null,
      bytes: Number(row.ByteCount || 0),
      extractedAt: row.ExtractedAt ? new Date(row.ExtractedAt).toISOString() : null,
      reason: 'داده مالی از کش مرکزی اسناد کدال خوانده شد.',
      metrics
    };
  }

  // A missing cache row (or an old UNAVAILABLE row) triggers a live document
  // fetch. A short retry window prevents every request from repeatedly hitting
  // CODAL when the same document is temporarily unavailable.
  const extractedAt = row && row.ExtractedAt ? new Date(row.ExtractedAt).getTime() : 0;
  const retryAfterMs = Math.max(5, Number(process.env.CODAL_DOCUMENT_FALLBACK_RETRY_MINUTES) || 30) * 60 * 1000;
  const cachedMetricsInvalid = Boolean(row && String(row.Status) === 'AVAILABLE' && (cachedExtractorVersion !== EXTRACTOR_VERSION || !hasUsableFinancialMetrics(metrics)));
  if (!cachedPdfNeedsExcelRefresh && !cachedMetricsInvalid && row && extractedAt && Date.now() - extractedAt < retryAfterMs) {
    return {
      available: false, cached: true, pending: false,
      sourceType: row.SourceType || null,
      url: row.SourceUrl || null,
      bytes: Number(row.ByteCount || 0),
      extractedAt: new Date(row.ExtractedAt).toISOString(),
      reason: row.LastError || 'سند مالی اخیراً بررسی شده اما داده عددی قابل استفاده نداشته است.',
      metrics
    };
  }

  if (!allowLiveFallback) return { available: false, cached: Boolean(row), pending: false, sourceType: row?.SourceType || null, url: row?.SourceUrl || null, bytes: Number(row?.ByteCount || 0), extractedAt: row?.ExtractedAt ? new Date(row.ExtractedAt).toISOString() : null, reason: 'DOCUMENT_NOT_CACHED_NETWORK_DISABLED', metrics };

  if (financialDocumentFallbacks.has(key)) return financialDocumentFallbacks.get(key);
  const fallbackTask = (async () => {
    try {
      const live = await extractFinancialDataFromAnnouncementLive(announcement);
      await persistFinancialDocumentResult(key, live);
      return {
        ...live,
        cached: false,
        pending: false,
        extractedAt: new Date().toISOString(),
        reason: live.available
          ? 'داده مالی به دلیل نبود داده معتبر در کش، مستقیماً از سند کدال دریافت و استخراج شد.'
          : live.reason || 'دریافت مستقیم سند کدال انجام شد اما داده عددی قابل استفاده استخراج نشد.'
      };
    } catch (error) {
      const failure = {
        available: false, cached: false, pending: false,
        sourceType: null, metrics: {},
        reason: 'دریافت مستقیم سند مالی از کدال ناموفق بود: ' + String(error.message || error)
      };
      try { await persistFinancialDocumentResult(key, failure); } catch (persistError) {
        console.error('[CODAL DOC CACHE] fallback result could not be persisted:', persistError.message || persistError);
      }
      return failure;
    } finally {
      financialDocumentFallbacks.delete(key);
    }
  })();
  financialDocumentFallbacks.set(key, fallbackTask);
  return fallbackTask;
}
let cacheRefreshRunning = false;
let cacheRefreshTimer = null;
const CACHE_BATCH_DELAY_MS = 15000;
function scheduleCacheRefresh(options = {}) {
  if (cacheRefreshTimer) return;
  cacheRefreshTimer = setTimeout(() => {
    cacheRefreshTimer = null;
    refreshFinancialDocumentCache(options).catch(error => console.error('[CODAL DOC CACHE] continuation failed:', error.message || error));
  }, CACHE_BATCH_DELAY_MS);
  if (typeof cacheRefreshTimer.unref === 'function') cacheRefreshTimer.unref();
}
async function refreshFinancialDocumentCache({ limit = 25, reason = 'manual' } = {}) {
  if (cacheRefreshRunning) return { success: true, skipped: true, reason: 'ALREADY_RUNNING' };
  cacheRefreshRunning = true;
  try {
  const max = Math.max(1, Math.min(50, Number(limit) || 25));
  const rows = await prisma.$queryRawUnsafe(
    "SELECT TOP (" + max + ") a.AnnouncementKey, a.PayloadJson FROM dbo.CodalSnapshotAnnouncement a INNER JOIN dbo.CodalSnapshotState s ON s.StateId = 1 AND s.ActiveSnapshotId = a.SnapshotId LEFT JOIN dbo.CodalFinancialDocumentCache c ON c.AnnouncementKey = a.AnnouncementKey WHERE (a.Category = '1' OR JSON_VALUE(a.PayloadJson, '$.category') = '1' OR a.Title LIKE N'%صورت%' OR a.Title LIKE N'%ترازنامه%' OR a.Title LIKE N'%سود و زیان%' OR a.Title LIKE N'%فعالیت ماهانه%' OR a.Title LIKE N'%گزارش مالی%' OR a.Title LIKE N'%پیش‌بینی سود%' OR a.Title LIKE N'%پیش بینی سود%') AND (NULLIF(JSON_VALUE(a.PayloadJson, '$.linkExcel'), '') IS NOT NULL OR NULLIF(JSON_VALUE(a.PayloadJson, '$.linkAttachment'), '') IS NOT NULL OR NULLIF(JSON_VALUE(a.PayloadJson, '$.link'), '') IS NOT NULL OR NULLIF(JSON_VALUE(a.PayloadJson, '$.linkPdf'), '') IS NOT NULL) AND (c.AnnouncementKey IS NULL OR (c.Status = 'UNAVAILABLE' AND c.ExtractedAt < DATEADD(day, -7, SYSUTCDATETIME())) OR (c.SourceType = 'pdf-text' AND (NULLIF(JSON_VALUE(a.PayloadJson, '$.linkExcel'), '') IS NOT NULL OR NULLIF(JSON_VALUE(a.PayloadJson, '$.link_excel'), '') IS NOT NULL)) OR (c.Status = 'AVAILABLE' AND ISNULL(JSON_VALUE(c.MetricsJson, '$._extractorVersion'), '') <> '2026-12-24-scope2')) ORDER BY CASE WHEN NULLIF(JSON_VALUE(a.PayloadJson, '$.linkExcel'), '') IS NOT NULL THEN 0 ELSE 1 END, a.PublishedAt DESC"
  );
  let processed = 0, available = 0, unavailable = 0;
  for (const row of rows) {
    let announcement;
    try { announcement = JSON.parse(row.PayloadJson); } catch (_) { continue; }
    let result;
    try {
      result = await extractFinancialDataFromAnnouncementLive(announcement);
    } catch (error) {
      result = { available: false, sourceType: null, url: null, bytes: 0, metrics: {}, reason: String(error.message || error).slice(0, 2000) };
    }
    const status = result.available && Object.keys(result.metrics || {}).length ? 'AVAILABLE' : 'UNAVAILABLE';
    const metricsJson = JSON.stringify(result.metrics || {});
    const sourceType = result.sourceType || null;
    const sourceUrl = result.url || null;
    const byteCount = Number(result.bytes || 0);
    const lastError = status === 'AVAILABLE' ? null : String(result.reason || 'No usable financial metrics').slice(0, 2000);
    await prisma.$executeRaw`IF EXISTS (SELECT 1 FROM dbo.CodalFinancialDocumentCache WHERE AnnouncementKey = ${row.AnnouncementKey}) UPDATE dbo.CodalFinancialDocumentCache SET Status = ${status}, SourceType = ${sourceType}, SourceUrl = ${sourceUrl}, MetricsJson = ${metricsJson}, ByteCount = ${byteCount}, ExtractedAt = SYSUTCDATETIME(), LastError = ${lastError} WHERE AnnouncementKey = ${row.AnnouncementKey} ELSE INSERT INTO dbo.CodalFinancialDocumentCache (AnnouncementKey, Status, SourceType, SourceUrl, MetricsJson, ByteCount, ExtractedAt, LastError) VALUES (${row.AnnouncementKey}, ${status}, ${sourceType}, ${sourceUrl}, ${metricsJson}, ${byteCount}, SYSUTCDATETIME(), ${lastError})`;
    processed += 1;
    if (status === 'AVAILABLE') available += 1; else unavailable += 1;
  }
  const summary = { success: true, processed, available, unavailable, limit: max, reason };
  console.log('[CODAL DOC CACHE] run completed reason=' + reason + ' processed=' + processed + ' available=' + available + ' unavailable=' + unavailable + ' limit=' + max);
  // Drain the active snapshot in bounded, sequential batches. A full batch means
  // more eligible financial announcements may remain; pause before continuing.
  if (rows.length >= max) scheduleCacheRefresh({ limit: max, reason: 'queue-continuation' });
  return summary;
  } finally {
    cacheRefreshRunning = false;
  }
}

let documentCacheTasks = [];
let financialCacheCompletedDate = '';
function tehranDateAndClock(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const values = {};
  for (const part of parts) if (part.type !== 'literal') values[part.type] = part.value;
  return { date: values.year + '-' + values.month + '-' + values.day, clock: values.hour + ':' + values.minute };
}
async function runFinancialCacheIfDue(reason) {
  const now = tehranDateAndClock();
  if (now.clock < '08:20' || financialCacheCompletedDate === now.date) return { success: true, skipped: true };
  const snapshotStatus = await codalSnapshot.getSnapshotStatus();
  const snapshotTime = snapshotStatus.state && snapshotStatus.state.LastSuccessAt;
  if (!snapshotTime || tehranDateAndClock(new Date(snapshotTime)).date !== now.date) {
    return { success: true, skipped: true, reason: 'TODAYS_CODAL_SNAPSHOT_NOT_READY' };
  }
  const result = await refreshFinancialDocumentCache({ limit: 25, reason });
  if (result && result.success && !result.skipped) financialCacheCompletedDate = now.date;
  return result;
}
function startFinancialDocumentCacheCron() {
  if (documentCacheTasks.length) return;
  const cron = require('node-cron');
  const recover = () => runFinancialCacheIfDue('missed-run-recovery').catch(error =>
    console.error('[CODAL DOC CACHE] recovery check failed:', error.message || error));
  documentCacheTasks = [
    cron.schedule('20 8 * * *', () => recover(), { timezone: 'Asia/Tehran' }),
    // Re-check after a missed tick or restart, but only after today's snapshot is active.
    cron.schedule('*/5 * * * *', () => recover(), { timezone: 'Asia/Tehran' })
  ];
  void recover();
  console.log('[CODAL DOC CACHE] scheduled daily at 08:20 Asia/Tehran with 5-minute missed-run recovery; sequential batches continue automatically');
}
function stopFinancialDocumentCacheCron() {
  for (const task of documentCacheTasks) task.stop();
  documentCacheTasks = [];
  if (cacheRefreshTimer) clearTimeout(cacheRefreshTimer);
  cacheRefreshTimer = null;
}

module.exports={normalizeDigits,normalizeText,normalizeMetricLabel,parseNumber,validateDocumentUrl,downloadDocument,extractZipEntries,parseHtmlWorkbook,extractExcelRows,isPdfDocument,extractPdfRows,findMetricValues,isPlausibleMetricValue,hasUsableFinancialMetrics,extractFinancialDataFromExcel,extractFinancialDataFromAnnouncement,refreshFinancialDocumentCache,startFinancialDocumentCacheCron,stopFinancialDocumentCacheCron};
