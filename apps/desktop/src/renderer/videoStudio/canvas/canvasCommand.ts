export type CanvasCommand = "arrange" | "undo_arrange";
/** Deliberately narrow: only standalone, explicit UI commands. Never swallow mixed edits or questions. */
export function parseCanvasCommand(text: string): CanvasCommand | undefined {
  const input = text.trim().replace(/[。！!]+$/, "").trim();
  const polite = "(?:(?:请|麻烦|帮我|请帮我|请帮忙|帮忙)\\s*)?";
  if (new RegExp(`^${polite}(?:重新|自动)?(?:整理|排列|排好)(?:一下)?(?:当前)?(?:画布节点|节点布局|画布|节点)(?:一下)?(?:吧)?$`).test(input)
    || /^(?:auto[- ]?layout|arrange|tidy)(?: the)? (?:canvas|nodes)$/i.test(input)) return "arrange";
  if (new RegExp(`^${polite}撤销(?:上次|刚才)?(?:自动)?(?:画布|节点)?(?:整理|排列|布局)(?:一下)?(?:吧)?$`).test(input)
    || /^undo (?:auto[- ]?layout|(?:canvas |node )?(?:arrangement|layout))$/i.test(input)) return "undo_arrange";
  return undefined;
}
