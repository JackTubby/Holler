// Vercel entry: one Node function serving the whole app (see docs/deploy/serverless.md).
// It imports the Node bundle built by `build:node`, so Vercel never compiles the TypeScript.
export { default } from "../apps/server/dist/serverless.mjs";
