import { ConnectableProfile, Profile, TerminalColorScheme } from 'tabby-core'
import { ProfileSendDelayOptions } from '../sendDelay'

export interface ResizeEvent {
    columns: number
    rows: number
}

export interface BaseTerminalProfile extends Profile {
    terminalColorScheme: TerminalColorScheme | null
    /** Per-profile send delay; `useGlobal` means the global settings apply */
    sendDelay?: ProfileSendDelayOptions
}

export interface ConnectableTerminalProfile extends BaseTerminalProfile, ConnectableProfile {}
