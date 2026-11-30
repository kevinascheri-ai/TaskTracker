# Up next

A voice-first task tracker. Tap the big mic, ramble about what you need to do, and Claude splits it into tasks and ranks them into Now, Soon, Later and Someday.

## Using it

- **Mic (bottom center):** tap, talk, tap again. In Safari on iPhone and in Chrome on a computer it records in one tap. Home-screen web apps on iPhone can't use web speech, so open it in a Safari tab for one-tap voice (or use the keyboard mic in the Type box).
- **Finish a task:** tap its circle or swipe it right. Swipe left to delete. Undo appears in the strip above the mic.
- **Tap a task** to move it, change its priority, edit or delete it.
- **Rank:** asks Claude to re-sort the whole list.
- **Ring:** tasks finished today. Set your time zone and when a new day starts in Settings.
- **Desktop keys:** Space talks, N types, Esc closes.

## Setup

Environment variables (Vercel → Project → Settings → Environment Variables):

| Key | What it is |
|-----|-----|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `ANTHROPIC_API_KEY` | Your Claude API key (console.anthropic.com). Without it, dumps are split by sentence. |
| `ALLOWED_EMAILS` | Comma-separated accounts allowed to use Claude sorting. Empty = every signed-in account. |
| `ANTHROPIC_MODEL` | Optional. Defaults to `claude-haiku-5-5`. |

Database: run `supabase-schema.sql` in the Supabase SQL editor.

```bash
npm install
npm run dev
```

## Tech

Next.js (App Router), Supabase (auth + Postgres with row-level security), Claude API via a server route (`/api/sort`) that checks the signed-in user before calling Claude, Web Speech API for dictation.
