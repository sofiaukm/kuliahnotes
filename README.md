# KuliahNotes

KuliahNotes helps UKM students truly understand recorded lectures. The student uploads a lecture .pptx file, watches each slide's video, answers one question per slide, and gets instant AI feedback.

## Who is it for?

For students of Universiti Kebangsaan Malaysia (UKM) who want to genuinely understand recorded lecture content and not just watch it.

## Running locally

1. Make sure Node.js is installed.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Copy `.env.example` to `.env.local` and fill in the required values:

   ```bash
   cp .env.example .env.local
   ```

4. Run the Supabase schema: create a Supabase project and run
   `supabase/schema.sql` in the SQL editor. Also enable anonymous
   sign-in under Authentication → Providers → Anonymous.

5. Start the development server:

   ```bash
   npm run dev
   ```

6. Open <http://localhost:3000> in your browser.

---

Built with ILMUcode for ILMUcode: Jom Bina 2026
