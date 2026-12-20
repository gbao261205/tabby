/**
 * Session logging: everything a terminal shows, written to a plain text file
 * (like "Log Session" in SecureCRT).
 *
 * Terminal output is full of escape sequences, carriage returns and backspaces
 * (pagers such as --More-- erase themselves that way), so it is turned into
 * clean lines first, the way they end up looking on screen.
 */

export interface SessionLogOptions {
    /** Folder the logs go to; empty for the default one */
    folder: string
    /** Start logging every new terminal tab */
    autoStart: boolean
    /** Put the time in front of every line */
    timestamps: boolean
}

export const SESSION_LOG_DEFAULTS: SessionLogOptions = {
    folder: '',
    autoStart: false,
    timestamps: false,
}

export function normalizeSessionLogOptions (options?: Partial<SessionLogOptions>|null): SessionLogOptions {
    const result = { ...SESSION_LOG_DEFAULTS }
    if (options) {
        if (typeof options.folder === 'string') {
            result.folder = options.folder
        }
        result.autoStart = !!options.autoStart
        result.timestamps = !!options.timestamps
    }
    return result
}

/** A line that only holds a pager prompt: --More--, ---(more)---, ---(more 45%)---, ---- More ---- */
const PAGER_PROMPT = /^\s*(?:--\s*more\s*--|-{2,}\s*\(?\s*more\b[^-]*\)?\s*-{2,})\s*/i

type ParserState = 'text' | 'escape' | 'escapeArgument' | 'csi' | 'string' | 'stringEscape'

/**
 * Turns a terminal output stream into finished lines of plain text.
 * Handles escape sequences split over several chunks.
 */
export class TerminalLineAssembler {
    private line: string[] = []
    private cursor = 0
    private state: ParserState = 'text'
    private csiParams = ''

    /** Feeds output and returns the lines it finished */
    feed (data: string): string[] {
        const done: string[] = []
        for (const char of data) {
            this.feedChar(char, done)
        }
        return done
    }

    /** The unfinished line (often the prompt), or null if it is empty */
    flush (): string|null {
        const text = this.takeLine()
        return text === null || text === '' ? null : text
    }

