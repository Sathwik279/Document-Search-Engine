# Document Search

Document Search is a Chrome extension for finding text in the webpage or selectable-text PDF you currently have open. It builds a local search index so you can search large documents without repeatedly scanning all their text.

## How it works

1. Open a webpage or PDF and open the extension's side panel.
2. The extension extracts text from the page, or reads PDF text locally with PDF.js.
3. It builds search indexes, including a B-tree-based term index, and saves the document text and indexes in the browser's local IndexedDB storage.
4. Search the document and expand matching pages to see occurrences and context. Reopening the same document can restore its saved index; use Refresh to rebuild it.

The Exact mode supports phrases, prefixes, and a single `*` wildcard. BM25, TF-IDF, Related, and Hybrid modes provide ranked results.

## Benchmarks

The figures below compare searching with Chrome's default PDF search against this extension's index-build time and search time after indexing. These are the supplied benchmark results; actual timings depend on the device and document.

| Corpus | Chrome default PDF search | Extension index build | Extension search after indexing |
| --- | ---: | ---: | ---: |
| 100K words | 9 s | 1.66 s | 0 ms |
| 250K words | 51 s | 3 s | 0 ms |
| 500K words | 4 min 11 s | 6 s | 100 ms |
| 1M words | 20 min | 12 s | 100 ms |

At 1M words, the reported 100 ms indexed search is about 12,000x faster than Chrome's 20-minute default PDF search. Index build is a one-time cost per document unless you refresh it; extraction and saving are not included in the build times.

## Try it

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Choose **Load unpacked** and select the `ExtensionSearch` folder.
3. Open a webpage or selectable-text PDF, then click the extension icon to open the side panel.
4. Enter a query. The index is kept locally in your browser and can be reused when you return to the same document.

Scanned PDFs without selectable text or OCR cannot be searched. To use local PDF files, allow file URL access for the extension in Chrome's extension settings.

## Project layout

- [`ExtensionSearch/`](ExtensionSearch/) contains the Chrome extension: extraction, indexing, search modes, side-panel UI, and local persistence.
- [`CoreDataStructure/`](CoreDataStructure/) is the earlier B-tree prototype that started the data-structure exploration; the current application is in `ExtensionSearch`.
