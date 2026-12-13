ACTIVE TAB TEXT SEARCH - CHROME EXTENSION
=========================================

Purpose
-------
This Manifest V3 Chrome extension opens as a Chrome side panel. It extracts
text from the active tab. PDF files are downloaded from their tab URL and
parsed locally with PDF.js, avoiding dependence on Chrome's built-in PDF
viewer DOM. Other HTTP(S) webpages are read by an injected content script.

The extension builds in-memory term, permuterm, trigram, and forward indexes,
then persists the serialized indexes, page text records, and the last search
term in IndexedDB. Reopening the side panel for the same document restores its
indexes without extracting or tokenizing the document again. A refresh button
explicitly rebuilds the saved indexes.

Files
-----
manifest.json
  Declares the Manifest V3 extension, side panel, service worker, and permissions.
  `activeTab` grants temporary access following a user action on the extension.
  `scripting` allows the service worker to inject content.js into webpages.
  `<all_urls>` grants the extension host access needed to fetch PDF URLs from
  different sites. The `sidePanel` permission registers popup.html as the
  toolbar side panel. Chrome 114 or later is required.

background.js
  Configures the toolbar action to open the side panel and handles the
  `EXTRACT_ACTIVE_TAB` message. The side panel selects the active tab in its
  current window and sends the tab ID; the service worker injects content.js
  into that HTTP(S) tab and requests its readable page text.
 

content.js
  Reads text from the active webpage. If `.textLayer` elements are present,
  their text is combined; otherwise it reads the page body's innerText or
  textContent. This path is for ordinary webpages and does not parse Chrome's
  built-in PDF viewer.

popup.html and popup.css
  Define the side panel UI: current document, extraction/index status, search
  field, refresh control, result count, and page-grouped results. popup.html
  loads popup.js as an ES module, which imports first-party search, index,
  storage, and PDF-text helpers. The bundled PDF.js library remains a classic
  script and exposes pdfjsLib.

pdf-text.js
  Reconstructs a searchable page string from PDF.js text items, honoring
  `hasEOL` line boundaries and joining words split by a line-ending hyphen
  (for example, `tokeniza-` at the end of a line followed by `tion`). It also
  rejoins OCR words whose letters are separated by spaces inside a text item.

popup.js
  Coordinates active-tab detection, PDF or webpage text extraction, and the
  index/search flow. It restores a stored tree when available; otherwise it
  asks SearchIndexBuilder to build and persist an index. It validates results
  from SearchQueryExecutor and renders stored page/occurrence metadata. A page
  expansion loads only that page's text and renders its snippets on demand.
  `currentSearchId` prevents an older asynchronous search from replacing the
  results for newer input.

search/tokenizer.js
  Splits document text and queries into ASCII letters and digits, and
  lowercases them consistently. Each document token includes its zero-based
  character position and zero-based token ordinal within its page.

search/index-builder.js
  Builds the term B-tree, permuterm index, and trigram index from page text
  using SearchTokenizer. It groups each token's character positions and
  ordinals by page and reports progress so the UI can yield during large
  indexing jobs. It returns the in-memory indexes and character/word counts;
  popup.js owns persistence and cancellation.

search/search.js
  Implements exact search: resolves prefix and one-star wildcard query tokens,
  and collects postings.

search/phrase-matcher.js
  Checks whether query-token candidates occur at consecutive token ordinals on
  the same page and groups matching occurrences by page.

search/result-formatter.js
  Formats page results and snippets. Metadata-only searches do not load page
  text; snippet text can be loaded lazily for matched pages.

search/query-executor.js
  Exposes the existing search API by integrating search/search.js with the
  spelling-suggestion path. Suggestions run only when a query has no results,
  preserve tokens that already match a prefix, and provide corrected query
  alternatives to the side panel.

search/hybrid/
  Contains bm25.js, tfidf.js, query-expansion.js, and hybrid-search.js.
  These ranked search methods share search/tokenizer.js but remain separate
  from the shared index builder and query executor.

indexes/
  Contains the individual search-index implementations. Currently it contains
  btree.js and permuterm-index.js. Phrase matching uses the term B-tree
  postings' token ordinals. The permuterm index resolves one-star wildcard
  patterns to candidate terms; the term B-tree then supplies their postings.
  The trigram candidate index is implemented in indexes/trigram-index.js.

