import StringBTree from "./indexes/btree.js";
import PermutermIndex from "./indexes/permuterm-index.js";
import TrigramIndex from "./indexes/trigram-index.js";
import ForwardIndex from "./indexes/forward-index.js";
import SearchIndexBuilder from "./search/index-builder.js";
import SearchQueryExecutor from "./search/query-executor.js";
import Bm25 from "./search/hybrid/bm25.js";
import Tfidf from "./search/hybrid/tfidf.js";
import QueryExpansion from "./search/hybrid/query-expansion.js";
import HybridSearch from "./search/hybrid/hybrid-search.js";
import DocumentIndexStorage from "./index-storage.js";
import PdfText from "./pdf-text.js";

const pdfjsLib = globalThis.pdfjsLib;

const statusElement = document.getElementById("status");
const statusMessageElement = document.getElementById("status-message");
const indexDurationElement = document.getElementById("index-duration");
const searchDurationElement = document.getElementById("search-duration");
const searchInput = document.getElementById("search-input");
const resultsElement = document.getElementById("results");
const resultCountElement = document.getElementById("result-count");
const documentTitleElement = document.getElementById("document-title");
const documentLocationElement = document.getElementById("document-location");
const refreshButton = document.getElementById("refresh-button");
const searchModeSelect = document.getElementById("search-mode");

let extractedCharacterCount = 0;
let indexedPages = [];
let invertedIndex = new StringBTree(2);
let permutermIndex = new PermutermIndex(2);
let trigramIndex = new TrigramIndex();
let forwardIndex = null;
let activeDocumentUrl = "";
let activeTabId;
let currentSearchId = 0;
let currentLoadId = 0;
let indexBuildDurationMs = null;
let searchDurationMs = null;
let indexTimingUnavailableLabel = "Not indexed";
let searchTimingUnavailableLabel = "Not run";
const DOCUMENT_INDEX_VERSION = 10;

function formatDuration(durationMs) {
  if (durationMs < 0.1) return "<0.1 ms";
  if (durationMs < 1000) return `${durationMs.toFixed(1)} ms`;
  return `${(durationMs / 1000).toFixed(3)} s`;
}

function updateTimingDisplay() {
  indexDurationElement.textContent = indexBuildDurationMs === null
    ? indexTimingUnavailableLabel
    : formatDuration(indexBuildDurationMs);
  searchDurationElement.textContent = searchDurationMs === null
    ? searchTimingUnavailableLabel
    : formatDuration(searchDurationMs);
}

function createLazyPageTextSource(url, pageCount) {
  return {
    length: pageCount,
    getPageText: (page) => DocumentIndexStorage.getPageText(url, page)
  };
}

if (pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL(
    "pdfjs/pdf.worker.min.js"
  );
}

function setStatus(message, state = "ready") {
  statusMessageElement.textContent = message;
  statusElement.dataset.state = state;
}

function showMessage(message) {
  const container = document.createElement("div");
  container.className = "empty-state";
  const icon = document.createElement("span");
  icon.className = "empty-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "⌕";
  const paragraph = document.createElement("p");
  paragraph.textContent = message;
  container.append(icon, paragraph);
  resultsElement.replaceChildren(container);
  resultCountElement.textContent = "";
}

function getDocumentUrl(rawUrl) {
  const url = new URL(rawUrl);
  url.hash = "";
  return url.href;
}

function updateDocumentInfo(title, url) {
  const parsedUrl = new URL(url);
  documentTitleElement.textContent = title || parsedUrl.pathname.split("/").pop() || parsedUrl.hostname;
  documentLocationElement.textContent = parsedUrl.host
    ? `${parsedUrl.host}${parsedUrl.pathname}`
    : parsedUrl.pathname;
  documentLocationElement.title = url;
}

