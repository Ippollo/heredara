# Heredara Architecture

## Overview

Heredara is a voice-first journaling application that helps users preserve their life stories for future generations. Built with React + TypeScript frontend and Firebase Cloud Functions backend.

## Directory Structure

```
heredara-main/
├── components/           # React UI components
│   ├── legacy/          # Legacy recipient setup and portal
│   ├── mentor/          # Mentor Chat components
│   ├── recorder-modes/  # Audio/text recorder UI
│   ├── settings/        # Settings modal tabs
│   └── voice-profile/   # Writing voice wizard
├── hooks/               # Custom React hooks
├── services/            # Firebase, AI, app lock services
├── functions/           # Firebase Cloud Functions
│   ├── handlers/        # Modular request handlers
│   └── src/             # Shared sources (config, prompts, model capabilities)
└── test/                # Vitest test files
```

## Component Hierarchy

```
App.tsx
├── AuthModal (auth flow)
├── LockScreen (app lock)
├── HomeDashboard (Record screen)
│   ├── PromptPicker
│   └── Recorder (audio/text input)
├── JournalView
│   └── EntryList → EntryCard
├── MentorChat (text chat)
│   ├── MentorHeader
│   ├── MentorMessageList
│   ├── MentorInputArea
│   └── PinnedInsightsDrawer
├── InsightsView
└── SettingsModal
    ├── AccountTab
    ├── AppearanceTab
    ├── PrivacyDataTab
    ├── LegacyTab
    │   └── ConfigSection (recipient setup)
    └── AboutTab
```

## Data Flow

```
User Input → Recorder → dbService → Firebase (Firestore / Storage)
                ↓
        Cloud Functions (processAIRequest)
                ↓
        aiService (Vertex AI) → Structured Response
                ↓
        Frontend updates state
```

## Key Services

| Service                | Purpose                               |
| ---------------------- | ------------------------------------- |
| `dbService.ts`         | Firestore and Storage access          |
| `appLock.ts`           | Passcode lock check, no encryption    |
| `geminiService.ts`     | Frontend AI calls → Cloud Functions   |
| `firebaseConfig.ts`    | Auth, App Check, Remote Config        |

## Cloud Functions

All AI requests go through `processAIRequest`:

| Action                | Handler            | Purpose                              |
| --------------------- | ------------------ | ------------------------------------ |
| `transcribeEntry`     | `entryHandlers`    | Stored recording -> plain transcript |
| `analyzeTranscript`   | `entryHandlers`    | Transcript -> title, mood, insights  |
| `analyzeEntry`        | `entryHandlers`    | Analyze a text entry in one step     |
| `biographerAnalysis`  | `analysisHandlers` | Gap analysis + prompt generation     |
| `mentorChat`          | `mentorHandlers`   | Conversational AI mentor             |
| `generateMemoryScape` | `imageHandlers`    | AI image generation                  |

## Testing

```bash
npm test              # Watch mode
npm test -- --run     # Single run
npm test -- --coverage
```

Test files: `test/hooks/`, `test/services/`, `test/utils/`
