import { version } from '../../package.json';

const FEEDBACK_EMAIL = 'hello@heredara.com';

/** Opens an email draft. Only the app version is filled in: no account or journal details. */
export const feedbackHref = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(
    `Heredara feedback (version ${version})`
)}`;

export { FEEDBACK_EMAIL };