indexes/trigram-index.js
  Indexes every unique term by character trigrams (n = 3). When a query has no
  results, shared trigram postings form a candidate subset; terms with a Jaccard
  coefficient below 0.2 are discarded before bounded edit-distance ranking.

indexes/btree.js
  Defines StringBTree and its node structure. The configurable order controls
  the maximum number of keys per node (2 * order).   insertion keeps string keys
  sorted, groups each term's character positions and token ordinals by page,
  and splits overflowing nodes. Posting positions and ordinals use growable
  arrays in memory; serialization packs each term's page posting list into one
  delta-encoded posting stream. `search(key)` returns page posting groups for
  an exact key; `prefixSearch(prefix)` returns matching terms and their
  postings. `serialize()` and `StringBTree.deserialize(data)` convert the
  in-memory tree to and from a structured-cloneable representation for IndexedDB.

indexes/permuterm-index.js
  Stores every unique term's rotations with a `$` end marker in a separate
  StringBTree and keeps a rotation-to-original-term mapping. It supports prefix
  lookup over permuterms, serializes both the tree and mapping, and restores
  them together.

index-storage.js
  Stores serialized term, permuterm, and trigram indexes plus one page-text record
  per document page in IndexedDB. The plain payload is stored without whole-index
  gzip compression; posting lists use only delta encoding. It also stores query match metadata without
  snippets; popup.js loads one page-text record only when that page is expanded.

pdfjs/
  Contains the locally bundled PDF.js 3.11.174 library (`pdf.min.js`), its
  worker (`pdf.worker.min.js`), and the upstream license. Local scripts are
  used instead of loading executable code from a CDN at runtime.

Extraction flow
---------------
1. Opening the side panel calls `loadActiveTabText()` and displays the loading
   indicator.
2. The side panel queries the active tab in its current window. Only HTTP(S)
   pages and local file URLs ending in `.pdf` are accepted.
3. The document URL without its fragment is used as its IndexedDB cache key.
   Unless the user requests a refresh, the extension first checks IndexedDB
   for saved page text and serialized indexes. Valid saved indexes are restored
   and the saved search term is reapplied without extracting or tokenizing.
4. If no saved index exists, a URL whose path ends in `.pdf` is treated as a
   PDF. For other HTTP(S) URLs,
   the side panel makes a ranged request and checks the response content type or
   the `%PDF-` file signature to detect a PDF stream. The probe may fail if
   the server blocks extension requests; such failures are reported.
5. For a PDF, the side panel fetches the URL with the current session credentials,
   reads the response as an ArrayBuffer, and checks the PDF signature. It
   passes the bytes to `pdfjsLib.getDocument()`.
6. The side panel loops through every PDF page and reconstructs text using
   PDF.js item's `hasEOL` line-boundary metadata. It rejoins OCR text with
   per-letter spacing and joins line-end hyphenated words before tokenization.
   It retains each page string for snippets and status length, then releases
   that page's PDF.js resources before proceeding.
   A PDF with no selectable text (for example, an image-only scan without OCR)
   cannot provide text through this process.
7. For a non-PDF HTTP(S) page, the side panel sends the selected tab ID to
   background.js, which injects content.js and returns text exposed in the page
   DOM.
8. On success, each page string is tokenized. For every term the tree stores
   its 1-based page number and arrays of character start offsets and token
   ordinals, grouped by page. Indexing yields periodically so the side
   panel can update progress and remain responsive. The page text and
   serialized indexes are saved in IndexedDB, and the search field is enabled.
   On failure, the panel shows an error.
9. Typing searches the restored or current tree and saves the last query for
   that document. The toolbar button opens the side panel; the refresh button
   extracts and indexes the current document again.

Performance timings
-------------------
The side panel reports the wall-clock time for building the in-memory indexes
and for processing each search query. Index build time excludes document
extraction, index serialization, and IndexedDB saving; when an index is
restored, its original build time is shown. Search time includes query
processing and any spelling suggestion calculation, but excludes result
rendering and saving search results. Durations use the browser's
`performance.now()` clock and are saved locally with the index or search
results. Older saved records without timing data are shown as not recorded.

Custom index and search hooks
-----------------------------
The search pipeline is split across search/tokenizer.js,
search/index-builder.js, search/query-executor.js, search/hybrid/, and popup.js:

