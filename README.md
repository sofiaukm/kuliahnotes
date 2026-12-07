# KuliahNotes

Don't just watch your lecture. Understand it.

## Live demo

https://kuliahnotes.vercel.app

Judges: press the **Try demo** button on the landing page for a ready-made
lecture (no sign-up, no PPTX file needed).

## The problem

Lecturers at UKM send PPTX files with a recorded video in each slide.
Students watch passively, think they understand, and forget everything
before the exam. There is no moment where the student has to prove they
understood the slide they just watched.

## Who it's for

My classmates at UKM FTSM.

## Features

- **PPTX upload, processed in the browser** — the PPTX and its videos
  are parsed with JSZip on the device. Videos are never uploaded to any
  server; they are remembered on the device so you only pick the file
  once per lecture.
- **Pause after each slide with one AI question** — the video stops when
  a slide ends and asks you to explain the concept in your own words.
- **Answer in English, Malay or Manglish** — the AI judges understanding,
  not grammar.
- **Correct / Partial / Incorrect grading** — with encouraging feedback,
  a re-explanation when you missed something, and "Answer again" to
  retry the same question.
- **Replay and slide jump** — replay the current slide or jump to any
  slide freely.
- **Timestamped notes** — take a note with a screenshot of the exact
  moment; clicking a note jumps the video back to that second.
- **Ask about this slide** — ask any question while watching; the AI
  answers using the whole lecture's slides plus general knowledge.
- **Revision PDF** — a downloadable PDF with your score, topics to
  review, slide-by-slide key points and your notes. Note links jump
  back to the exact slide and second in the lecture.
- **Demo mode** — one click, no file needed, for trying it out.

## Real users

Classmates tested KuliahNotes on their own recorded lectures during
development. Their feedback shaped the question flow, the grading
strictness, and the notes feature.

## Tech stack

- Next.js 14 (App Router) + TypeScript + Tailwind CSS
- Supabase — Postgres with Row Level Security, anonymous auth
- ILMU API — `ilmu-mini-v3.3` for question generation, grading and Q&A
- JSZip (browser-side PPTX parsing), jsPDF (revision PDF),
  idb-keyval (on-device video cache)
- Vercel

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Set these environment variable names in `.env.local` (values from your
Supabase project and ILMU account):

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `ILMU_API_KEY`
- `ILMU_API_BASE_URL`

Also run `supabase/schema.sql` in the Supabase SQL editor, and enable
anonymous sign-in under Authentication → Providers → Anonymous.

## Credits

Built with [Next.js](https://nextjs.org), [Supabase](https://supabase.com),
[JSZip](https://stuk.github.io/jszip/), [jsPDF](https://parall.ax/products/jspdf),
[idb-keyval](https://github.com/jakearchibald/idb-keyval) and
[Vercel](https://vercel.com), powered by the ILMU API.

Built with ILMUcode for **ILMUcode: Jom Bina 2026**.
