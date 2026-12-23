# Security & Privacy at Heredara

## Reporting a vulnerability

Please report security problems privately through GitHub's private vulnerability
reporting: open the repository's **Security** tab and choose **Report a vulnerability**.
Do not open a public issue for a security problem. This is a personal project, so replies
are best-effort and there is no response-time commitment (SLA).

This page says plainly how your journal is protected, and what is not protected.

## 1. Where your entries are stored

Your journal entries, audio recordings and images are stored in your private account in
Google Firebase (Firestore and Cloud Storage), sent over HTTPS. They are **not encrypted
on your device**: they are stored as you wrote or recorded them, protected by sign-in and
by access rules. Firebase encrypts its disks, but the service and the app's operators can
technically read the stored data.

## 2. Cloud access rules

- **Deny by default**: no one can access data unless a rule allows it.
- **User ownership**: you can only read or write data that belongs to your own user ID.
- **Legacy portal**: people you add as recipients can read your recent entries only with
  their access link and legacy key, and only while you keep their portal enabled.

## 3. The passcode (app lock)

The optional 4-digit passcode locks the app: it asks for the passcode when the app opens
and after 5 minutes without use. It does **not** encrypt anything. It keeps someone who
picks up your unlocked device out of the app; it does not protect your data from anyone
who can sign in to your account.

## 4. AI privacy

When you use the AI features (transcription, insights, Mentor):

- Audio and text are sent to Google's Gemini models on Vertex AI for processing.
- Data is **not used to train** AI models.
- Google may keep a request for up to 90 days if its automated abuse checks flag it, and
  authorized Google staff may review it.
- The results are stored with the entry in your account.

## Your responsibility

- **Protect your sign-in**: your account password (or Google sign-in) is what protects
  your entries.
- **Secure your device**: anyone using your device while the app is unlocked can read
  your journal.
