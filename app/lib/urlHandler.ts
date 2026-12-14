import { createParserConfig } from './cli'
import { parse as parseShellCommand } from 'shell-quote'

export function isTabbyURL (arg: string): boolean {
    return arg.toLowerCase().startsWith('tabby://')
}

export function isSSHURL (arg: string): boolean {
    return arg.toLowerCase().startsWith('ssh://')
}

/** URLs Tabby opens when passed on the command line (tabby://, ssh://) */
export function isHandledURL (arg: string): boolean {
    return isTabbyURL(arg) || isSSHURL(arg)
}

/**
 * ssh://[user[;params]@]host[:port][/] (RFC draft-ietf-secsh-scp-sftp-ssh-uri),
 * as launched by web portals such as PAM / password vault "Start SSH session" buttons.
 * Opens an SSH quick connect tab.
 */
export function parseSSHURL (url: string): any {
    try {
        const parsed = new URL(url.trim())
        if (parsed.protocol.toLowerCase() !== 'ssh:' || !parsed.hostname) {
            console.error('Not an ssh:// URL with a host:', url)
            return null
        }
        // ;fingerprint=... connection parameters are not supported
        const user = decodeURIComponent(parsed.username).split(';')[0]
        let host = decodeURIComponent(parsed.hostname)
        if (host.includes(':') && !host.startsWith('[')) {
            host = `[${host}]`
        }
        const port = parsed.port || '22'
        const query = `${user ? `${user}@` : ''}${host}:${port}`
        console.log(`URL Handler - parsed ssh URL to quick connect query: ${query}`)
        return {
            _: ['quickConnect'],
            providerId: 'ssh',
            query,
        }
    } catch (e) {
        console.error('Failed to parse ssh:// URL:', e)
        return null
    }
}

export function parseTabbyURL (url: string, cwd: string = process.cwd()): any {
    try {
        if (!isTabbyURL(url)) {
            return null
        }

        // NOTE: the url host may be lowercased (xdg-open), need to use the original command
        const urlInstance = new URL(url)
        const command = urlInstance.host || urlInstance.pathname.replace(/^\/+/, '')
        const config = createParserConfig(cwd)
        const commandConfig = config.commands.find(cmd => {
            const primaryCommand = Array.isArray(cmd.command) ? cmd.command[0] : cmd.command
            return command.toLowerCase() === primaryCommand.split(/\s+/)[0].toLowerCase()
        })
        if (!commandConfig) {
            console.error(`Unknown command in tabby:// URL: ${command}`)
            return null
        }
        const primaryCommand = Array.isArray(commandConfig.command) ? commandConfig.command[0] : commandConfig.command
        const actualCommand = primaryCommand.split(/\s+/)[0]
        const argv: any = {
            _: [actualCommand],
        }
        for (const [key, value] of urlInstance.searchParams.entries()) {
            let parsedValue: any = value
            const optionConfig = commandConfig.options?.[key] ?? commandConfig.positionals?.[key]
            if (optionConfig) {
                switch (optionConfig.type) {
                    case 'boolean':
                        parsedValue = value === 'true' || value === ''
                        break
                    case 'number':
                        parsedValue = parseInt(value, 10)
                        break
                    case 'array':
                        parsedValue = parseShellCommand(value).filter(item => typeof item === 'string')
                        break
                    case 'string':
                    default:
                        parsedValue = value
                        break
                }
            } else {
                parsedValue = value
            }
            argv[key] = parsedValue
        }

        console.log(`URL Handler - Safely parsed [${url}] to:`, JSON.stringify(argv))
        return argv
    } catch (e) {
        console.error('Failed to parse tabby:// URL:', e)
        return null
    }
}

export function parseHandledURL (url: string, cwd: string = process.cwd()): any {
    return isSSHURL(url) ? parseSSHURL(url) : parseTabbyURL(url, cwd)
}
