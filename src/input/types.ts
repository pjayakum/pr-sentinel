/** What pr-sentinel reviews, wherever it came from. */
export interface ReviewInput {
  source: "github" | "local";
  title: string;
  body: string;
  /** Raw git-format diff text. */
  diffText: string;
  /** The PR's URL, for GitHub input. */
  url?: string;
  /** The commit the diff ends at: the PR's head, or the local HEAD. */
  headSha?: string;
}

/** Input could not be obtained (bad URL, PR not found, not a git repo, …): pr-sentinel can't run. */
export class InputError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "InputError";
  }
}
