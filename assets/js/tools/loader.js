/* Loads third-party libraries on demand, only on pages that need them.
   Libraries come from cdnjs; user files are never sent anywhere. */
class LoadError extends Error {}

const Loader = (() => {
  const CDN = "https://cdnjs.cloudflare.com/ajax/libs/";
  const cache = {};
  const MSG = "Couldn't load a required library. Check your connection and try again.";

  const script = url => cache[url] || (cache[url] = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = url; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { delete cache[url]; s.remove(); reject(new LoadError(MSG)); };
    document.head.appendChild(s);
  }));

  // Some builds attach their global a moment after the script's load event
  const waitFor = async name => {
    for (let i = 0; i < 50 && !window[name]; i++) await new Promise(r => setTimeout(r, 100));
    if (!window[name]) throw new LoadError(MSG);
    return window[name];
  };

  return {
    async pdfLib() { await script(CDN + "pdf-lib/1.17.1/pdf-lib.min.js"); return waitFor("PDFLib"); },
    async pdfjs() {
      await script(CDN + "pdf.js/2.16.105/pdf.min.js");
      const lib = await waitFor("pdfjsLib");
      if (!lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = CDN + "pdf.js/2.16.105/pdf.worker.min.js";
      return lib;
    },
    async jszip() { await script(CDN + "jszip/3.10.1/jszip.min.js"); return waitFor("JSZip"); }
  };
})();
