const assert = require("node:assert/strict");
const test = require("node:test");
const StringBTree = require("../indexes/btree.js");
const PermutermIndex = require("../indexes/permuterm-index.js");
const SearchTokenizer = require("../search/tokenizer.js");
const TrigramIndex = require("../indexes/trigram-index.js");
const SearchIndexBuilder = require("../search/index-builder.js");
const SearchQueryExecutor = require("../search/query-executor.js");
const ForwardIndex = require("../indexes/forward-index.js");
const Bm25 = require("../search/bm25.js");
const Tfidf = require("../search/tfidf.js");
const QueryExpansion = require("../search/query-expansion.js");
const HybridSearch = require("../search/hybrid-search.js");

test("tokenizer uses ASCII alphanumerics and retains offsets and ordinals", () => {
  assert.deepEqual(Array.from(SearchTokenizer.tokenizePage("Apple, café42!")), [
    { term: "apple", position: 0, ordinal: 0 },
    { term: "caf", position: 7, ordinal: 1 },
    { term: "42", position: 11, ordinal: 2 }
  ]);
  assert.deepEqual(SearchTokenizer.tokenizeQuery("APP, café42"), ["app", "caf", "42"]);
  assert.deepEqual(SearchTokenizer.tokenizeQuery("c*t", { allowWildcards: true }), ["c*t"]);
});

test("ranked tokenization removes shared stopwords while exact tokenization keeps them", () => {
  assert.deepEqual(
    SearchTokenizer.tokenizeWithoutStopwords("The cat and the memory"),
    ["cat", "memory"]
  );
  assert.deepEqual(
    SearchTokenizer.removeStopwords(["the", "memory"], new Set(["the"])),
    ["memory"]
  );
  assert.deepEqual(
    SearchTokenizer.tokenizeQuery("the memory"),
    ["the", "memory"]
  );
  assert.throws(
    () => SearchTokenizer.removeStopwords("memory"),
    /array/
  );
});

test("index builder creates a searchable index and reports character count", async () => {
  const result = await SearchIndexBuilder.build(["Apple banana", "application"]);

  assert.equal(result.indexedWordCount, 3);
  assert.equal(result.extractedCharacterCount, 25);
  assert.deepEqual(
    result.trigramIndex.findCandidates("app").map(({ term }) => term),
    ["apple", "application"]
  );
  assert.deepEqual(result.index.prefixSearch("app").map(({ key }) => key), [
    "apple",
    "application"
  ]);
  assert.deepEqual(
    result.permutermIndex.prefixSearch("le$app").map(({ term }) => term),
    ["apple"]
  );
});

test("forward index stores term frequencies, lengths, and document frequencies", () => {
  const forwardIndex = ForwardIndex.fromPageTexts([
    "memory memory RAM",
    "heap memory allocation"
  ]);

  assert.equal(forwardIndex.documentCount, 2);
  assert.equal(forwardIndex.averageDocumentLength, 3);
  assert.equal(forwardIndex.getTermFrequency(1, "memory"), 2);
  assert.equal(forwardIndex.getTermFrequency(2, "heap"), 1);
  assert.equal(forwardIndex.documentFrequency.get("memory"), 2);
  assert.equal(forwardIndex.documentFrequency.get("ram"), 1);
  assert.equal(forwardIndex.documentLengths.get(1), 3);
  assert.equal(forwardIndex.documentLengths.get(2), 3);

  const restored = ForwardIndex.deserialize(
    JSON.parse(JSON.stringify(forwardIndex.serialize()))
  );
  assert.equal(restored.getTermFrequency(1, "memory"), 2);
  assert.equal(restored.documentFrequency.get("heap"), 1);
  assert.equal(restored.averageDocumentLength, 3);
});

test("forward index excludes stopwords but exact search retains stopword matches", async () => {
  const pageTexts = ["the memory", "the heap"];
  const forwardIndex = ForwardIndex.fromPageTexts(pageTexts);
  const { index, permutermIndex } =
    await SearchIndexBuilder.build(pageTexts);

  assert.equal(forwardIndex.documentFrequency.has("the"), false);
  assert.equal(forwardIndex.documentLengths.get(1), 1);
  assert.equal(forwardIndex.averageDocumentLength, 1);
  assert.equal(Bm25.search(forwardIndex, "the memory").length, 1);
  assert.equal(
    SearchQueryExecutor.search(
      index,
      permutermIndex,
      pageTexts,
      "the",
      { includeSnippets: false }
    ).length,
    2
  );
});

