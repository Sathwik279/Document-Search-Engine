(function exposeForwardIndex(global) {
  const SearchTokenizer =
    global.SearchTokenizer ||
    (typeof require === "function" ? require("../search/tokenizer.js") : null);

  class ForwardIndex {
    constructor() {
      this.documents = new Map();
      this.documentLengths = new Map();
      this.documentFrequency = new Map();
      this.documentCount = 0;
      this.averageDocumentLength = 0;
    }

    static fromPageTexts(pageTexts) {
      if (
        !Array.isArray(pageTexts) ||
        !pageTexts.every((pageText) => typeof pageText === "string")
      ) {
        throw new TypeError("Page texts must be an array of strings.");
      }

      const forwardIndex = new ForwardIndex();
      for (let pageIndex = 0; pageIndex < pageTexts.length; pageIndex += 1) {
        const page = pageIndex + 1;
        const terms = new Map();

        for (const token of SearchTokenizer.tokenizePage(pageTexts[pageIndex])) {
          if (SearchTokenizer.DEFAULT_STOPWORDS.has(token.term)) continue;
          terms.set(token.term, (terms.get(token.term) || 0) + 1);
        }

        forwardIndex.documents.set(page, terms);
        let documentLength = 0;
        for (const frequency of terms.values()) {
          documentLength += frequency;
        }
        forwardIndex.documentLengths.set(page, documentLength);
      }

      forwardIndex.documentCount = pageTexts.length;
      for (const [page, terms] of forwardIndex.documents) {
        for (const term of terms.keys()) {
          forwardIndex.documentFrequency.set(
            term,
            (forwardIndex.documentFrequency.get(term) || 0) + 1
          );
        }
        void page;
      }

      let totalLength = 0;
      for (const length of forwardIndex.documentLengths.values()) {
        totalLength += length;
      }
      forwardIndex.averageDocumentLength =
        forwardIndex.documentCount === 0 ? 0 : totalLength / forwardIndex.documentCount;
      return forwardIndex;
    }

    getTerms(page) {
      return this.documents.get(page) || new Map();
    }

    getTermFrequency(page, term) {
      return this.documents.get(page)?.get(term) || 0;
    }

    serialize() {
      return {
        documentCount: this.documentCount,
        averageDocumentLength: this.averageDocumentLength,
        documents: Array.from(this.documents, ([page, terms]) => [
          page,
          Array.from(terms)
        ]),
        documentLengths: Array.from(this.documentLengths),
        documentFrequency: Array.from(this.documentFrequency)
      };
    }

    static deserialize(data) {
      if (!data || !Array.isArray(data.documents) || !Array.isArray(data.documentLengths)) {
        throw new TypeError("Forward index data is invalid.");
      }

      const forwardIndex = new ForwardIndex();
      forwardIndex.documentCount = data.documentCount;
      forwardIndex.averageDocumentLength = data.averageDocumentLength;
      forwardIndex.documents = new Map(
        data.documents.map(([page, terms]) => [page, new Map(terms)])
      );
      forwardIndex.documentLengths = new Map(data.documentLengths);
      forwardIndex.documentFrequency = new Map(data.documentFrequency || []);
      return forwardIndex;
    }
  }

  global.ForwardIndex = ForwardIndex;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = ForwardIndex;
  }
})(globalThis);
