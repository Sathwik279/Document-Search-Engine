(function exposeQueryExpansion(global) {
  const SearchTokenizer =
    global.SearchTokenizer ||
    (typeof require === "function" ? require("./tokenizer.js") : null);
  const Tfidf =
    global.Tfidf ||
    (typeof require === "function" ? require("./tfidf.js") : null);

  const DEFAULT_STOPWORDS = new Set([
    "a", "an", "and", "are", "as", "at", "by", "for", "from",
    "in", "is", "of", "on", "or", "the", "this", "to", "was",
    "with"
  ]);

  function buildTermVectors(forwardIndex) {
    if (!forwardIndex || typeof forwardIndex.getTerms !== "function") {
      throw new TypeError("A forward index is required for query expansion.");
    }

    const termVectors = new Map();
    for (const [term, documentFrequency] of forwardIndex.documentFrequency) {
      const vector = new Map();
      for (const [page, documentTerms] of forwardIndex.documents) {
        const termFrequency = documentTerms.get(term) || 0;
        if (termFrequency === 0) continue;
        const idf = Tfidf.inverseDocumentFrequency(
          forwardIndex.documentCount,
          documentFrequency
        );
        vector.set(page, Math.log1p(termFrequency) * idf);
      }
      Tfidf.normalizeVector(vector);
      termVectors.set(term, vector);
    }
    return termVectors;
  }

  function getRelatedTerms(queryTerm, termVectors, forwardIndex, options = {}) {
    if (typeof queryTerm !== "string") {
      throw new TypeError("Query term must be a string.");
    }
    if (!(termVectors instanceof Map) || !forwardIndex) {
      throw new TypeError("Term vectors and forward index are required.");
    }

    const limit =
      Number.isInteger(options.limit) && options.limit > 0
        ? options.limit
        : 8;
    const threshold =
      Number.isFinite(options.threshold) && options.threshold >= 0
        ? options.threshold
        : 0.15;
    const minimumDocumentFrequency =
      Number.isInteger(options.minimumDocumentFrequency) &&
      options.minimumDocumentFrequency > 0
        ? options.minimumDocumentFrequency
        : 2;
    const maximumDocumentFrequency =
      Number.isInteger(options.maximumDocumentFrequency) &&
      options.maximumDocumentFrequency > 0
        ? options.maximumDocumentFrequency
        : forwardIndex.documentCount;
    const stopwords = options.stopwords || DEFAULT_STOPWORDS;

    const queryVector = termVectors.get(queryTerm);
    if (!queryVector) return [];

    const matches = [];
    for (const [candidateTerm, candidateVector] of termVectors) {
      if (candidateTerm === queryTerm || stopwords.has(candidateTerm)) continue;
      const documentFrequency =
        forwardIndex.documentFrequency.get(candidateTerm) || 0;
      if (
        documentFrequency < minimumDocumentFrequency ||
        documentFrequency > maximumDocumentFrequency
      ) {
        continue;
      }

      const score = Tfidf.sparseDot(queryVector, candidateVector);
      if (score < threshold) continue;

      const supportingPages = [];
      for (const page of queryVector.keys()) {
        if (candidateVector.has(page)) supportingPages.push(page);
      }
      matches.push({
        term: candidateTerm,
        score,
        supportingPages
      });
    }

    return matches
      .sort((left, right) =>
        right.score - left.score ||
        left.term.localeCompare(right.term)
      )
      .slice(0, limit);
  }

  function expandQuery(forwardIndex, rawQuery, termVectors, options = {}) {
    if (typeof rawQuery !== "string") {
      throw new TypeError("Expansion query must be a string.");
    }

    const queryVector = Tfidf.buildQueryVector(rawQuery, forwardIndex);
    const expansionScale =
      Number.isFinite(options.expansionScale) &&
      options.expansionScale >= 0 &&
      options.expansionScale <= 1
        ? options.expansionScale
        : 0.35;
    const expansions = new Map();

    for (const queryTerm of new Set(SearchTokenizer.tokenizeQuery(rawQuery))) {
      for (const related of getRelatedTerms(
        queryTerm,
        termVectors,
        forwardIndex,
        options
      )) {
        const weight =
          (expansionScale * related.score) /
          Math.max(1, queryVector.size);
        const previous = queryVector.get(related.term) || 0;
        queryVector.set(
          related.term,
          previous + weight
        );
        if (!expansions.has(related.term)) {
          expansions.set(related.term, related);
        }
      }
    }

    Tfidf.normalizeVector(queryVector);
    return {
      queryVector,
      expansions: Array.from(expansions.values())
    };
  }

  function search(forwardIndex, rawQuery, options = {}) {
    const termVectors =
      options.termVectors ||
      buildTermVectors(forwardIndex);
    const documentVectors =
      options.documentVectors ||
      Tfidf.buildDocumentVectors(forwardIndex);
    const expanded = expandQuery(
      forwardIndex,
      rawQuery,
      termVectors,
      options
    );
    if (expanded.queryVector.size === 0) return [];

    const limit =
      Number.isInteger(options.limit) && options.limit > 0
        ? options.limit
        : forwardIndex.documentCount;
    const results = [];

    for (const [page, documentVector] of documentVectors) {
      const score = Tfidf.sparseDot(
        documentVector,
        expanded.queryVector
      );
      if (score <= 0) continue;

      const matchedTerms = [];
      for (const term of expanded.queryVector.keys()) {
        if (documentVector.has(term)) matchedTerms.push(term);
      }
      results.push({
        page,
        score,
        matchedTerms,
        expansions: expanded.expansions.filter(
          (expansion) => expansion.supportingPages.includes(page)
        )
      });
    }

    return results
      .sort((left, right) =>
        right.score - left.score ||
        left.page - right.page
      )
      .slice(0, limit);
  }

  const expansion = {
    buildTermVectors,
    expandQuery,
    getRelatedTerms,
    search
  };
  global.QueryExpansion = expansion;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = expansion;
  }
})(globalThis);