    private feedChar (char: string, done: string[]): void {
        switch (this.state) {
            case 'escape':
                if (char === '[') {
                    this.state = 'csi'
                    this.csiParams = ''
                } else if (char === ']' || char === 'P' || char === 'X' || char === '^' || char === '_') {
                    // OSC, DCS and other strings: skipped up to BEL or ESC \
                    this.state = 'string'
                } else if ('()*+-./#%'.includes(char)) {
                    // Character set selection etc.: one more character follows
                    this.state = 'escapeArgument'
                } else {
                    this.state = 'text'
                }
                return
            case 'escapeArgument':
                this.state = 'text'
                return
            case 'csi':
                if (char >= '@' && char <= '~') {
                    this.applyCSI(char)
                    this.state = 'text'
                } else {
                    this.csiParams += char
                }
                return
            case 'string':
                if (char === '\x07') {
                    this.state = 'text'
                } else if (char === '\x1b') {
                    this.state = 'stringEscape'
                }
                return
            case 'stringEscape':
                this.state = char === '\\' ? 'text' : 'string'
                return
            case 'text':
                break
        }

        switch (char) {
            case '\x1b':
                this.state = 'escape'
                return
            case '\r':
                this.cursor = 0
                return
            case '\n': {
                const text = this.takeLine()
                if (text !== null) {
                    done.push(text)
                }
                return
            }
            case '\b':
                this.cursor = Math.max(0, this.cursor - 1)
                return
            case '\t':
                do {
                    this.put(' ')
                } while (this.cursor % 8 !== 0)
                return
        }
        const code = char.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f || code >= 0x80 && code < 0xa0) {
            return
        }
        this.put(char)
    }

    private applyCSI (final: string): void {
        // Private sequences such as ESC [ ? 25 l do not move anything
        if (/^[?>=<]/.test(this.csiParams)) {
            return
        }
        const params = this.csiParams.split(';').map(x => parseInt(x, 10))
        const first = isNaN(params[0]) ? 0 : params[0]
        const count = Math.max(1, first)
        switch (final) {
            case 'K':
                if (first === 0) {
                    this.line.length = Math.min(this.line.length, this.cursor)
                } else if (first === 1) {
                    for (let i = 0; i <= this.cursor && i < this.line.length; i++) {
                        this.line[i] = ' '
                    }
                } else {
                    this.line = []
                }
                return
            case 'G':
            case '`':
                this.cursor = count - 1
                return
            case 'H':
            case 'f': {
                // Only the column is kept: a log has no screen to move around in
                const column = params.length > 1 && !isNaN(params[1]) ? params[1] : 1
                this.cursor = Math.max(1, column) - 1
                return
            }
            case 'C':
                this.cursor += count
                return
            case 'D':
                this.cursor = Math.max(0, this.cursor - count)
                return
            case 'P':
                this.line.splice(this.cursor, count)
                return
            case '@':
                if (this.cursor < this.line.length) {
                    this.line.splice(this.cursor, 0, ...' '.repeat(count))
                }
                return
            case 'X':
                for (let i = this.cursor; i < this.cursor + count && i < this.line.length; i++) {
                    this.line[i] = ' '
                }
                return
        }
    }

    private put (char: string): void {
        while (this.line.length < this.cursor) {
            this.line.push(' ')
        }
        this.line[this.cursor] = char
        this.cursor++
    }

    /** Ends the current line; null when it only held a pager prompt */
    private takeLine (): string|null {
        const raw = this.line.join('').replace(/\s+$/, '')
        this.line = []
        this.cursor = 0
        const text = raw.replace(PAGER_PROMPT, '')
        if (text === '' && raw !== '') {
            return null
        }
        return text
    }
}

/** Where a log is written; writes are made in order */
export interface SessionLogWriter {
    write: (text: string) => Promise<void>
    close: () => Promise<void>
}

function pad (n: number, width = 2): string {
    return n.toString().padStart(width, '0')
}

export function formatLogTimestamp (date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** File name for a new log, e.g. "MX-EDGE-01_2026-12-20_10-12-01.txt" */
export function sessionLogFileName (title: string, date: Date): string {
    let name = title
        // eslint-disable-next-line no-control-regex
        .replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_')
        .replace(/\s+/g, ' ')
        .replace(/^[\s._]+|[\s._]+$/g, '')
        .slice(0, 80)
        .trim()
    if (!name) {
        name = 'session'
    }
    const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
    return `${name}_${stamp}.txt`
}

/** Writes terminal output to a log as clean lines */
export class SessionLogger {
    private assembler = new TerminalLineAssembler()
    private stopped = false
    private lineCount = 0

    constructor (
        private writer: SessionLogWriter,
        private options: Pick<SessionLogOptions, 'timestamps'>,
        private now: () => Date = () => new Date(),
    ) { }

    get lines (): number {
        return this.lineCount
    }

    feed (data: string): Promise<void> {
        if (this.stopped) {
            return Promise.resolve()
        }
        const lines = this.assembler.feed(data)
        if (!lines.length) {
            return Promise.resolve()
        }
        return this.writeLines(lines)
    }

    /** Writes the unfinished last line and closes the file */
    async stop (): Promise<void> {
        if (this.stopped) {
            return
        }
        this.stopped = true
        const last = this.assembler.flush()
        try {
            if (last !== null) {
                await this.writeLines([last])
            }
        } finally {
            await this.writer.close()
        }
    }

    private writeLines (lines: string[]): Promise<void> {
        this.lineCount += lines.length
        const prefix = this.options.timestamps ? `[${formatLogTimestamp(this.now())}] ` : ''
        return this.writer.write(lines.map(x => prefix + x + '\n').join(''))
    }
}
