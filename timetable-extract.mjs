const weekdayNames = [
  ['Monday','mon','monday','dushanba','понедельник','пн'],
  ['Tuesday','tue','tuesday','seshanba','вторник','вт'],
  ['Wednesday','wed','wednesday','chorshanba','среда','ср'],
  ['Thursday','thu','thursday','payshanba','четверг','чт'],
  ['Friday','fri','friday','juma','пятница','пт'],
  ['Saturday','sat','saturday','shanba','суббота','сб']
];
function weekdayName(value) {
  const word = value.toLowerCase().replace(/[^\p{L}]/gu,'');
  return weekdayNames.find(names => names.slice(1).includes(word))?.[0];
}

// Use the actual heading positions, never the index of a nonempty cell.
export function tagTable(words, carried = {}) {
  const rows = [];
  for (const word of words.filter(word => word.text.trim()).sort((a,b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - word.y) <= Math.max(2,word.height * 0.55)) row.words.push(word);
    else rows.push({y:word.y,words:[word]});
  }
  const lines = [];
  for (const row of rows) {
    row.words.sort((a,b) => a.x - b.x);
    const headings = row.words.filter(word => weekdayName(word.text)).map(word => ({
      day:weekdayName(word.text), x:word.x + word.width / 2
    }));
    if (headings.length >= 2) carried.columns = headings;
    const cols = carried.columns;
    if (!cols || headings.length >= 2) { lines.push(row.words.map(w => w.text).join(' ')); continue; }
    const firstEdge = cols[0].x - (cols[1].x - cols[0].x) / 2;
    const cells = new Map();
    for (const word of row.words) {
      const center = word.x + word.width / 2;
      const day = center < firstEdge ? '' : cols.reduce((a,b) => Math.abs(center-a.x) <= Math.abs(center-b.x) ? a : b).day;
      cells.set(day,[...(cells.get(day) || []),word.text]);
    }
    lines.push([...cells].map(([day,parts]) => (day ? '[' + day + '] ' : '') + parts.join(' ')).join(' | '));
  }
  return lines.join('\n');
}

export async function timetableDocumentText(file, progress) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (['txt','csv','json'].includes(ext)) return file.text();
  const columns = {};
  let worker;
  async function ocr(image) {
    if (!worker) {
      const {default:Tesseract} = await import('./vendor/timetable/tesseract.esm.min.js');
      const assets = new URL('./vendor/timetable/',import.meta.url);
      worker = await Tesseract.createWorker('eng+rus+uzb',1,{
        workerPath:new URL('worker.min.js',assets).href, workerBlobURL:false,
        corePath:new URL('tesseract-core-lstm.js',assets).href, langPath:assets.href
      });
      await worker.setParameters({tessedit_pageseg_mode:'11'});
    }
    const {data} = await worker.recognize(image,{}, {blocks:true});
    const words = (data.blocks || []).flatMap(block => block.paragraphs.flatMap(p => p.lines.flatMap(line => line.words)));
    return tagTable(words.map(w => ({text:w.text,x:w.bbox.x0,y:(w.bbox.y0+w.bbox.y1)/2,
      width:w.bbox.x1-w.bbox.x0,height:w.bbox.y1-w.bbox.y0})),columns);
  }
  try {
    if (['png','jpg','jpeg'].includes(ext)) return await ocr(file);
    if (ext !== 'pdf') throw new Error('Choose a PDF, image, CSV, text or JSON file.');
    const pdfjs = await import('./vendor/timetable/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/timetable/pdf.worker.min.mjs',import.meta.url).href;
    const pdf = await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false}).promise;
    try {
      const pages = [];
      for (let number=1; number<=pdf.numPages; number++) {
        progress('Reading page ' + number + ' of ' + pdf.numPages + '…');
        const page = await pdf.getPage(number);
        const viewport = page.getViewport({scale:1});
        const {items} = await page.getTextContent();
        const words = items.filter(i => i.str?.trim()).flatMap(item => {
          const [x,y] = viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
          return Array.from(item.str.matchAll(/\S+/g), match => ({text:match[0],
            x:x + item.width * match.index / item.str.length,y,width:item.width * match[0].length / item.str.length,height:item.height}));
        });
        if (words.length >= 5) pages.push(tagTable(words,columns));
        else {
          const size = page.getViewport({scale:2}), canvas = document.createElement('canvas');
          canvas.width = Math.ceil(size.width); canvas.height = Math.ceil(size.height);
          await page.render({canvas,viewport:size}).promise;
          pages.push(await ocr(canvas));
        }
      }
      return pages.join('\n');
    } finally { await pdf.destroy(); }
  } finally { if (worker) await worker.terminate(); }
}