Index initialization
  After a cache miss or explicit refresh, SearchIndexBuilder tokenizes each
  page into lowercase ASCII letters and digits through SearchTokenizer.
  Punctuation and non-ASCII characters separate tokens; no stop words are
  removed. Each occurrence has a zero-based character position and a zero-based
  token ordinal on its page. The term key itself supplies the match length
  because indexed terms contain only ASCII letters and digits. A word joined
  across a PDF line-ending hyphen is indexed as the complete word. OCR words
  encoded with spaces between ASCII letters are also reconstructed. PDF page
  numbers start at 1; ordinary webpage text is indexed as page 1. The page
  strings and serialized term, permuterm, and trigram indexes are written to IndexedDB
  before the search input is enabled.

Posting storage walkthrough
---------------------------
The index builder creates one intermediate token object for every token.
For the page text `the cat and the cat`, tokenization produces:

  `the` -> { term: "the", position: 0,  ordinal: 0 }
  `cat` -> { term: "cat", position: 4,  ordinal: 1 }
  `and` -> { term: "and", position: 8,  ordinal: 2 }
  `the` -> { term: "the", position: 12, ordinal: 3 }
  `cat` -> { term: "cat", position: 16, ordinal: 4 }

The builder passes each occurrence to the B-tree as the key and a posting input:

  index.insert(token.term, {
    page: pageIndex + 1,
    position: token.position,
    ordinal: token.ordinal
  });

For example, the two `the` occurrences are passed separately:

  insert("the", { page: 1, position: 0,  ordinal: 0 })
  insert("the", { page: 1, position: 12, ordinal: 3 })

The B-tree finds the leaf slot for `"the"` and appends both occurrences to
that term's posting list. The stored page posting becomes:

  key "the"
      |
      v
  node.postings[the-key-slot]
      |
      +-- [ { page: 1, positions: [0, 12], ordinals: [0, 3] } ]

The same process for `"cat"` produces:

  key "cat"
      |
      v
  node.postings[cat-key-slot]
      |
      +-- [ { page: 1, positions: [4, 16], ordinals: [1, 4] } ]

The complete leaf storage is conceptually nested like this (keys are kept in
sorted order, so the actual slot numbers depend on the node):

  node.keys
      [ "and"                                      | "cat"                                       | "the"                                       ]
             |                       |                                        |
             v                       v                                        v
  node.postings
      [ [ { page: 1, ... } ] | [ { page: 1, positions: [4,16], ordinals: [1,4] } ] | [ { page: 1, positions: [0,12], ordinals: [0,3] } ] ]
        ^                       ^                                        ^
        posting list for and    posting list for cat                     posting list for the

More explicitly, the shape is:

  node.postings = [
    [ { page: 1, positions: [8],      ordinals: [2] } ],  // node.keys[0] = "and"
    [ { page: 1, positions: [4, 16],  ordinals: [1, 4] } ], // node.keys[1] = "cat"
    [ { page: 1, positions: [0, 12],  ordinals: [0, 3] } ]  // node.keys[2] = "the"
  ];

So the bracket levels are:

  node.postings
    [ posting list for key 0, posting list for key 1, ... ]
        [ page posting, page posting, ... ]
            { page, positions: [...], ordinals: [...] }

`positions[i]` and `ordinals[i]` describe the same occurrence. Positions are
zero-based character offsets within that page's extracted text and are used to
create snippets. Ordinals are zero-based token positions within the page and
are used to verify phrase adjacency. The highlight end is recovered as
`positions[i] + node.keys[keyIndex].length`. A leaf's `node.postings[i]`
belongs to `node.keys[i]`; internal nodes have no posting lists.

