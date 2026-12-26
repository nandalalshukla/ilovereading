# Asset licences

Checked on 2026-12-24 against the packages in `node_modules`, the production build and the linked official pages. This is an engineering inventory, not legal advice. "Unverified" means the official terms could not be read or a question is still open.

## Shipping today

| Asset | Version | Licence | Source | In the build |
| --- | --- | --- | --- | --- |
| Open English WordNet 2026+ (dictionary) | `2026-edition` | CC BY 4.0, plus the WordNet License for the Princeton data | [Project](https://github.com/globalwordnet/english-wordnet), [LICENSE.md](https://github.com/globalwordnet/english-wordnet/blob/2026-edition/LICENSE.md), [WNDB_License.txt](https://github.com/globalwordnet/english-wordnet/blob/2026-edition/WNDB_License.txt) | `dictionary/en/`, with both licence texts in `LICENSE.txt` |
| pdfjs-dist | 6.5.438 | Apache-2.0 | [mozilla/pdf.js](https://github.com/mozilla/pdf.js) | Library and worker |
| OpenJPEG, with Mozilla's wrapper | from pdfjs-dist 6.5.438 | BSD 2-Clause, both | `wasm/LICENSE_OPENJPEG` and `LICENSE_PDFJS_OPENJPEG` in the package | `openjpeg.wasm`, decodes JPEG 2000 |
| PDFium decoders, with Mozilla's wrapper | from pdfjs-dist 6.5.438 | BSD 3-Clause, wrapper Apache-2.0 | `wasm/LICENSE_JBIG2` and `LICENSE_PDFJS_JBIG2` in the package | `jbig2.wasm`, decodes JBIG2 and fax pictures |
| qcms, with Mozilla's wrapper | from pdfjs-dist 6.5.438 | MIT, both | `wasm/LICENSE_QCMS` and `LICENSE_PDFJS_QCMS` in the package | `qcms_bg.wasm`, applies colour profiles |
| Adobe character maps | from pdfjs-dist 6.5.438 | BSD 3-Clause | `cmaps/LICENSE` in the package | 168 `.bcmap` files |
| Foxit fonts | from pdfjs-dist 6.5.438 | BSD 3-Clause, from PDFium | `standard_fonts/LICENSE_FOXIT` in the package | `Foxit*.pfb`, replace standard fonts that a file does not contain |
| tesseract.js | 7.0.0 | Apache-2.0 | [naptha/tesseract.js](https://github.com/naptha/tesseract.js) | Worker, notices in `licenses/ocr/` |
| tesseract.js-core | 7.0.0 | Apache-2.0 | [naptha/tesseract.js-core](https://github.com/naptha/tesseract.js-core) | Scalar and SIMD LSTM cores, notices in `licenses/ocr/` |
| @tesseract.js-data/eng, `4.0.0_best_int` | 1.0.0 | Package metadata says MIT, no licence file in the package. The upstream model is Apache-2.0 | [naptha/tessdata](https://github.com/naptha/tessdata), [tessdata_best LICENSE](https://github.com/tesseract-ocr/tessdata_best/blob/main/LICENSE) | English model |
| react, react-dom | 19.3.1 | MIT | [react/react](https://github.com/react/react) | Main bundle |
| scheduler (through react-dom) | 0.28.0 | MIT | [react/react](https://github.com/react/react) | Main bundle |
| hash-wasm | 4.13.0 | MIT | [Daninet/hash-wasm](https://github.com/Daninet/hash-wasm) | Storage import worker |
| DejaVu Sans, as a picture in the scan fixtures | 2.37 | Bitstream Vera licence, DejaVu changes public domain | [dejavu-fonts](https://dejavu-fonts.github.io/), [text](../fixtures/DEJAVU-LICENSE.txt) | Rendered text inside sample PDFs. No font file |

The build writes the licence texts of react, react-dom, scheduler, hash-wasm, pdfjs-dist and the five PDF.js parts above to `licenses/THIRD-PARTY.txt`. Every view links to it as "Open-source licences" and to the OCR notice as "Text recognition licences". Both are saved for offline use. The list of packages in `apps/web/build/offline-bundle.ts` is kept by hand, so add a package there when the app starts to bundle it.

`page-flip` 2.0.7 (MIT) was tried for the page turn, rejected and removed, see [ADR 0007](adr/0007-pagination-and-page-turn.md). It is not a dependency and not in the build.

### Libraries inside the OCR cores

`tesseract.js-core` is one WebAssembly program built from several projects. The versions are the submodule commits of its [`v7.0.0` tag](https://github.com/naptha/tesseract.js-core/tree/v7.0.0). The notice is `apps/web/public/licenses/ocr/NOTICE.txt`, with the licence texts in `CORE-LIBRARIES.txt` beside it.

| Library | Licence | In the two LSTM cores we ship |
| --- | --- | --- |
| Tesseract, a [modified fork](https://github.com/Balearica/tesseract) | Apache-2.0 | Yes |
| Leptonica | BSD 2-Clause style | Yes, its messages or data are in both files |
| libjpeg 9a | Independent JPEG Group licence | Yes, same evidence |
| giflib | MIT | Yes, same evidence |
| libpng | PNG Reference Library License 2 | Yes, same evidence |
| libtiff | libtiff licence | Yes, same evidence |
| libwebp | BSD 3-Clause, with a patent grant | Yes, same evidence |
| zlib | zlib licence | Yes, same evidence |
| Emscripten runtime, musl, LLVM libc++, libc++abi and compiler-rt | MIT or NCSA, MIT, Apache-2.0 with LLVM exceptions | Part of every Emscripten build. Version 4.0.15 comes from the build script and is **unverified** in the binary |
| OpenLibm | MIT, ISC, BSD 2-Clause and FDLIBM terms | **Unverified.** The build compiles it, but no link step names it and no trace was found. The notice is kept in case |

The published files were not rebuilt from source, so nobody has shown that they match these commits.

### Gaps to close before a public release

1. **Two parts of the OCR core are unverified.** See the table above. A rebuild from source would settle them.
2. **Liberation Sans is not shipped.** PDF.js includes these four files under **GPL v2 with a font exception**. Without them a file that names Helvetica or Arial but does not contain it is drawn in a system font, so its picture can look slightly different. The text is not affected. The owner should decide whether to ship them. The QuickJS interpreter and the `iccs` profiles are not shipped either, because the reader does not ask for them.
3. **The English model has two licence statements.** Treat it as Apache-2.0, as the notice already does, and ask upstream to add a licence file.

## Dictionary: which dataset and why

| | Open English WordNet 2026+ | Princeton WordNet 3.1 | Wiktionary through Kaikki |
| --- | --- | --- | --- |
| Licence | CC BY 4.0 and the WordNet License | WordNet License | CC BY-SA 4.0 and GFDL |
| Duties | Credit both teams, keep the notices, link the licence, say what changed | Keep the notice and disclaimer on all copies. No use of the Princeton name in advertising | Same as CC BY, and adapted data must stay under CC BY-SA |
| Size | 161,925 words, 120,579 synsets, 10.6 MB zip | 159,015 words, 117,791 synsets, 16.4 MB tar.gz (database files) | 3.2 GB of post-processed JSON lines |
| Coverage | Nouns, verbs, adjectives, adverbs and curated names. No grammar words | Same kinds of words, last updated in 2011 | Broadest, with grammar words and slang |
| Definitions | Princeton's short glosses, with corrections and new words each year | Consistent, but dated | Uneven, community written, needs filtering |

Word counts come from the [project README](https://github.com/globalwordnet/english-wordnet/blob/2026-edition/README.md). The Wiktionary size comes from [Kaikki](https://kaikki.org/dictionary/English/index.html). Definition quality is a judgement from reading samples, not a measurement.

**Verdict: Open English WordNet 2026+ may be redistributed inside the app, including commercially, with attribution.**

- Project licence: "You may share and adapt this resource providing attribution is given to both Princeton WordNet and the Open English Wordnet team."
- Princeton's terms, from `LICENSE` in the [official WordNet 3.0 archive](https://wordnetcode.princeton.edu/3.0/WordNet-3.0.tar.gz) and the header of the [3.1 files](https://wordnetcode.princeton.edu/wn3.1.dict.tar.gz): "Permission to use, copy, modify and distribute this software and database and its documentation for any purpose and without fee or royalty is hereby granted, provided that you agree to comply with the following copyright notice and statements, including the disclaimer, and that the same appear on ALL copies". Also: "The name of Princeton University or Princeton may not be used in advertising or publicity pertaining to distribution of the software and/or database."
- [CC BY 4.0, section 3(a)](https://creativecommons.org/licenses/by/4.0/legalcode.txt) asks for the creator, copyright notice, licence notice, disclaimer reference and a link, and to "indicate if You modified the Licensed Material". The panel shows the credit, the change note and a link to the full text in the pack.
- Wiktionary: "[dual-licensed](https://en.wiktionary.org/wiki/Wiktionary:Copyrights) to the public under both the Creative Commons Attribution-ShareAlike 4.0 International License (CC-BY-SA) and the GNU Free Documentation License (GFDL)". [CC BY-SA 4.0, section 3(b)](https://creativecommons.org/licenses/by-sa/4.0/legalcode.txt) requires the adapted data to carry the same licence. That is workable for a separate pack, but it adds a duty we do not need.

Two decisions keep the rights clean:

- **Pronunciations are left out.** The dataset has 33,000 of them. Its [issue 659](https://github.com/globalwordnet/english-wordnet/issues/659) credits work by Thierry Declerck and colleagues, whose [paper](https://aclanthology.org/2021.gwc-1.33) takes them from Wiktionary. Whether the share-alike terms still apply is unverified.
- **Short author quotations** (about 1,100 examples, such as one by John Galsworthy) come with the dataset and are shown with the author's name. The project licenses the collection. It does not say how each quotation was cleared.

The Princeton [licence web page](https://wordnet.princeton.edu/license-and-commercial-use) blocks automated reading, so the quotes above come from the official archives.

## Candidates, nothing downloaded

### Reading fonts

All five licence files were read in the official repositories. The [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/) allows bundling, embedding and redistribution with software if the copyright notice and licence travel along. The font may not be sold by itself, and a modified version may not use a reserved name.

| Font | Use | Licence file | In-app redistribution | Open questions |
| --- | --- | --- | --- | --- |
| Literata | Long reading, serif | [OFL](https://github.com/googlefonts/literata/blob/main/OFL.txt), no reserved name | Yes | Size of the variable font after subsetting |
| Source Serif 4 | Second serif | [OFL](https://github.com/adobe-fonts/source-serif/blob/release/LICENSE.md), reserved name "Source" | Yes | Subsetting may count as a modified version, so ship the official WOFF2 files or rename |
| Atkinson Hyperlegible Next | Low vision | [OFL](https://github.com/googlefonts/atkinson-hyperlegible-next/blob/main/OFL.txt), no reserved name | Yes | None |
| OpenDyslexic | Reader preference | [OFL](https://github.com/antijingoist/opendyslexic/blob/master/OFL.txt), reserved name "OpenDyslexic" | Yes | Same subsetting question. Offer it as a preference and make no medical claim |
| Inter | Interface | [OFL](https://github.com/rsms/inter/blob/master/LICENSE.txt), no reserved name | Yes | System fonts may be enough |

### Scene images: rainy evening, traditional library, forest retreat, midnight focus

| Source | Licence | In-app redistribution | Open questions |
| --- | --- | --- | --- |
| Original artwork, commissioned or made by the owner | Written assignment or licence | Yes, if the contract says so | Best fit for four matching scenes. Needs a budget and a contract |
| [Poly Haven](https://polyhaven.com/license) HDRIs | CC0. "You can redistribute them, share them around, include them when sharing your own work, or even in a product you sell." | Yes | Suitable views must be found and rendered to flat images |
| [Rijksmuseum](https://www.rijksmuseum.nl/en/research/conduct-research/data/policy) | Public domain or CC0, marked per object | Yes, for objects with that mark | Check each object page |
| The Met Open Access, National Gallery of Art | Unverified. Both sites refused an automated read | Unverified | Read the terms by hand, then check each object |
| Unsplash, Pixabay | Unverified. Both sites refused an automated read | Unverified | They use their own licences, not CC0. Read the limits on redistribution, and releases for people and places |

### Ambient audio: rain, library room, forest, night

| Source | Licence | In-app redistribution | Open questions |
| --- | --- | --- | --- |
| Own field recordings | Owner's copyright | Yes | Needs time and equipment. No third-party claims |
| [Freesound](https://freesound.org/help/faq/), CC0 files only | CC0, set per file by the uploader | Yes for CC0. CC BY needs credit. CC BY-NC does not fit a later paid app | Save the file page and licence on the download date. An uploader can be wrong about their rights |
| [US National Park Service sound gallery](https://www.nps.gov/subjects/sound/gallery.htm) | "The files are in the public domain and may be downloaded. Enjoy, and please give the appropriate credit." | Yes, with credit | Clips may be too short to loop. Public domain status outside the US is unverified |
| BBC Sound Effects | Unverified. The licence text could not be read | Unverified | Read the terms by hand before considering it |

### Paper textures

| Source | Licence | In-app redistribution | Open questions |
| --- | --- | --- | --- |
| CSS or generated noise | Ours | Yes | Smallest option. Try it first |
| [ambientCG](https://docs.ambientcg.com/license/) | CC0. "You can copy, modify, distribute and perform the assets, even for commercial purposes, all without asking permission." | Yes | Choose files and compress them |
| [Poly Haven textures](https://polyhaven.com/license) | CC0, as above | Yes | Same |

For every file that is chosen, record the page address, author, licence, download date and SHA-256 here before it enters the repository.
