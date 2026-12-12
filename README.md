# ExplainAI

ExplainAI turns questions into clear, personalized learning experiences. It combines AI-powered chat, generated lessons, and interactive practice to help learners understand topics step by step.

## Run locally

Requirements: Node.js 20.19+ or 22.12+, and npm.

1. Install dependencies:
   ```sh
   npm ci
   ```
2. Copy `.env.example` to `.env` and configure the variables below.
3. Start the development server:
   ```sh
   npm run dev
   ```

## Environment variables

- `GROQ_API_KEY` — required for AI-generated answers and lessons.
- `TAVILY_API_KEY` — optional; required for features that retrieve web sources.

Keep API keys server-side and never commit `.env` files.

## Live AI test

Set `GROQ_API_KEY` in `.env`, then run:

```sh
npm run test:lesson
```

The test sends real Groq requests and exits successfully only if the JSON responses match the expected lesson shape. It requires a valid Groq API key and available quota.

## Production build

```sh
npm run build
npm run preview
```

The Vite build creates the production server and client output in `dist/`.
