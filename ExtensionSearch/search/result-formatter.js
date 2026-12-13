export function createSnippet(pageText, occurrence) {
  const snippetStart = Math.max(0, occurrence.position - 70);
  const snippetEnd = Math.min(pageText.length, occurrence.end + 70);
  const snippet = pageText.slice(snippetStart, snippetEnd);
  return {
    snippet,
    leadingEllipsis: snippetStart > 0,
    trailingEllipsis: snippetEnd < pageText.length,
    matchStart: occurrence.position - snippetStart,
    matchEnd: occurrence.end - snippetStart,
    position: occurrence.position,
    terms: occurrence.terms
  };
}

export function formatResults(resultsByPage, pageTexts, options) {
  const isLazyPageTextSource = !Array.isArray(pageTexts);
  const formatMetadata = (page, pageOccurrences) => ({
    page,
    occurrenceCount: pageOccurrences.length,
    occurrences: pageOccurrences
      .sort((left, right) => left.position - right.position)
      .map((occurrence) => ({ ...occurrence }))
  });

  const metadataResults = Array.from(resultsByPage, ([page, pageOccurrences]) =>
    formatMetadata(page, pageOccurrences)
  ).sort((left, right) => left.page - right.page);
  if (options.includeSnippets === false) return metadataResults;

  const formatResult = (page, pageOccurrences, pageText) => ({
    page,
    occurrenceCount: pageOccurrences.length,
    occurrences: pageOccurrences
      .sort((left, right) => left.position - right.position)
      .map((occurrence) => createSnippet(pageText, occurrence))
  });

  if (isLazyPageTextSource) {
    return Promise.all(
      Array.from(resultsByPage, async ([page, pageOccurrences]) =>
        formatResult(page, pageOccurrences, (await pageTexts.getPageText(page)) || "")
      )
    ).then((results) => results.sort((left, right) => left.page - right.page));
  }

  return Array.from(resultsByPage, ([page, pageOccurrences]) =>
    formatResult(page, pageOccurrences, pageTexts[page - 1] || "")
  ).sort((left, right) => left.page - right.page);
}
