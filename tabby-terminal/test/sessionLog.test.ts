import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TerminalLineAssembler, SessionLogger, sessionLogFileName, normalizeSessionLogOptions, SessionLogWriter } from '../src/sessionLog.ts'

function assemble (...chunks: string[]): string[] {
    const a = new TerminalLineAssembler()
    const lines = chunks.flatMap(x => a.feed(x))
    const last = a.flush()
    return last === null ? lines : [...lines, last]
}

describe('TerminalLineAssembler', () => {
    it('splits lines and keeps the unfinished prompt', () => {
        assert.deepEqual(assemble('noc@MX> show version\r\nHostname: MX\r\nnoc@MX> '), ['noc@MX> show version', 'Hostname: MX', 'noc@MX>'])
    })

    it('strips colors and other escape sequences, also split over chunks', () => {
        assert.deepEqual(assemble('\x1b[1;3', '2mup\x1b[0m  \x1b]0;title\x07ok\r\n'), ['up  ok'])
    })

    it('applies backspaces and carriage returns like a screen', () => {
        assert.deepEqual(assemble('shw\b\bhow\r\n'), ['show'])
        assert.deepEqual(assemble('Progress 10%\rProgress 100%\r\n'), ['Progress 100%'])
    })

    it('removes Cisco and Juniper pager prompts that erase themselves', () => {
        const cisco = assemble('line 1\r\n --More-- ', '\b\b\b\b\b\b\b\b\b\b          \b\b\b\b\b\b\b\b\b\bline 2\r\n')
        assert.deepEqual(cisco, ['line 1', 'line 2'])
        const juniper = assemble('ge-0/0/0 up\r\n---(more 42%)---', '\r                \rge-0/0/1 up\r\n')
        assert.deepEqual(juniper, ['ge-0/0/0 up', 'ge-0/0/1 up'])
        const huawei = assemble('a\r\n  ---- More ----', '\x1b[42D                \x1b[16Db\r\n')
        assert.deepEqual(huawei, ['a', 'b'])
    })

    it('drops a pager prompt left on a line of its own', () => {
        assert.deepEqual(assemble('a\r\n--More--\r\nb\r\n'), ['a', 'b'])
    })

    it('handles erase-line sequences', () => {
        assert.deepEqual(assemble('abcdef\r\x1b[Kxyz\r\n'), ['xyz'])
        assert.deepEqual(assemble('abcdef\x1b[3D\x1b[K\r\n'), ['abc'])
    })

    it('keeps empty lines', () => {
        assert.deepEqual(assemble('a\r\n\r\nb\r\n'), ['a', '', 'b'])
    })

    it('expands tabs', () => {
        assert.deepEqual(assemble('ab\tc\r\n'), ['ab      c'])
    })
})

class MemoryWriter implements SessionLogWriter {
    text = ''
    closed = false
    async write (text: string): Promise<void> {
        this.text += text
    }
    async close (): Promise<void> {
        this.closed = true
    }
}

describe('SessionLogger', () => {
    it('writes finished lines as they come and the last line on stop', async () => {
        const writer = new MemoryWriter()
        const logger = new SessionLogger(writer, { timestamps: false })
        await logger.feed('Switch#show clock\r\n*10:12:01.123 UTC')
        assert.equal(writer.text, 'Switch#show clock\n')
        await logger.feed(' Sun Dec 20 2026\r\nSwitch#')
        await logger.stop()
        assert.equal(writer.text, 'Switch#show clock\n*10:12:01.123 UTC Sun Dec 20 2026\nSwitch#\n')
        assert.equal(writer.closed, true)
        assert.equal(logger.lines, 3)
    })

    it('ignores output after stop', async () => {
        const writer = new MemoryWriter()
        const logger = new SessionLogger(writer, { timestamps: false })
        await logger.stop()
        await logger.feed('late\r\n')
        assert.equal(writer.text, '')
    })

    it('can put the time in front of each line', async () => {
        const writer = new MemoryWriter()
        const logger = new SessionLogger(writer, { timestamps: true }, () => new Date(2026, 11, 20, 9, 5, 7))
        await logger.feed('a\r\nb\r\n')
        assert.equal(writer.text, '[2026-12-20 09:05:07] a\n[2026-12-20 09:05:07] b\n')
    })
})

describe('sessionLogFileName', () => {
    const date = new Date(2026, 11, 20, 10, 12, 1)

    it('uses the tab name and the time', () => {
        assert.equal(sessionLogFileName('MX-EDGE-01', date), 'MX-EDGE-01_2026-12-20_10-12-01.txt')
    })

    it('replaces characters that are not allowed in file names', () => {
        assert.equal(sessionLogFileName('noc@10.1.1.1:22 / core', date), 'noc@10.1.1.1_22 _ core_2026-12-20_10-12-01.txt')
    })

    it('falls back to "session"', () => {
        assert.equal(sessionLogFileName(' :/ ', date), 'session_2026-12-20_10-12-01.txt')
    })
})

describe('normalizeSessionLogOptions', () => {
    it('fills in missing values', () => {
        assert.deepEqual(normalizeSessionLogOptions(undefined), { folder: '', autoStart: false, timestamps: false })
        assert.deepEqual(normalizeSessionLogOptions({ folder: '~/logs', autoStart: true }), { folder: '~/logs', autoStart: true, timestamps: false })
    })
})
