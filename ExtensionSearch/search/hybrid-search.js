(function exposeHybridSearch(global) {
  function reciprocalRankFusion(rankings, options = {}) {
    if (!Array.isArray(rankings)) {
      throw new TypeError("Rankings must be an array.");
    }

    const constant =
      Number.isInteger(options.constant) && options.constant >= 0
        ? options.constant
        : 60;
    const limit =
      Number.isInteger(options.limit) && options.limit > 0
        ? options.limit
        : null;
    const fused = new Map();

    rankings.forEach((ranking) => {
      if (!Array.isArray(ranking)) {
        throw new TypeError("Each ranking must be an array.");
      }
      ranking.forEach((result, index) => {
        if (!result || !Number.isInteger(result.page) || result.page < 1) {
          throw new TypeError("Ranking results must include page numbers.");
        }
        const rank = index + 1;
        const contribution = 1 / (constant + rank);
        const previous = fused.get(result.page) || {
          page: result.page,
          score: 0,
          sources: []
        };
        previous.score += contribution;
        previous.sources.push({
          rank,
          score: result.score
        });
        fused.set(result.page, previous);
      });
    });

    const results = Array.from(fused.values())
      .sort((left, right) =>
        right.score - left.score ||
        left.page - right.page
      );
    return limit === null ? results : results.slice(0, limit);
  }

  const hybrid = { reciprocalRankFusion };
  global.HybridSearch = hybrid;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = hybrid;
  }
})(globalThis);
