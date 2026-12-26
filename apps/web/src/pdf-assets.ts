/**
 * Where the build puts the files PDF.js loads on demand: picture decoders, character maps
 * and symbol fonts. The build fails if the installed PDF.js has another version.
 */
export const pdfAssetVersion = '6.5.438';
export const pdfAssetFolder = `assets/pdfjs-${pdfAssetVersion}`;

/** A Legal page scanned at 600 dpi has 43 million pixels. Pictures beyond this are left out with a warning. */
export const maxImagePixels = 45_000_000;
