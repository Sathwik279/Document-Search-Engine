(function exposeTfidf(global) {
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

  function normalizeVector(vector) {
    let squaredNorm = 0;
    for (const weight of vector.values()) {
      squaredNorm += weight * weight;
    }
    const norm = Math.sqrt(squaredNorm);
    if (norm === 0) return vector;
    for (const [term, weight] of vector) {
      vector.set(term, weight / norm);
    }
    return vector;
  }

  function sparseDot(left, right) {
    if (!(left instanceof Map) || !(right instanceof Map)) {
      throw new TypeError("Sparse dot inputs must be maps.");
    }
    const smaller = left.size <= right.size ? left : right;
    const larger = left.size <= right.size ? right : left;
    let dot = 0;
    for (const [term, leftWeight] of smaller) {
      const rightWeight = larger.get(term);
      if (rightWeight !== undefined) {
        dot += leftWeight * rightWeight;
      }
    }
    return dot;
  }

  function buildDocumentVectors(forwardIndex) {
    if (!forwardIndex || typeof forwardIndex.getTerms !== "function") {
      throw new TypeError("A forward index is required for TF-IDF vectors.");
    }

    const vectors = new Map();
    for (const [page, documentTerms] of forwardIndex.documents) {
      const vector = new Map();
      for (const [term, termFrequency] of documentTerms) {
        const documentFrequency =
          forwardIndex.documentFrequency.get(term) || 0;
        const idf = inverseDocumentFrequency(
          forwardIndex.documentCount,
          documentFrequency
        );
        vector.set(term, Math.log1p(termFrequency) * idf);
      }
      normalizeVector(vector);
      vectors.set(page, vector);
    }
    return vectors;
  }

  function buildQueryVector(rawQuery, forwardIndex) {
    if (typeof rawQuery !== "string") {
      throw new TypeError("TF-IDF query must be a string.");
    }

    const frequencies = new Map();
    for (const term of SearchTokenizer.tokenizeWithoutStopwords(rawQuery)) {
      frequencies.set(term, (frequencies.get(term) || 0) + 1);
    }

    const vector = new Map();
    for (const [term, termFrequency] of frequencies) {
      const documentFrequency =
        forwardIndex.documentFrequency.get(term) || 0;
      if (documentFrequency === 0) continue;
      const idf = inverseDocumentFrequency(
        forwardIndex.documentCount,
        documentFrequency
      );
      vector.set(term, Math.log1p(termFrequency) * idf);
    }
    return normalizeVector(vector);
  }

  function search(forwardIndex, rawQuery, options = {}) {
    const queryVector = buildQueryVector(rawQuery, forwardIndex);
    if (queryVector.size === 0) return [];

    const documentVectors =
      options.documentVectors ||
      buildDocumentVectors(forwardIndex);
    const limit =
      Number.isInteger(options.limit) && options.limit > 0
        ? options.limit
        : forwardIndex.documentCount;

    const results = [];
    for (const [page, documentVector] of documentVectors) {
      const score = sparseDot(documentVector, queryVector);
      if (score <= 0) continue;

      const matchedTerms = [];
      for (const term of queryVector.keys()) {
        if (documentVector.has(term)) matchedTerms.push(term);
      }
      results.push({ page, score, matchedTerms });
    }

    return results
      .sort((left, right) =>
        right.score - left.score ||
        left.page - right.page
      )
      .slice(0, limit);
  }

  const tfidf = {
    buildDocumentVectors,
    buildQueryVector,
    inverseDocumentFrequency,
    normalizeVector,
    search,
    sparseDot
  };
  global.Tfidf = tfidf;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = tfidf;
  }
})(globalThis);
