(function exposeBm25(global) {
  const SearchTokenizer =
    global.SearchTokenizer ||
    (typeof require === "function" ? require("../tokenizer.js") : null);

  function inverseDocumentFrequency(documentCount, documentFrequency) {
    if (documentCount < 1 || documentFrequency < 1) return 0;
    return Math.log(
      1 +
      (documentCount - documentFrequency + 0.5) /
      (documentFrequency + 0.5)
    );
  }

  function search(forwardIndex, rawQuery, options = {}) {
    if (!forwardIndex || typeof forwardIndex.getTerms !== "function") {
      throw new TypeError("A forward index is required for BM25 search.");
    }
    if (typeof rawQuery !== "string") {
      throw new TypeError("BM25 query must be a string.");
    }

    const k1 =
      Number.isFinite(options.k1) && options.k1 >= 0
        ? options.k1
        : 1.2;
    const b =
      Number.isFinite(options.b) && options.b >= 0 && options.b <= 1
        ? options.b
        : 0.75;
    const limit =
      Number.isInteger(options.limit) && options.limit > 0
        ? options.limit
        : forwardIndex.documentCount;

    const queryTerms = Array.from(
      new Set(
        SearchTokenizer.tokenizeWithoutStopwords(rawQuery)
      )
    );
    if (queryTerms.length === 0) return [];

    const scores = new Map();
    const matchedTermsByPage = new Map();

    for (const term of queryTerms) {
      const documentFrequency = forwardIndex.documentFrequency.get(term) || 0;
      if (documentFrequency === 0) continue;

      const idf = inverseDocumentFrequency(
        forwardIndex.documentCount,
        documentFrequency
      );

      for (const [page, documentTerms] of forwardIndex.documents) {
        const termFrequency = documentTerms.get(term) || 0;
        if (termFrequency === 0) continue;

        const documentLength = forwardIndex.documentLengths.get(page) || 0;
        const lengthRatio =
          forwardIndex.averageDocumentLength === 0
            ? 1
            : documentLength / forwardIndex.averageDocumentLength;
        const normalization =
          termFrequency +
          k1 * (1 - b + b * lengthRatio);
        const contribution =
          idf *
          ((termFrequency * (k1 + 1)) / normalization);

        scores.set(page, (scores.get(page) || 0) + contribution);
        if (!matchedTermsByPage.has(page)) {
          matchedTermsByPage.set(page, []);
        }
        matchedTermsByPage.get(page).push(term);
      }
    }

    return Array.from(scores, ([page, score]) => ({
      page,
      score,
      matchedTerms: matchedTermsByPage.get(page) || []
    }))
      .sort((left, right) =>
        right.score - left.score ||
        left.page - right.page
      )
      .slice(0, limit);
  }

  const bm25 = { search, inverseDocumentFrequency };
  global.Bm25 = bm25;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = bm25;
  }
})(globalThis);
