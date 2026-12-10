/**
 * What the conversation that checks others together is asked (renderer
 * store/agent-together.ts starts it, once all of them are done).
 */
export interface ReviewMember {
  title: string
  /** What the user asked in it, oldest first. */
  asks: string[]
  /** What it said at the end. */
  said: string
}

export interface ReviewRequest {
  members: ReviewMember[]
  /** Files (project paths) and scene objects (ids) more than one of them changed. */
  things: string[]
  /** The shared files as they were before any of them, under `dir`. */
  base: { dir: string; files: string[] } | null
  /** What the user changed by hand meanwhile. */
  byHand: string[]
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** The line the check ends with: shown to the user in the conversations it checked. */
const RESULT = /^[ 	*_`>-]*Result:[ 	*_`]*(.+?)[ 	*_`.]*$/im

export function reviewPrompt(request: ReviewRequest): string {
  const members = request.members.map((m, i) => `${i + 1}. ${JSON.stringify(m.title)}\n   Asked: ${m.asks.map((a) => JSON.stringify(clip(a, 800))).join(' then ')}\n   Said at the end: ${JSON.stringify(clip(m.said, 1200))}`)
  return `<check-together>
Foliage starts this by itself; the user did not write it. These conversations worked in this project at the same time and changed the same things. All are done. Make sure that together they work, and that nothing either of them was asked for got lost.

${members.join('\n')}

Changed by more than one: ${request.things.join(', ')}
${request.base ? `How these files were before any of them: ${request.base.dir}/ (${request.base.files.join(', ')}). For comparing only; don't change that folder.\n` : ''}${request.byHand.length ? `The user changed this by hand meanwhile; it stays as they left it:\n- ${request.byHand.join('\n- ')}\n` : ''}
How:
1. Look at the shared things as they are now and compare with what each was asked. Look for work that got lost or was half overwritten, things done twice (two systems for the same job, the same key or object used for two things) and values that fight each other (one made the player faster, the other made the jumps shorter).
2. Run check_game_code if code is involved, and play-test what they share, once.
3. If it fits, change nothing. If something small clashes, fix it so both requests hold. Keep to the shared things: no new features, no redesign, no tidying.
4. If the two requests really contradict each other, don't choose for the user: leave the game working and ask them one plain question with the options; the result line is then that question, ending with a question mark.

Then tell the user in one to three plain sentences (no file names unless needed) what you found and did. End with one line, exactly in this form, in at most twelve plain words:
Result: <what they should know>
</check-together>`
}

/** The check's result line, or null when it gave none. */
export function reviewResult(said: string): string | null {
  const found = RESULT.exec(said)?.[1]?.replace(/\*+/g, '').trim()
  return found ? clip(found, 160) : null
}

/** The check needs the user to choose. */
export const isQuestion = (result: string | null | undefined): boolean => !!result?.trim().endsWith('?')

/** What it said without the result line (shown in its own conversation); a question stays, as plain text. */
export const withoutResult = (said: string): string => said.replace(new RegExp(RESULT.source, 'gim'), (_line, result: string) => (isQuestion(result) ? `**${result}**` : '')).trimEnd()