async function initializeIndex(pageTexts, documentInfo, loadId) {
  const buildStartedAt = performance.now();
  const buildResult = await SearchIndexBuilder.build(pageTexts, {
    onProgress: async ({ pageNumber, totalPages, indexedWordCount }) => {
      setStatus(
        `Indexing page ${pageNumber} of ${totalPages} · ${indexedWordCount.toLocaleString()} words`,
        "loading"
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    isCancelled: () => loadId !== currentLoadId
  });
  if (buildResult === null) return false;
  if (loadId !== currentLoadId) return false;

  indexBuildDurationMs = performance.now() - buildStartedAt;
  indexTimingUnavailableLabel = "Not recorded";
  updateTimingDisplay();
  await DocumentIndexStorage.saveDocument({
    url: documentInfo.url,
    title: documentInfo.title,
    pageTexts,
    characterCount: buildResult.extractedCharacterCount,
    indexBuildDurationMs,
    indexes: {
      terms: buildResult.index.serialize(),
      permuterm: buildResult.permutermIndex.serialize(),
      trigrams: buildResult.trigramIndex.serialize(),
      forward: buildResult.forwardIndex.serialize()
    },
    updatedAt: Date.now(),
    version: DOCUMENT_INDEX_VERSION
  });

  if (loadId !== currentLoadId) return false;
  extractedCharacterCount = buildResult.extractedCharacterCount;
  indexedPages = createLazyPageTextSource(documentInfo.url, pageTexts.length);
  invertedIndex = buildResult.index;
  permutermIndex = buildResult.permutermIndex;
  trigramIndex = buildResult.trigramIndex;
  forwardIndex = buildResult.forwardIndex;
  return true;
}

function restoreIndex(record, loadId) {
  if (
    record?.version !== DOCUMENT_INDEX_VERSION ||
    !Number.isInteger(record.pageCount) ||
    record.pageCount < 1 ||
    (record.pageTexts !== undefined &&
      (!Array.isArray(record.pageTexts) ||
        !record.pageTexts.every((pageText) => typeof pageText === "string")))
  ) {
    throw new TypeError("The stored document index has an unsupported or invalid format.");
  }

  const restoredIndex = StringBTree.deserialize(record.indexes?.terms);
  const restoredPermutermIndex = PermutermIndex.deserialize(record.indexes?.permuterm);
  const restoredTrigramIndex = TrigramIndex.deserialize(record.indexes?.trigrams);
  const restoredForwardIndex = record.indexes?.forward
    ? ForwardIndex.deserialize(record.indexes.forward)
    : null;
  if (!restoredForwardIndex) {
    throw new TypeError("The stored document index does not contain a forward index.");
  }
  if (loadId !== currentLoadId) return false;
  indexedPages = record.pageTexts
    ? record.pageTexts
    : createLazyPageTextSource(record.url, record.pageCount);
  extractedCharacterCount = record.characterCount ||
    (record.pageTexts || []).reduce((total, pageText) => total + pageText.length, 0);
  if (!record.characterCount && record.pageTexts) {
    extractedCharacterCount += Math.max(0, record.pageTexts.length - 1) * 2;
  }
  invertedIndex = restoredIndex;
  permutermIndex = restoredPermutermIndex;
  trigramIndex = restoredTrigramIndex;
  forwardIndex = restoredForwardIndex;
  indexBuildDurationMs =
    typeof record.indexBuildDurationMs === "number" &&
    Number.isFinite(record.indexBuildDurationMs) &&
    record.indexBuildDurationMs >= 0
      ? record.indexBuildDurationMs
      : null;
  indexTimingUnavailableLabel = "Not recorded";
  updateTimingDisplay();
  return true;
}

function clearExpandedResults(exceptCard = null) {
  for (const card of resultsElement.querySelectorAll(".result-card")) {
    if (card === exceptCard) continue;
    card.removeAttribute("open");
    card.querySelector(".occurrences")?.replaceChildren();
  }
}

async function loadResultSnippets(card, result, loadId) {
  const occurrences = card.querySelector(".occurrences");
  occurrences.replaceChildren();
  const loading = document.createElement("div");
  loading.className = "occurrence-meta";
  loading.textContent = "Loading selected page…";
  occurrences.append(loading);

  try {
    const pageText = Array.isArray(indexedPages)
      ? indexedPages[result.page - 1] || ""
      : await indexedPages.getPageText(result.page);
    if (loadId !== currentLoadId || !card.open) return;
    occurrences.replaceChildren();
    if (result.occurrenceCount === 0) {
      const rankedMessage = document.createElement("div");
      rankedMessage.className = "occurrence-meta";
      rankedMessage.textContent = "No exact phrase occurrence metadata for this ranking.";
      occurrences.append(rankedMessage);
      return;
    }
    for (const [index, occurrence] of result.occurrences.entries()) {
      const occurrenceCard = document.createElement("article");
      occurrenceCard.className = "occurrence-card";
      const occurrenceMeta = document.createElement("div");
      occurrenceMeta.className = "occurrence-meta";
      occurrenceMeta.textContent = `Occurrence ${index + 1} · Position ${
        occurrence.position.toLocaleString()
      }${occurrence.terms.length ? ` · ${occurrence.terms.join(", ")}` : ""}`;
      const snippet = SearchQueryExecutor.createSnippet(pageText, occurrence);
      const snippetElement = document.createElement("div");
      snippetElement.className = "occurrence-snippet";
      const before = snippet.snippet.slice(0, snippet.matchStart);
      const matched = snippet.snippet.slice(snippet.matchStart, snippet.matchEnd);
      const after = snippet.snippet.slice(snippet.matchEnd);
      if (snippet.leadingEllipsis) snippetElement.append(document.createTextNode("…"));
      snippetElement.append(document.createTextNode(before));
      const highlightedMatch = document.createElement("mark");
      highlightedMatch.textContent = matched;
      snippetElement.append(highlightedMatch, document.createTextNode(after));
      if (snippet.trailingEllipsis) snippetElement.append(document.createTextNode("…"));
      occurrenceCard.append(occurrenceMeta, snippetElement);
      occurrences.append(occurrenceCard);
    }
  } catch (error) {
    if (loadId !== currentLoadId || !card.open) return;
    occurrences.replaceChildren();
    const errorMessage = document.createElement("div");
    errorMessage.className = "occurrence-meta";
    errorMessage.textContent = `Could not load page text: ${
      error instanceof Error ? error.message : String(error)
    }`;
    occurrences.append(errorMessage);
  }
}

function renderResults(results, suggestions = []) {
  if (!Array.isArray(results)) {
    throw new TypeError("Search results must be an array of result objects.");
  }

  resultsElement.replaceChildren();
  const totalOccurrences = results.reduce(
    (total, result) => total + (Number.isInteger(result.occurrenceCount) ? result.occurrenceCount : 0),
    0
  );
  const pageCount = `${results.length} ${results.length === 1 ? "page" : "pages"}`;
  const occurrenceCount = `${totalOccurrences.toLocaleString()} ${
    totalOccurrences === 1 ? "occurrence" : "occurrences"
  }`;
  resultCountElement.textContent = `${pageCount} · ${occurrenceCount}`;

  if (results.length === 0) {
    showMessage("No pages matched that query. Try another search.");
    if (suggestions.length > 0) {
      const suggestionList = document.createElement("div");
      suggestionList.className = "suggestion-list";
      for (const suggestion of suggestions) {
        const button = document.createElement("button");
        button.className = "suggestion-button";
        button.type = "button";
        button.textContent = `Did you mean "${suggestion}"?`;
        button.addEventListener("click", () => {
          searchInput.value = suggestion;
          void runSearch(suggestion);
        });
        suggestionList.append(button);
      }
      resultsElement.querySelector(".empty-state").append(suggestionList);
    }
    return;
  }

  for (const result of results) {
    if (!result || !Array.isArray(result.occurrences)) {
      throw new TypeError("Each page result must include an occurrences array.");
    }
    if (!Number.isInteger(result.occurrenceCount) || result.occurrenceCount < 0) {
      throw new TypeError("Each search result must include a non-negative occurrenceCount.");
    }
    if (result.occurrenceCount !== result.occurrences.length) {
      throw new TypeError("Page occurrenceCount must match the number of occurrence results.");
    }

    const card = document.createElement("details");
    card.className = "result-card";

    const summary = document.createElement("summary");
    const metadata = document.createElement("div");
    metadata.className = "result-meta";
    const page = document.createElement("span");
    page.textContent = `Page ${result.page}`;
    const count = document.createElement("span");
    count.textContent = Number.isFinite(result.score)
      ? `Score ${result.score.toFixed(4)}`
      : `${result.occurrenceCount} ${
          result.occurrenceCount === 1 ? "occurrence" : "occurrences"
        }`;
    metadata.append(page, count);
    summary.append(metadata);
    card.append(summary);

    const occurrences = document.createElement("div");
    occurrences.className = "occurrences";
    card.append(occurrences);
    card.addEventListener("toggle", () => {
      if (!card.open) {
        occurrences.replaceChildren();
        return;
      }
      clearExpandedResults(card);
      void loadResultSnippets(card, result, currentLoadId);
    });
    resultsElement.append(card);
  }
}

async function runSearch(rawQuery, persist = true) {
  const query = rawQuery.trim();
  const searchId = ++currentSearchId;
  const documentUrl = activeDocumentUrl;
  const loadId = currentLoadId;

  if (!query) {
    searchDurationMs = null;
    searchTimingUnavailableLabel = "Not run";
    updateTimingDisplay();
    showMessage("Search by a word prefix, wildcard, or phrase.");
    setStatus(`Index ready · ${extractedCharacterCount.toLocaleString()} characters`);
    if (persist && documentUrl) {
      try {
        await DocumentIndexStorage.saveSearchResults(documentUrl, "", []);
      } catch (error) {
        if (searchId === currentSearchId && loadId === currentLoadId) {
          setStatus(`Could not save search term: ${error.message}`, "error");
        }
      }
    }
    return;
  }

  searchDurationMs = null;
  searchTimingUnavailableLabel = "Searching…";
  updateTimingDisplay();
  const searchStartedAt = performance.now();
  let completedSearchDurationMs = null;

  try {
    const mode = searchModeSelect.value;
    let results;

    if (mode === "exact") {
      results = await SearchQueryExecutor.search(
        invertedIndex,
        permutermIndex,
        indexedPages,
        query,
        { includeSnippets: false }
      );
    } else {
      if (!forwardIndex) {
        throw new Error("The forward index is not available for ranked search.");
      }

      if (mode === "bm25") {
        results = Bm25.search(forwardIndex, query, { limit: 20 });
      } else if (mode === "tfidf") {
        results = Tfidf.search(forwardIndex, query, { limit: 20 });
      } else if (mode === "related") {
        results = QueryExpansion.search(
          forwardIndex,
          query,
          { limit: 20 }
        );
      } else {
        const bm25Results = Bm25.search(forwardIndex, query, { limit: 20 });
        const relatedResults = QueryExpansion.search(
          forwardIndex,
          query,
          { limit: 20 }
        );
        results = HybridSearch.reciprocalRankFusion(
          [bm25Results, relatedResults],
          { constant: 60, limit: 20 }
        );
      }

      const exactMetadata = await SearchQueryExecutor.search(
        invertedIndex,
        permutermIndex,
        indexedPages,
        query,
        { includeSnippets: false }
      );
      const exactByPage = new Map(
        exactMetadata.map((result) => [result.page, result])
      );
      results = results.map((result) => {
        const exact = exactByPage.get(result.page);
        const occurrences = exact?.occurrences || [];
        return {
          ...result,
          occurrenceCount: occurrences.length,
          occurrences
        };
      });
    }
    if (searchId !== currentSearchId || loadId !== currentLoadId) return;
    const suggestions = results.length === 0
      ? SearchQueryExecutor.suggest(invertedIndex, trigramIndex, query)
      : [];
    completedSearchDurationMs = performance.now() - searchStartedAt;
    searchDurationMs = completedSearchDurationMs;
    searchTimingUnavailableLabel = "Not run";
    updateTimingDisplay();
    renderResults(results, suggestions);
    setStatus(`Index ready · ${extractedCharacterCount.toLocaleString()} characters`);
    if (persist && documentUrl) {
      try {
        await DocumentIndexStorage.saveSearchResults(
          documentUrl,
          query,
          results,
          completedSearchDurationMs
        );
      } catch (error) {
        if (searchId === currentSearchId && loadId === currentLoadId) {
          setStatus(
            `Search worked, but the query could not be saved: ${
              error instanceof Error ? error.message : String(error)
            }`,
            "error"
          );
        }
      }
    }
  } catch (error) {
    if (searchId !== currentSearchId) return;
    if (completedSearchDurationMs === null) {
      searchTimingUnavailableLabel = "Failed";
      updateTimingDisplay();
    }
    setStatus(`Search failed: ${error instanceof Error ? error.message : String(error)}`, "error");
    showMessage("Search or local storage failed. Try again.");
  }
}

searchInput.addEventListener("input", () => {
  void runSearch(searchInput.value);
});

searchModeSelect.addEventListener("change", () => {
  void runSearch(searchInput.value);
});

function isPdfUrl(url) {
  return new URL(url).pathname.toLowerCase().endsWith(".pdf");
}

function hasPdfHeader(bytes) {
  const header = new TextDecoder("ascii").decode(bytes.subarray(0, 1024));
  return header.includes("%PDF-");
}

async function isPdfStream(url) {
  const response = await fetch(url, {
    credentials: "include",
    headers: { Range: "bytes=0-1023" }
  });

  if (!response.ok) {
    return false;
  }

  if (response.headers.get("content-type")?.toLowerCase().includes("application/pdf")) {
    await response.body?.cancel();
    return true;
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return false;
  }

  const { value } = await reader.read();
  await reader.cancel();
  return value ? hasPdfHeader(value) : false;
}

async function extractPdfText(url) {
  if (!pdfjsLib) {
    throw new Error("PDF.js did not load. Reload the extension and try again.");
  }

  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) {
    throw new Error(`PDF download failed with HTTP ${response.status}.`);
  }

  const buffer = await response.arrayBuffer();
  if (!hasPdfHeader(new Uint8Array(buffer))) {
    throw new Error("The tab URL did not return a valid PDF file.");
  }

  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pageTexts = [];

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (pageNumber === 1 || pageNumber % 25 === 0 || pageNumber === pdf.numPages) {
        setStatus(`Extracting PDF page ${pageNumber} of ${pdf.numPages}`, "loading");
      }
      const page = await pdf.getPage(pageNumber);
      try {
        const textContent = await page.getTextContent();
        pageTexts.push(PdfText.extractPageText(textContent.items));
      } finally {
        page.cleanup();
      }
    }

    if (!pageTexts.some((pageText) => pageText.length > 0)) {
      throw new Error("No selectable text was found. This PDF may contain only scanned images.");
    }

    return pageTexts;
  } finally {
    await pdf.destroy();
  }
}