test("BM25 ranks repeated terms, rarity, and shorter pages with standard parameters", () => {
  const forwardIndex = ForwardIndex.fromPageTexts([
    "alpha alpha beta",
    "alpha",
    "beta beta beta beta",
    "unrelated"
  ]);

  const alphaResults = Bm25.search(forwardIndex, "alpha");
  assert.deepEqual(
    alphaResults.map(({ page }) => page),
    [2, 1]
  );
  assert.ok(alphaResults[0].score > alphaResults[1].score);
  assert.deepEqual(alphaResults[0].matchedTerms, ["alpha"]);

  const betaResults = Bm25.search(forwardIndex, "beta");
  assert.deepEqual(
    betaResults.map(({ page }) => page),
    [3, 1]
  );
  assert.ok(betaResults[0].score > betaResults[1].score);

  assert.deepEqual(Bm25.search(forwardIndex, "missing"), []);
  assert.throws(
    () => Bm25.search(null, "alpha"),
    /forward index/
  );
});

test("BM25 supports top-k limits and deterministic page tie-breaking", () => {
  const forwardIndex = ForwardIndex.fromPageTexts([
    "same",
    "same",
    "same"
  ]);

  assert.deepEqual(
    Bm25.search(forwardIndex, "same", { limit: 2 })
      .map(({ page }) => page),
    [1, 2]
  );
  assert.ok(Bm25.inverseDocumentFrequency(3, 3) > 0);
});

test("TF-IDF cosine ranks normalized sparse document vectors", () => {
  const forwardIndex = ForwardIndex.fromPageTexts([
    "apple banana",
    "apple apple",
    "banana",
    "unrelated"
  ]);

  const documentVectors =
    Tfidf.buildDocumentVectors(forwardIndex);
  const appleResults = Tfidf.search(
    forwardIndex,
    "apple",
    { documentVectors }
  );

  assert.deepEqual(
    appleResults.map(({ page }) => page),
    [2, 1]
  );
  assert.equal(appleResults[0].score, 1);
  assert.ok(appleResults[1].score > 0 && appleResults[1].score < 1);
  assert.deepEqual(appleResults[0].matchedTerms, ["apple"]);
  assert.deepEqual(Tfidf.search(forwardIndex, "missing"), []);

  assert.equal(
    Tfidf.sparseDot(
      new Map([["apple", 0.5], ["banana", 0.5]]),
      new Map([["apple", 1]])
    ),
    0.5
  );
});

test("TF-IDF supports top-k limits and rejects invalid sparse vectors", () => {
  const forwardIndex = ForwardIndex.fromPageTexts(["alpha", "alpha beta"]);

  assert.equal(
    Tfidf.search(forwardIndex, "alpha", { limit: 1 })
      .length,
    1
  );
  assert.throws(
    () => Tfidf.sparseDot([], new Map()),
    /maps/
  );
});

test("query expansion derives explainable related terms from document vectors", () => {
  const forwardIndex = ForwardIndex.fromPageTexts([
    "RAM memory cache",
    "RAM memory allocation",
    "memory heap",
    "heap garbage",
    "allocation garbage"
  ]);
  const termVectors =
    QueryExpansion.buildTermVectors(forwardIndex);

  const related =
    QueryExpansion.getRelatedTerms(
      "ram",
      termVectors,
      forwardIndex,
      { minimumDocumentFrequency: 2, limit: 5 }
    );

  assert.ok(related.some(({ term }) => term === "memory"));
  const memoryRelation = related.find(({ term }) => term === "memory");
  assert.ok(memoryRelation.score > 0);
  assert.ok(memoryRelation.supportingPages.includes(1));
  assert.ok(memoryRelation.supportingPages.includes(2));
  assert.equal(
    related.some(({ term }) => term === "the"),
    false
  );

  const expanded =
    QueryExpansion.expandQuery(
      forwardIndex,
      "ram",
      termVectors
    );
  assert.ok(expanded.queryVector.has("ram"));
  assert.ok(expanded.queryVector.has("memory"));
  assert.ok(expanded.expansions.some(({ term }) => term === "memory"));

  const expandedResults =
    QueryExpansion.search(
      forwardIndex,
      "ram",
      { termVectors }
    );
  assert.ok(expandedResults.length >= 3);
  assert.ok(expandedResults.some(({ page }) => page === 3));
  assert.deepEqual(
    expandedResults.map(({ page }) => page).slice(0, 2),
    [2, 1]
  );
});

