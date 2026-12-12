import StringBTree from "../indexes/btree.js";
import PermutermIndex from "../indexes/permuterm-index.js";
import SearchTokenizer from "./tokenizer.js";
import TrigramIndex from "../indexes/trigram-index.js";
import ForwardIndex from "../indexes/forward-index.js";

  async function build(pageTexts, options = {}) {
    if (
      !Array.isArray(pageTexts) ||
      !pageTexts.every((pageText) => typeof pageText === "string")
    ) {
      throw new TypeError("Page texts must be an array of strings.");
    }

    const onProgress = options.onProgress || (async () => {});
    const isCancelled = options.isCancelled || (() => false);
    if (typeof onProgress !== "function" || typeof isCancelled !== "function") {
      throw new TypeError("Index builder callbacks must be functions.");
    }

    const order = Number.isInteger(options.order) && options.order >= 1 ? options.order : 2;
    const index = new StringBTree(order);
    const permutermIndex = new PermutermIndex(order);
    const trigramIndex = new TrigramIndex();
    const indexedTerms = new Set();
    let indexedWordCount = 0;
    let extractedCharacterCount = 0;

    for (let pageIndex = 0; pageIndex < pageTexts.length; pageIndex += 1) {
      const pageText = pageTexts[pageIndex];
      extractedCharacterCount += pageText.length;
      if (pageIndex > 0) extractedCharacterCount += 2;

      for (const token of SearchTokenizer.tokenizePage(pageText)) {
        index.insert(token.term, {
          page: pageIndex + 1,
          position: token.position,
          ordinal: token.ordinal
        });
        if (!indexedTerms.has(token.term)) {
          permutermIndex.addTerm(token.term);
          trigramIndex.addTerm(token.term);
          indexedTerms.add(token.term);
        }
        indexedWordCount += 1;

        if (indexedWordCount % 25000 === 0) {
          await onProgress({
            pageNumber: pageIndex + 1,
            totalPages: pageTexts.length,
            indexedWordCount
          });
          if (isCancelled()) return null;
        }
      }
    }

    if (isCancelled()) return null;
    const forwardIndex = ForwardIndex.fromPageTexts(pageTexts);
    return {
      index,
      permutermIndex,
      trigramIndex,
      forwardIndex,
      indexedWordCount,
      extractedCharacterCount
    };
  }

  const builder = { build };

export default builder;
