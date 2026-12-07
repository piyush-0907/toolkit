/* PDF tools. Everything runs in the browser.
   pdf-lib edits PDFs (merge, split, rotate, images to PDF); pdf.js draws pages (to images, compress, unlock). */
(() => {
  const reg = (slug, fn) => { window.ToolRegistry[slug] = fn; };
  const base = f => f.name.replace(/\.[^.]+$/, "");
  const bytesOf = async f => new Uint8Array(await f.arrayBuffer());
  const pdfFile = (name, bytes) => ({ name, blob: new Blob([bytes], { type: "application/pdf" }) });
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  async function loadDoc(PDFLib, file) {
    try { return await PDFLib.PDFDocument.load(await bytesOf(file)); }
    catch (e) {
      if (/encrypt/i.test(e.message)) throw new UserError(`“${file.name}” is password-protected. Unlock it first.`);
      throw new UserError(`“${file.name}” couldn't be read. It may be damaged.`);
    }
  }

  async function openPdfJs(file, password) {
    const lib = await Loader.pdfjs();
    try { return await lib.getDocument({ data: await bytesOf(file), password: password || undefined }).promise; }
    catch (e) {
      if (e && e.name === "PasswordException")
        throw new UserError(e.code === 2 ? "That password is incorrect." : "This PDF is password-protected. Enter its password in the field above.");
      throw new UserError(`“${file.name}” couldn't be read. It may be damaged.`);
    }
  }

  // Draw one page to an image blob. Very large pages are scaled down to stay inside browser canvas limits.
  async function renderPage(pdf, n, scale, mime, quality) {
    const page = await pdf.getPage(n);
    let vp = page.getViewport({ scale });
    const MAX = 16e6;
    if (vp.width * vp.height > MAX) vp = page.getViewport({ scale: scale * Math.sqrt(MAX / (vp.width * vp.height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(vp.width)); canvas.height = Math.max(1, Math.round(vp.height));
    const c = canvas.getContext("2d");
    c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: c, viewport: vp, canvas }).promise;
    const blob = await new Promise(r => canvas.toBlob(r, mime, quality));
    canvas.width = canvas.height = 0;
    page.cleanup();
    return blob;
  }

  // Rebuild a PDF whose pages are JPEG pictures of the originals (same page sizes)
  async function rasterToPdf(PDFLib, pdf, { dpi, quality, progress }) {
    const out = await PDFLib.PDFDocument.create();
    for (let n = 1; n <= pdf.numPages; n++) {
      progress(`Page ${n} of ${pdf.numPages}`);
      const size = (await pdf.getPage(n)).getViewport({ scale: 1 });
      const blob = await renderPage(pdf, n, dpi / 72, "image/jpeg", quality);
      const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      out.addPage([size.width, size.height]).drawImage(img, { x: 0, y: 0, width: size.width, height: size.height });
    }
    return out.save();
  }

  // "1-3, 5, 8-10" -> [{label, pages:[0,1,2]}, ...] (pages are 0-based)
  function parseGroups(text, total) {
    const groups = [];
    for (const part of text.split(",").map(s => s.trim()).filter(Boolean)) {
      const m = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m) throw new UserError(`“${part}” isn't a valid page or range. Use numbers like 1-3, 5, 8-10.`);
      const a = +m[1], b = m[2] ? +m[2] : a;
      if (a < 1 || b < a || b > total) throw new UserError(`“${part}” is outside this PDF, which has ${plural(total, "page")}.`);
      groups.push({ label: a === b ? `${a}` : `${a}-${b}`, pages: Array.from({ length: b - a + 1 }, (_, k) => a - 1 + k) });
    }
    if (!groups.length) throw new UserError("Enter the pages you want, for example 1-3, 5, 8-10.");
    return groups;
  }

  /* ---------- Compress ---------- */
  // Quality steps from gentle to strong: [dpi, JPEG quality]
  // 24 steps, from [150 dpi, 82% quality] down to [48 dpi, 20% quality]
  const LADDER = Array.from({ length: 24 }, (_, i) => { const t = i / 23; return [Math.round(150 * Math.pow(48 / 150, t)), +(0.82 - 0.62 * t).toFixed(2)]; });

  // Get a PDF under `target` bytes with the least damage: try a lossless save first, then the gentlest image
  // settings that fit. A few sample pages predict the size so most files only need one or two full passes.
  async function compressToTarget(PDFLib, f, target, progress) {
    const light = await (await loadDoc(PDFLib, f)).save({ useObjectStreams: true });
    if (light.length <= target) return { bytes: light, fit: true, textKept: true };

    const pdf = await openPdfJs(f);
    const n = pdf.numPages;
    const sample = [...new Set([1, Math.ceil(n / 2), n])];
    const estimate = async k => {
      let sum = 0;
      for (const p of sample) sum += (await renderPage(pdf, p, LADDER[k][0] / 72, "image/jpeg", LADDER[k][1])).size;
      return (sum / sample.length) * n + 2000;
    };
    // Binary search for the gentlest step predicted to fit (sizes only shrink as steps get stronger)
    let lo = 0, hi = LADDER.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      progress("Finding the right quality…");
      if (await estimate(mid) <= target * 0.97) hi = mid; else lo = mid + 1;
    }
    for (let k = lo; ; k++) {
      const bytes = await rasterToPdf(PDFLib, pdf, { dpi: LADDER[k][0], quality: LADDER[k][1], progress: t => progress(`Compressing: ${t}`) });
      if (bytes.length <= target || k === LADDER.length - 1) return { bytes, fit: bytes.length <= target, textKept: false };
    }
  }

  reg("pdf-compressor", async ctx => {
    const level = ctx.value(0);
    const custom = level.startsWith("Custom"), light = level.startsWith("Light");
    let target = 0;
    if (custom) {
      const num = parseFloat(ctx.value(1));
      if (!(num > 0)) throw new UserError("Enter the size you want, for example 500 KB or 2 MB.");
      target = Math.round(num * (ctx.value("1u") === "MB" ? 1048576 : 1024));
    }
    const [dpi, quality] = level.startsWith("Maximum") ? [96, 0.5] : [144, 0.7];
    const PDFLib = await Loader.pdfLib();
    const files = [], notes = [];
    let before = 0, after = 0;
    for (const [i, f] of ctx.files.entries()) {
      const tag = ctx.files.length > 1 ? `File ${i + 1} of ${ctx.files.length}: ` : "";
      const progress = t => ctx.progress(tag + t);
      progress(`Working on ${f.name}`);
      if (custom && f.size <= target) { notes.push(`“${f.name}” is already ${UI.size(f.size)}, which is under your target. Nothing to do.`); continue; }
      let out, fit = true, textKept = light;
      if (custom) ({ bytes: out, fit, textKept } = await compressToTarget(PDFLib, f, target, progress));
      else if (light) out = await (await loadDoc(PDFLib, f)).save({ useObjectStreams: true });
      else out = await rasterToPdf(PDFLib, await openPdfJs(f), { dpi, quality, progress });

      if (out.length >= f.size) { notes.push(`“${f.name}” couldn't be made smaller than its current ${UI.size(f.size)}.${light ? " Try a stronger option." : ""}`); continue; }
      files.push(pdfFile(`${base(f)}-compressed.pdf`, out)); before += f.size; after += out.length;
      if (custom && !fit) notes.push(`“${f.name}”: the smallest readable version is ${UI.size(out.length)}, above your ${UI.size(target)} target. Going lower would make the pages unreadable.`);
      else if (custom && textKept) notes.push(`“${f.name}” met your target without touching the pages, so its text is still selectable.`);
    }
    const summary = files.length
      ? `Reduced ${UI.size(before)} to ${UI.size(after)} (${Math.round((1 - after / before) * 100)}% smaller).`
      : "No smaller file was made.";
    return { summary, files, notes, zipName: "compressed-pdfs.zip" };
  });

  /* ---------- Merge ---------- */
  reg("pdf-merger", async ctx => {
    if (ctx.files.length < 2) throw new UserError("Add at least two PDF files to merge.");
    const PDFLib = await Loader.pdfLib();
    const merged = await PDFLib.PDFDocument.create();
    for (const [i, f] of ctx.files.entries()) {
      ctx.progress(`Adding file ${i + 1} of ${ctx.files.length}`);
      const doc = await loadDoc(PDFLib, f);
      (await merged.copyPages(doc, doc.getPageIndices())).forEach(p => merged.addPage(p));
    }
    const bytes = await merged.save();
    return { summary: `Merged ${plural(ctx.files.length, "file")} into one PDF with ${plural(merged.getPageCount(), "page")}.`, files: [pdfFile("merged.pdf", bytes)] };
  });

  /* ---------- Split ---------- */
  reg("pdf-splitter", async ctx => {
    const f = ctx.files[0];
    const PDFLib = await Loader.pdfLib();
    const src = await loadDoc(PDFLib, f);
    const total = src.getPageCount();
    const mode = ctx.value(0);
    let groups, merge = false;
    if (mode.startsWith("Every")) groups = src.getPageIndices().map(i => ({ label: `${i + 1}`, pages: [i] }));
    else { groups = parseGroups(ctx.value(1), total); merge = mode.startsWith("Extract"); }
    if (merge) groups = [{ label: "extract", pages: groups.flatMap(g => g.pages) }];

    const files = [];
    for (const [i, g] of groups.entries()) {
      ctx.progress(`Creating file ${i + 1} of ${groups.length}`);
      const doc = await PDFLib.PDFDocument.create();
      (await doc.copyPages(src, g.pages)).forEach(p => doc.addPage(p));
      const name = merge ? `${base(f)}-extract.pdf` : `${base(f)}-page${g.pages.length > 1 ? "s" : ""}-${g.label}.pdf`;
      files.push(pdfFile(name, await doc.save()));
    }
    return { summary: `Created ${plural(files.length, "file")} from ${plural(total, "page")}.`, files, zipName: `${base(f)}-split.zip` };
  });

  /* ---------- Images to PDF ---------- */
  async function embedImage(doc, f) {
    try {
      if (f.type === "image/jpeg") return await doc.embedJpg(await bytesOf(f));
      if (f.type === "image/png") return await doc.embedPng(await bytesOf(f));
    } catch (_) { /* fall through to the canvas route */ }
    try {  // WebP and anything else the browser can decode: redraw on white and save as JPEG
      const bmp = await createImageBitmap(f);
      const canvas = document.createElement("canvas");
      canvas.width = bmp.width; canvas.height = bmp.height;
      const c = canvas.getContext("2d");
      c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(bmp, 0, 0);
      const blob = await new Promise(r => canvas.toBlob(r, "image/jpeg", 0.92));
      return await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    } catch (_) { throw new UserError(`“${f.name}” couldn't be read as an image.`); }
  }

  reg("image-to-pdf", async ctx => {
    const PDFLib = await Loader.pdfLib();
    const doc = await PDFLib.PDFDocument.create();
    const size = ctx.value(0), orient = ctx.value(1);
    for (const [i, f] of ctx.files.entries()) {
      ctx.progress(`Adding image ${i + 1} of ${ctx.files.length}`);
      const img = await embedImage(doc, f);
      let pw, ph, w = img.width, h = img.height, x = 0, y = 0, dw, dh;
      if (size.startsWith("Fit")) { pw = dw = w * 0.75; ph = dh = h * 0.75; }
      else {
        [pw, ph] = size.startsWith("A4") ? [595.28, 841.89] : [612, 792];
        const landscape = orient.startsWith("Land") || (orient.startsWith("Auto") && w > h);
        if (landscape) [pw, ph] = [ph, pw];
        const m = 24, k = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h);
        dw = w * k; dh = h * k; x = (pw - dw) / 2; y = (ph - dh) / 2;
      }
      doc.addPage([pw, ph]).drawImage(img, { x, y, width: dw, height: dh });
    }
    return { summary: `Created a PDF with ${plural(ctx.files.length, "page")}.`, files: [pdfFile("images.pdf", await doc.save())] };
  });

  /* ---------- PDF to images ---------- */
  reg("pdf-to-image", async ctx => {
    const f = ctx.files[0];
    const pdf = await openPdfJs(f);
    const n = pdf.numPages;
    if (n > 100) throw new UserError(`This PDF has ${n} pages. Please use PDF Splitter first, then convert up to 100 pages at a time.`);
    const [mime, ext] = ctx.value(0) === "PNG" ? ["image/png", "png"] : ["image/jpeg", "jpg"];
    const dpi = ctx.value(1).startsWith("High") ? 200 : 150;
    const files = [];
    for (let p = 1; p <= n; p++) {
      ctx.progress(`Rendering page ${p} of ${n}`);
      files.push({ name: `${base(f)}-page-${p}.${ext}`, blob: await renderPage(pdf, p, dpi / 72, mime, 0.92) });
    }
    return { summary: `Converted ${plural(n, "page")} to ${ext.toUpperCase()} images.`, files, zipName: `${base(f)}-images.zip` };
  });

  /* ---------- Rotate ---------- */
  reg("rotate-pdf", async ctx => {
    const f = ctx.files[0];
    const PDFLib = await Loader.pdfLib();
    const doc = await loadDoc(PDFLib, f);
    const r = ctx.value(0), which = ctx.value(1);
    const delta = r.startsWith("180") ? 180 : r.includes("counter") ? 270 : 90;
    let count = 0;
    doc.getPages().forEach((p, i) => {
      const isOdd = i % 2 === 0;  // page 1, 3, 5...
      if ((which.startsWith("Odd") && !isOdd) || (which.startsWith("Even") && isOdd)) return;
      p.setRotation(PDFLib.degrees((((p.getRotation().angle + delta) % 360) + 360) % 360));
      count++;
    });
    return { summary: `Rotated ${plural(count, "page")}.`, files: [pdfFile(`${base(f)}-rotated.pdf`, await doc.save())] };
  });

  /* ---------- Unlock ---------- */
  reg("unlock-pdf", async ctx => {
    const f = ctx.files[0];
    const PDFLib = await Loader.pdfLib();
    const pdf = await openPdfJs(f, ctx.value(0));
    const bytes = await rasterToPdf(PDFLib, pdf, { dpi: 150, quality: 0.85, progress: ctx.progress });
    return { summary: `Created an unlocked copy with ${plural(pdf.numPages, "page")}.`, files: [pdfFile(`${base(f)}-unlocked.pdf`, bytes)] };
  });
})();
