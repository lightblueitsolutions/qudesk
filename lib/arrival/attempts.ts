/** The line was lost while something was sent. The next press carries the same id, so nothing is done twice. */
export const LINE_LOST = "The connection was lost. Press again: nothing is done twice.";
/** Something that was only asked for did not come; beside it stands "Try again". */
export const NO_ANSWER = "The connection was lost.";

/** One id per thing somebody is trying to do, kept until it worked: a press after a lost line is the same press. */
export class Attempts {
  private ids = new Map<string, string>();
  id(of: string): string {
    const known = this.ids.get(of) ?? crypto.randomUUID();
    this.ids.set(of, known);
    return known;
  }
  done(of: string) { this.ids.delete(of); }
}
