/** Lädt pdf.js samt Worker. Nur über `import()` verwenden, damit die Bibliothek ein eigener Chunk bleibt. */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjs };
