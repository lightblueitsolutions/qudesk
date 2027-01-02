/**
 * How large token numbers may stand on a TV so that every one is seen whole (D-0490). All sizes are in hundredths of the
 * screen's width (vw); a TV is 16:9, so its height is 56.25 of them. The letters are tabular: a bold character of the
 * display font is at most 0.66 of its size wide.
 */
const CHAR = 0.66;
const tenth = (n: number) => Math.floor(n * 10) / 10;

/** The size of `count` calls side by side over the whole width, each on one line. */
export function callSize(tokens: string[], most = 15): number {
  const chars = Math.max(1, ...tokens.map((x) => x.length));
  return Math.min(most, tenth((95.2 / Math.max(1, tokens.length) - 3) / (chars * CHAR)));
}

/** The largest size at which all numbers of one stage stand whole in its column of the pipeline board. */
export function stageSize({ tokens, stages, boards, line, most }: {
  tokens: string[]; /** Columns on the board. */ stages: number; /** Pipelines, one over the other. */ boards: number;
  /** Is the company's line at the foot? */ line: boolean; most: number;
}): number {
  const width = 100 / Math.max(1, stages) - 4.8;
  // Without the head of the TV, the company's line, and the name and edges of the stage; "+3" needs a line too.
  const height = (56.25 - 7.1 - (line ? 4.8 : 0)) / Math.max(1, boards) - (boards > 1 ? 3 : 0) - 9 - 2;
  const chars = Math.max(1, ...tokens.map((x) => x.length));
  for (let size = most; size > 1.5; size = tenth(size - 0.1 + 0.001)) {
    const across = Math.max(0, Math.floor((width + 2.4) / (chars * CHAR * size + 0.8 + 2.4)));
    const down = Math.floor((height + 1) / (size * 1.1 + 1));
    if (across * down >= tokens.length) return size;
  }
  return 1.5;
}
