import { useCallback, useEffect, useState } from 'react';

export interface Microphone {
    id: string;
    label: string;
}

interface MicrophoneList {
    microphones: Microphone[];
    /** Name of the microphone the browser uses by default, where the browser says (Chrome, Edge). */
    defaultLabel: string;
}

const EMPTY: MicrophoneList = { microphones: [], defaultLabel: '' };

// Chrome and Edge list these on top of the real microphones they point at.
const ALIAS_IDS = ['default', 'communications'];

/**
 * The microphones connected to this device, kept up to date as they come and go.
 *
 * Browsers hide the names until the user has allowed the microphone, so the list is empty
 * before the first recording. Call `refresh` once a recording has started. Never asks for
 * permission itself.
 */
export const useMicrophones = () => {
    const [list, setList] = useState<MicrophoneList>(EMPTY);

    const refresh = useCallback(async () => {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.label);
            const microphones = inputs.filter((d) => !ALIAS_IDS.includes(d.deviceId));
            const alias = inputs.find((d) => d.deviceId === 'default');
            const behindAlias =
                alias && microphones.find((d) => d.groupId && d.groupId === alias.groupId);
            setList({
                microphones: microphones.map((d) => ({ id: d.deviceId, label: d.label })),
                defaultLabel: behindAlias?.label ?? '',
            });
        } catch {
            // No device list in this browser: the menu stays hidden and the default is used.
            setList(EMPTY);
        }
    }, []);

    useEffect(() => {
        void refresh();
        const media = navigator.mediaDevices;
        media?.addEventListener?.('devicechange', refresh);
        return () => media?.removeEventListener?.('devicechange', refresh);
    }, [refresh]);

    return { ...list, refresh };
};