async function loadActiveTabText(forceRefresh = false) {
  const loadId = ++currentLoadId;
  currentSearchId += 1;
  activeDocumentUrl = "";
  indexBuildDurationMs = null;
  searchDurationMs = null;
  indexTimingUnavailableLabel = "Not indexed";
  searchTimingUnavailableLabel = "Not run";
  updateTimingDisplay();
  searchInput.disabled = true;
  refreshButton.disabled = true;
  setStatus(forceRefresh ? "Refreshing the document index…" : "Checking saved index…", "loading");
  documentTitleElement.textContent = "Connecting to active tab…";
  documentLocationElement.textContent = "";
  resultsElement.replaceChildren();
  resultCountElement.textContent = "";

  try {
    const [activeTab] = await chrome.tabs.query({
      active: true,
      currentWindow: true
    });
    if (loadId !== currentLoadId) return;
    if (!activeTab || activeTab.id === undefined) {
      throw new Error("Could not find the active tab in this window.");
    }
    if (typeof activeTab.url !== "string") {
      throw new Error(
        "Cannot access the active tab URL. Switch to an HTTP(S) webpage or PDF."
      );
    }

    const url = new URL(activeTab.url);
    const isWebUrl = url.protocol === "http:" || url.protocol === "https:";
    const isLocalPdfUrl = url.protocol === "file:" && isPdfUrl(activeTab.url);
    if (!isWebUrl && !isLocalPdfUrl) {
      throw new Error("Open an HTTP(S) webpage or PDF before using text search.");
    }

    const documentUrl = getDocumentUrl(activeTab.url);
    activeDocumentUrl = documentUrl;
    activeTabId = activeTab.id;
    const title = activeTab.title || url.hostname || url.pathname;
    updateDocumentInfo(title, documentUrl);

    const savedQuery = await DocumentIndexStorage.getSearchTerm(documentUrl);
    const savedResults = await DocumentIndexStorage.getSearchResults(documentUrl);
    const savedSearchDurationMs = await DocumentIndexStorage.getSearchDuration(documentUrl);
    if (loadId !== currentLoadId) return;
    searchInput.value = savedQuery;

    if (!forceRefresh) {
      const savedDocument = await DocumentIndexStorage.getDocument(documentUrl);
      if (loadId !== currentLoadId) return;
      if (savedDocument) {
        try {
          restoreIndex(savedDocument, loadId);
          if (loadId !== currentLoadId) return;
          searchDurationMs = savedSearchDurationMs;
          searchTimingUnavailableLabel =
            savedQuery && Array.isArray(savedResults) ? "Not recorded" : "Not run";
          updateTimingDisplay();
          updateDocumentInfo(savedDocument.title || title, documentUrl);
          searchInput.disabled = false;
          refreshButton.disabled = false;
          setStatus(
            `Restored saved index · ${extractedCharacterCount.toLocaleString()} characters`,
            "ready"
          );
          if (savedQuery && Array.isArray(savedResults)) {
            renderResults(savedResults);
          } else if (savedQuery) {
            await runSearch(savedQuery);
          } else {
            showMessage("Search this saved document by a word prefix, wildcard, or phrase.");
          }
          return;
        } catch (restoreError) {
          if (savedDocument.version !== DOCUMENT_INDEX_VERSION) {
            console.info("The saved index uses an older format; rebuilding it.");
          } else {
            console.warn("Could not restore the saved document index; rebuilding it.", restoreError);
          }
        }
      }
    }

    setStatus("Extracting and indexing document…", "loading");
    let pageTexts;
    if (isPdfUrl(activeTab.url) || (isWebUrl && await isPdfStream(activeTab.url))) {
      if (loadId !== currentLoadId) return;
      pageTexts = await extractPdfText(activeTab.url);
    } else {
      const response = await chrome.runtime.sendMessage({
        type: "EXTRACT_ACTIVE_TAB",
        tabId: activeTabId
      });
      if (loadId !== currentLoadId) return;
      if (!response?.ok || typeof response.text !== "string") {
        throw new Error(response?.error || "The active tab did not provide readable text.");
      }
      pageTexts = [response.text];
    }

    if (loadId !== currentLoadId) return;
    const indexSaved = await initializeIndex(
      pageTexts,
      { url: documentUrl, title },
      loadId
    );
    if (!indexSaved || loadId !== currentLoadId) return;

    searchInput.disabled = false;
    refreshButton.disabled = false;
    setStatus(`Index saved · ${extractedCharacterCount.toLocaleString()} characters`);
    if (savedQuery) {
      await runSearch(savedQuery, false);
    } else {
      showMessage("Search this document by a word prefix, wildcard, or phrase.");
    }
  } catch (error) {
    if (loadId !== currentLoadId) return;
    setStatus(
      `Could not load document: ${error instanceof Error ? error.message : String(error)}`,
      "error"
    );
    documentTitleElement.textContent = "Document unavailable";
    showMessage("Open a readable webpage or text-based PDF, then try again.");
  } finally {
    if (loadId === currentLoadId) {
      refreshButton.disabled = !activeDocumentUrl;
    }
  }
}

refreshButton.addEventListener("click", () => {
  void loadActiveTabText(true);
});

chrome.tabs.onActivated.addListener(() => {
  void loadActiveTabText();
});


chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && changeInfo.status === "complete") {
    void loadActiveTabText();
  }
});

void loadActiveTabText();
