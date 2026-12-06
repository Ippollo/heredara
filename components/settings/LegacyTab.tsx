/**
 * LegacyTab - Recipient setup for the Legacy portal, inside Settings.
 *
 * The portal and the clone chat stay as they are; this is the only owner-facing
 * entry point (recipients, dedication and voice note, portal access, archive download).
 * ConfigSection stops the dedication recorder and releases the microphone when this
 * tab unmounts, so switching tabs or closing Settings never leaves the mic open.
 */

import React from 'react';
import { ConfigSection } from '../legacy';
import { useJournal } from '../../contexts/JournalContext';

const LegacyTab: React.FC = () => {
    const { entries, voiceSettings } = useJournal();
    return <ConfigSection entries={entries} voiceSettings={voiceSettings} />;
};

export default LegacyTab;
