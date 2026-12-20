# Repository Guidelines

## Project Structure

The root package contains the Next.js frontend. Define routes in `src/app/` and group React components by feature in `src/components/`, such as `History/` and `Review/`. Keep hooks in `src/hooks/`, shared helpers and API clients in `src/lib/`, and static assets in `public/`.

The API has its own npm package under `api/`. Follow requests from `api/routes/` through `api/controllers/` to `api/services/`. The BullMQ worker runs from `api/lib/worker.ts`.

## Project Overview
The project is called ChessDepth. The idea behind is utilizing Chess.com's infinite serial API Requests to release free service they would normally charge for. The current infrastructure uses Supabase as a BaaS, mainly just for the database and hosting service. The Technology uses BullMQ with a worker concurrency of one to work on a queue of users and complete a sequence of work, with much of it reading and writing to a database when nessessary. The frontend uses a WASM version of stockfish and evaluates using the clients computer architecture. The current developed features allow a user to insert a username, create or update exisiting database information, and display a variety of features along with game analysis current existing (accuracy for analysis still in beta).

## Development and Build Commands

Use Node.js 24 to match CI. From the repository root, run `npm ci` and `npm --prefix api ci` to install both packages.

- `npm run dev` starts the Next.js development server.
- `npm --prefix api run dev` starts the API in watch mode.
- `npm --prefix api run dev:worker` processes queued analysis jobs. Run it in a separate terminal when testing analysis.
- `npm run lint` checks ESLint’s Next.js Core Web Vitals and TypeScript rules.
- `npm run build` builds the frontend. Run `npm start` to serve it locally.
- `npm --prefix api run build` compiles the API with TypeScript.

## Coding Style and Naming

Match the surrounding TypeScript indentation. For example, `src/app/page.tsx` uses two spaces and `api/tests/jobs.test.ts` uses four. Use PascalCase for components such as `ReviewLoading.tsx` and camelCase with a `use` prefix for hooks such as `useHistory.tsx`.

## Testing

Place Vitest and Supertest endpoint tests in `api/tests/<resource>.test.ts`. Group cases by endpoint with `describe` and cover successful requests and error responses. Run `npm --prefix api test` for watch mode or `API_KEY=test_key npm --prefix api run test:run` to reproduce CI. CI sets no coverage threshold.

## Commits and Pull Requests

Use short, imperative commit subjects such as `Sync lockfiles for CI`. Recent history also uses the optional `tests:` prefix. In pull requests, summarize the behavior change, link relevant issues, and list checks performed. Include screenshots for visible UI changes.

In every single commit or pull request every change must be heavily document in deatil. Every existing test must run and must never be deleted. If any regression tests fail, do not simply delete the test, mark it, and if its currently stale because of a existing updated feature create a 5 point reasoning on the change and how it was updated to still fit in line.

## Invariants
- You must never increase the worker concurrency for BullMQ. The API will rate limit our request if any requests are done in parallel.
- Perserve the existing job logic, if any changes occur document it heavily.
- Do not in any case move the stockfish analysis to any backend files. 
- Database schema changes, table creating, or anything alike must be requests with vast details in order to continue any further work.

## Execution Rules
- Inspect the current implementations before developing a feature.
- Do not introduce additional dependencies without approval.
- Ask for clarifications when assignments will conflict the current implementation and force a complete rewrite of a already completed feature.
- Do not rewrite any features in a new language in goals of optimizing the current code. Stick to the code that is holding up the repo.

## Definition of Done
- All requests have been approved
- All existing test and new tests succeed. 
- No files unrelated to the new feature have been altered. 
- Any optimization changes are documented heavily with tests from before showcasing the limitations and current bottle neck, and a minimum of 5 tests in the after showing a successful implementation.