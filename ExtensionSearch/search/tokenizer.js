(function exposeSearchTokenizer(global) {



  function* tokenizePage(text) {
    if (typeof text !== "string") {
      throw new TypeError("Page text must be a string.");
    }

    let ordinal = 0;
    for (const match of text.matchAll(/[A-Za-z0-9]+/g)) {
      yield {
        term: match[0].toLowerCase(),
        position: match.index,
        ordinal
      };
      ordinal += 1;
    }
  }



  function tokenizeQuery(query, options = {}) {
    if (typeof query !== "string") {
      throw new TypeError("Search query must be a string.");
    }

    const allowWildcards =
      typeof options === "boolean" ? options : Boolean(options?.allowWildcards);
    const pattern = allowWildcards ? /[A-Za-z0-9*]+/g : /[A-Za-z0-9]+/g;

    return Array.from(
      query.matchAll(pattern),
      (match) => match[0].toLowerCase()
    );
  }

  const DEFAULT_STOPWORDS = new Set([
    "a", "an", "and", "are", "as", "at", "be", "been", "being",
    "by", "for", "from", "had", "has", "have", "he", "her", "hers",
    "him", "his", "in", "is", "it", "its", "of", "on", "or",
    "our", "ours", "she", "that", "the", "their", "theirs", "them",
    "there", "these", "they", "this", "those", "to", "was", "we",
    "were", "with", "you", "your", "yours"
  ]);

  function removeStopwords(tokens, stopwords = DEFAULT_STOPWORDS) {
    if (!Array.isArray(tokens)) {
      throw new TypeError("Stopword removal requires an array of tokens.");
    }
    const excluded = stopwords instanceof Set
      ? stopwords
      : new Set(stopwords);
    return tokens.filter((token) => !excluded.has(token));
  }

  function tokenizeWithoutStopwords(query, options = {}) {
    const tokens = tokenizeQuery(query, options);
    return removeStopwords(tokens, options.stopwords);
  }



  const tokenizer = {
    DEFAULT_STOPWORDS,
    removeStopwords,
    tokenizePage,
    tokenizeQuery,
    tokenizeWithoutStopwords
  };
  global.SearchTokenizer = tokenizer;


  
  if (typeof module !== "undefined" && module.exports) {
    module.exports = tokenizer;
  }
  
})(globalThis);