test("query expansion validates required indexes and supports stopword filtering", () => {
  assert.throws(
    () => QueryExpansion.buildTermVectors(null),
    /forward index/
  );

  const forwardIndex = ForwardIndex.fromPageTexts([
    "the memory",
    "the RAM",
    "memory RAM"
  ]);
  const termVectors =
    QueryExpansion.buildTermVectors(forwardIndex);
  const related =
    QueryExpansion.getRelatedTerms(
      "ram",
      termVectors,
      forwardIndex,
      { limit: 10, minimumDocumentFrequency: 2 }
    );
  assert.equal(related.some(({ term }) => term === "the"), false);
});

test("hybrid Reciprocal Rank Fusion merges independent rankings", () => {
  const fused = HybridSearch.reciprocalRankFusion([
    [{ page: 2, score: 5 }, { page: 1, score: 3 }],
    [{ page: 1, score: 0.8 }, { page: 3, score: 0.7 }]
  ], { limit: 3 });

  assert.equal(fused[0].page, 1);
  assert.equal(fused.length, 3);
  assert.equal(fused.find(({ page }) => page === 1).sources.length, 2);
  assert.deepEqual(
    HybridSearch.reciprocalRankFusion(
      [[{ page: 1 }]],
      { limit: 1 }
    ).map(({ page }) => page),
    [1]
  );
  assert.throws(
    () => HybridSearch.reciprocalRankFusion("not an array"),
    /array/
  );
  assert.throws(
    () => HybridSearch.reciprocalRankFusion([[{ score: 1 }]]),
    /page/
  );
});

test("permuterm index stores rotations and restores rotation-to-term mappings", () => {
  const permutermIndex = new PermutermIndex(1);
  permutermIndex.addTerm("cat");

  assert.deepEqual(
    permutermIndex.prefixSearch("at$").map(({ key, term }) => ({ key, term })),
    [{ key: "at$c", term: "cat" }]
  );
  assert.deepEqual(
    permutermIndex.prefixSearch("$ca").map(({ key, term }) => ({ key, term })),
    [{ key: "$cat", term: "cat" }]
  );

  const restored = PermutermIndex.deserialize(
    JSON.parse(JSON.stringify(permutermIndex.serialize()))
  );
  assert.deepEqual(
    restored.prefixSearch("t$").map(({ term }) => term),
    ["cat"]
  );
});

test("index builder reports progress and stops when the build is cancelled", async () => {
  let progressReports = 0;
  const result = await SearchIndexBuilder.build(
    [Array(25000).fill("word").join(" ")],
    {
      onProgress: async ({ indexedWordCount }) => {
        progressReports += 1;
        assert.equal(indexedWordCount, 25000);
      },
      isCancelled: () => true
    }
  );

  assert.equal(progressReports, 1);
  assert.equal(result, null);
});

test("query executor uses single-word prefixes and returns unranked occurrences", async () => {
  const pageTexts = ["Apple application banana", "apply band"];
  const { index } = await SearchIndexBuilder.build(pageTexts);

  const results = SearchQueryExecutor.search(
    index,
    new PermutermIndex(2),
    pageTexts,
    "app"
  );

  assert.deepEqual(
    results.map(({ page, occurrenceCount }) => ({ page, occurrenceCount })),
    [
      { page: 1, occurrenceCount: 2 },
      { page: 2, occurrenceCount: 1 }
    ]
  );
  assert.deepEqual(
    results[0].occurrences.map(({ position, terms }) => ({ position, terms })),
    [
      { position: 0, terms: ["apple"] },
      { position: 6, terms: ["application"] }
    ]
  );
  const firstOccurrence = results[0].occurrences[0];
  assert.equal(
    firstOccurrence.snippet.slice(firstOccurrence.matchStart, firstOccurrence.matchEnd),
    "Apple"
  );
  assert.equal(Object.hasOwn(results[0], "score"), false);
});

test("query executor loads only matched pages from a lazy page text source", async () => {
  const pageTexts = ["alpha beta", "unrelated text"];
  const { index, permutermIndex } = await SearchIndexBuilder.build(pageTexts);
  const loadedPages = [];
  const lazyPages = {
    length: pageTexts.length,
    getPageText: async (page) => {
      loadedPages.push(page);
      return pageTexts[page - 1];
    }
  };

  const results = await SearchQueryExecutor.search(
    index,
    permutermIndex,
    lazyPages,
    "alpha"
  );

  assert.deepEqual(loadedPages, [1]);
  assert.equal(results[0].occurrences[0].snippet.slice(
    results[0].occurrences[0].matchStart,
    results[0].occurrences[0].matchEnd
  ), "alpha");
});