`SearchQueryExecutor.search(index, permutermIndex, pageTexts, query, options)`
  Called by popup.js whenever the search field changes. Popup searches pass
  `{ includeSnippets: false }`, returning only page numbers, occurrence counts,
  positions, and matched terms. Snippets are created only after a page result
  is expanded; the default mode remains available for callers that need them.

  Query words are normalized the same way as indexed words. A single query
  token uses B-tree prefix search, so `app` matches terms such as `apple` and
  `application`. A multi-token query is treated as a phrase: every token must
  match a term at the next consecutive ordinal on the same page. Each token
  can still be a prefix of its indexed term. One `*` wildcard is supported per
  query:   `ca*` uses ordinary term-prefix search. For a leading or middle wildcard,
  `*at` is transformed to `at$*` and `c*t` to `t$c*`; the portion before `*`
  is the required prefix and the portion after it is the required suffix.
  The permuterm index supplies candidate terms, then the ordinary term index
  supplies their page postings. Only one `*` is accepted in a query. A
  wildcard token can participate in a
  multi-token phrase using the same consecutive-ordinal check. Punctuation
  between consecutive tokens does not add an ordinal. Results are grouped by
  page and displayed in ascending page-number order; no ranking is applied.
  Each page result is an expandable section showing its occurrence count.
  Expanding a page loads its text and shows context snippets for that page only.
  Phrase matches highlight from the first term through the last. The results
  header displays matching pages and total occurrences.

  If no pages match, `SearchQueryExecutor.suggest(index, trigramIndex, query)`
  offers up to three spelling corrections. Distinct trigrams (n = 3) retrieve
  the candidate subset, Jaccard similarity filters it at 0.2, and bounded
  Levenshtein distance ranks the remaining terms. Existing prefix matches and
  wildcard tokens are left unchanged.

  Page labels are the PDF page positions (for example, PDF page 3 of the file),
  not a printed page number from the document footer. PDF.js may extract
  selectable footer text, but it exposes it as ordinary page text rather than
  identifying it as a page number. Footer words are therefore indexed like
  other text and may also match a search query.

Search operates on the in-memory tree after extraction or restore. IndexedDB
persists a plain serialized copy and page text records locally; it does not make the B-tree
itself a disk-based tree, provide fixed-size block access, or change node
operations into disk I/O.

Search ranking modes
--------------------
The side panel supports five independently selectable modes:
- Exact performs the existing phrase, prefix, wildcard, and spelling workflow.
- BM25 ranks pages using term frequency, document frequency, and page length.
- TF-IDF ranks pages by sparse normalized cosine similarity.
- Related expands original query terms using sparse term vectors derived from
  the forward index and shared document contexts.
- Hybrid combines BM25 and related-TF-IDF rankings with Reciprocal Rank Fusion.

The forward index stores one term-frequency map per page. It enables document
length and term-document statistics without replacing the existing inverted,
permuterm, or trigram indexes. Ranking modes return page scores and lazy-load
snippets only when a page is expanded.

Stopword handling
-----------------
The exact search mode retains all indexed tokens, including common function
words. The forward index and ranked query modes use a shared stopword list,
so BM25, TF-IDF, Related, and Hybrid search ignore common words in queries and
distributional vectors. Changing the stopword list or forward-index format
increments the document index version and rebuilds saved indexes.

Permissions, privacy, and limitations
-------------------------------------
- PDF fetching and parsing happen in the extension side panel using the active
  document URL; the extracted PDF text is not sent to a separate indexing or
  search server by this code. The PDF request itself goes to the document's
  origin and may include the browser's current session credentials.
- `<all_urls>` is a broad host permission required for fetching PDFs across
  sites. Review this permission if narrowing the extension's access later.
- Cross-origin rules, server authentication, access policies, or missing
  direct PDF URLs can prevent a PDF from being fetched.
- Scanned/image-only PDFs have no extractable text unless an OCR text layer is
  embedded in the document.
- PDF text extraction order and completeness depend on how text is encoded in
  each PDF. `hasEOL` and hyphenation reconstruction improve common wrapped-word
  cases, and OCR text items with per-letter spacing are rejoined, but these
  changes cannot guarantee identical matching to Chrome Find for every PDF.
  Test against representative documents and compare occurrence totals when
  validating extraction changes.
- Cached indexes created with older extraction versions are rebuilt when
  opened, so the improved extraction and compact posting format are applied to
  existing documents. An informational console message about an older index
  means it is being rebuilt; it is not itself an indexing failure.
- Very large PDFs can still require substantial memory while PDF.js parses the
  document, but restored searches lazy-load only matched page text for snippets.
  Large documents may take longer to index and use more browser memory.
- Ordinary pages must expose readable text in the DOM. Chrome does not allow
  extension scripts on some browser-internal or restricted pages.
- To open local PDFs, enable the extension's "Allow access to file URLs"
  setting in chrome://extensions.
- Cached indexes and page text persist locally between side-panel sessions and
  are keyed by document URL without its URL fragment. If a document changes
  while keeping the same URL, use Refresh document index to replace its cache.
- The last search term is stored per document and restored when its index is
  reopened.
- IndexedDB data is local to this browser profile and extension installation;
  it is not synchronized across devices or sent to a search service.
- There is no index-management screen in the current UI. Removing the
  extension/browser profile data removes its local IndexedDB records.

