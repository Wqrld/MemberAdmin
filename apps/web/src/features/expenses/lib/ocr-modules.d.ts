/** Paths of the self-hosted Tesseract files, emitted by `vite/ocr-assets-plugin.ts`. */
declare module "virtual:ocr-assets" {
  const paths: { workerPath: string; corePath: string; langPath: string }
  export default paths
}

/** The browser ESM build of Tesseract.js; the package's own types describe it. */
declare module "tesseract.js/dist/tesseract.esm.min.js" {
  const Tesseract: typeof import("tesseract.js")
  export default Tesseract
}

/** pdf.js's modern build; the package's own types describe it. */
declare module "pdfjs-dist/build/pdf.mjs" {
  export * from "pdfjs-dist"
}