test("query executor can return stored match metadata without loading page text", async () => {
  const pageTexts = ["alpha beta", "alpha gamma"];
  const { index, permutermIndex } = await SearchIndexBuilder.build(pageTexts);
  let pageTextLoads = 0;
  const results = await SearchQueryExecutor.search(
    index,
    permutermIndex,
    {
      length: pageTexts.length,
      getPageText: async () => {
        pageTextLoads += 1;
        return pageTexts[0];
      }
    },
    "alpha",
    { includeSnippets: false }
  );

  assert.equal(pageTextLoads, 0);
  assert.equal(results[0].occurrences[0].snippet, undefined);
  assert.equal(results[0].occurrences[0].position, 0);
});

test("query executor matches multi-word phrases using consecutive token ordinals", async () => {
  const pageTexts = [
    "quick brown fox; quick red fox",
    "brown quick red fox",
    "quick,brown fox"
  ];
  const { index, permutermIndex } = await SearchIndexBuilder.build(pageTexts);
  const restoredIndex = StringBTree.deserialize(
    JSON.parse(JSON.stringify(index.serialize()))
  );
  const restoredPermutermIndex = PermutermIndex.deserialize(
    JSON.parse(JSON.stringify(permutermIndex.serialize()))
  );

  const results = SearchQueryExecutor.search(
    index,
    permutermIndex,
    pageTexts,
    "qui bro"
  );
  const restoredResults = SearchQueryExecutor.search(
    restoredIndex,
    restoredPermutermIndex,
    pageTexts,
    "qui bro"
  );
  const wildcardPhraseResults = SearchQueryExecutor.search(
    index,
    permutermIndex,
    pageTexts,
    "qu*k bro"
  );

  assert.deepEqual(
    results.map(({ page, occurrenceCount }) => ({ page, occurrenceCount })),
    [
      { page: 1, occurrenceCount: 1 },
      { page: 3, occurrenceCount: 1 }
    ]
  );
  assert.deepEqual(restoredResults, results);
  assert.deepEqual(wildcardPhraseResults, results);
  assert.deepEqual(results[0].occurrences[0].terms, ["quick", "brown"]);
  assert.equal(
    results[0].occurrences[0].snippet.slice(
      results[0].occurrences[0].matchStart,
      results[0].occurrences[0].matchEnd
    ),
    "quick brown"
  );
  assert.deepEqual(
    SearchQueryExecutor.search(index, permutermIndex, pageTexts, "quick fox"),
    []
  );
});

test("query executor suggests spelling corrections from trigram and edit-distance candidates", async () => {
  const pageTexts = ["apple quick brown fox"];
  const { index, trigramIndex } = await SearchIndexBuilder.build(pageTexts);

  assert.deepEqual(
    SearchQueryExecutor.suggest(index, trigramIndex, "aplpe"),
    ["apple"]
  );
  assert.deepEqual(
    SearchQueryExecutor.suggest(index, trigramIndex, "quik brown"),
    ["quick brown"]
  );
  assert.deepEqual(SearchQueryExecutor.suggest(index, trigramIndex, "zzzz"), []);
  assert.deepEqual(SearchQueryExecutor.suggest(index, trigramIndex, "app"), []);

  const restored = TrigramIndex.deserialize(
    JSON.parse(JSON.stringify(trigramIndex.serialize()))
  );
  assert.deepEqual(restored.findCandidates("aplpe"), trigramIndex.findCandidates("aplpe"));
});

test("permuterm wildcards resolve prefix, suffix, and middle patterns", async () => {
  const pageTexts = ["cat cot cut coat scatter"];
  const { index, permutermIndex } = await SearchIndexBuilder.build(pageTexts);

  const search = (query) =>
    SearchQueryExecutor.search(index, permutermIndex, pageTexts, query)
      .flatMap((page) => page.occurrences.map((occurrence) => occurrence.terms[0]));

  assert.deepEqual(search("ca*"), ["cat"]);
  assert.deepEqual(search("*at"), ["cat", "coat"]);
  assert.deepEqual(search("c*t"), ["cat", "cot", "cut", "coat"]);
  assert.deepEqual(search("*"), ["cat", "cot", "cut", "coat", "scatter"]);
  assert.throws(() => search("c*t*"), /Only one wildcard/);
});
